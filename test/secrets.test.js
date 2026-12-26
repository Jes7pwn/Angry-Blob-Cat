// test/secrets.test.js
// 🔐 Keys and sign-ins are never readable on disk, old readable copies are moved over and deleted,
// and nobody adds a new way around src/secrets.js (the rule in AGENTS.md).
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { safeStorage } = require('electron');

// The pretend Electron keeps app data in the temp folder: give this file its own.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-secrets-'));
for (const v of ['TMPDIR', 'TEMP', 'TMP']) process.env[v] = dir;
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const ROOT = path.join(__dirname, '..');
const secrets = require('../src/secrets');
const settings = require('../src/settings');
const providers = require('../src/providers');
const google = require('../src/google/auth');
const dashboard = require('../src/dashboard');
const mcp = require('../src/mcp');
const at = (name) => path.join(dir, name);
const readable = (text) => fs.readdirSync(dir).filter((f) => fs.readFileSync(at(f)).includes(text));

test('a saved key reads back, and can\'t be read in the file', () => {
  for (const kind of ['claude', 'openai', 'meshy', 'brave']) {
    providers.saveKey(kind, `Bearer FAKE-${kind}`);
    assert.strictEqual(providers.readKey(kind), `FAKE-${kind}`);
  }
  assert.deepStrictEqual(readable('FAKE-'), []);
  providers.saveKey('meshy', '');
  assert.strictEqual(providers.hasKey('meshy'), false);
});

test('without a keyring: Linux keeps it and locks it later, Windows refuses', (t) => {
  t.after(() => { safeStorage.available = true; });
  safeStorage.available = false;
  if (process.platform !== 'linux') { assert.throws(() => secrets.save('x.bin', 'FAKE-weak'), /not saved/); return; }
  secrets.save('x.bin', 'FAKE-weak');
  assert.strictEqual(fs.statSync(at('x.bin')).mode & 0o777, 0o600, 'only you can open it');
  assert.strictEqual(secrets.read('x.bin'), 'FAKE-weak');
  safeStorage.available = true; // a keyring appeared
  assert.strictEqual(secrets.read('x.bin'), 'FAKE-weak');
  assert.deepStrictEqual(readable('FAKE-weak'), []);
  safeStorage.available = false; // and is gone again: locked, not garbage
  assert.strictEqual(secrets.read('x.bin'), '');
});

test('the Brave key moves out of settings.json and its backup, and can\'t get back in', () => {
  const old = JSON.stringify({ hotkey: 'Alt+Q', search: { engine: 'brave', braveKey: 'FAKE-old-brave' } });
  fs.writeFileSync(at('settings.json'), old);
  fs.writeFileSync(at('settings.json.bak'), old);
  assert.throws(() => settings.moveKeyOut(() => { throw new Error('no lock'); }));
  assert.strictEqual(readable('FAKE-old-brave').length, 2, 'not saved = not deleted');
  settings.moveKeyOut((k) => providers.saveKey('brave', k));
  assert.strictEqual(providers.readKey('brave'), 'FAKE-old-brave');
  settings.save({ search: { braveKey: 'FAKE-old-brave', units: 'celsius' } });
  assert.deepStrictEqual(readable('FAKE-old-brave'), []);
  const s = settings.load();
  assert.deepStrictEqual([s.hotkey, s.search.engine, s.search.units], ['Alt+Q', 'brave', 'celsius']);
});

test('the Google credentials file and the dashboard link are locked, and still work', () => {
  fs.writeFileSync(at('google-credentials.json'), JSON.stringify({ installed: { client_id: 'id', client_secret: 'FAKE-google' } }));
  google.lockOldFile();
  assert.strictEqual(google.status().hasCredentials, true);
  const link = 'ab'.repeat(24);
  dashboard.configure({ userData: dir });
  fs.writeFileSync(at('dashboard-secret.txt'), link);
  dashboard.lockOldFile();
  assert.strictEqual(secrets.read(at('dashboard-secret.bin')), link, 'old links keep working');
  dashboard.newSecret();
  assert.notStrictEqual(secrets.read(at('dashboard-secret.bin')), link);
  assert.deepStrictEqual([...readable('FAKE-google'), ...readable(link)], []);
  assert.ok(!fs.existsSync(at('google-credentials.json')) && !fs.existsSync(at('dashboard-secret.txt')));
});

test('keys in mcp.json are locked, and the server still gets the real ones', async (t) => {
  t.after(() => mcp.stop());
  mcp.configure({ configDir: () => dir, onChange: () => {} });
  const file = at('mcp.json');
  const seen = at('seen-by-server');
  const write = (mcpServers) => fs.writeFileSync(file, JSON.stringify({ mcpServers }));
  const LONG = 'FAKE1longpartofanaddress0123456789';
  // Notes which key it got, then acts as the normal test server.
  const code = `require('fs').writeFileSync(${JSON.stringify(seen)}, [process.env.MY_THING, ...process.argv.slice(1)].join('|'));require(${JSON.stringify(path.join(__dirname, 'fixtures', 'echo-mcp-server.js'))})`;
  const servers = {
    echo: { command: process.execPath, args: ['-e', code, '--', '--api-key=FAKE-a', '--token', 'FAKE-b', 'plain'], env: { MY_THING: 'FAKE-c' } },
    web: { disabled: true, url: `https://me:FAKE-d@x.com/s/${LONG}/mcp?api_key=FAKE-e&page=2`, headers: { Authorization: 'Bearer FAKE-f' } }
  };
  write(servers);
  const st = await mcp.start();
  assert.strictEqual(st.servers.find((x) => x.name === 'echo').error, '');
  assert.strictEqual(fs.readFileSync(seen, 'utf8'), 'FAKE-c|--api-key=FAKE-a|--token|FAKE-b|plain');
  fs.unlinkSync(seen);
  for (const s of ['FAKE-', LONG]) assert.deepStrictEqual(readable(s), []);
  const cfg = mcp.readConfig();
  assert.match(cfg.web.url, /^https:\/\/me:🔒saved:\w+@x\.com\/s\/🔒saved:\w+\/mcp\?api_key=🔒saved:\w+&page=2$/);
  assert.strictEqual(cfg.echo.args.at(-1), 'plain');

  // Nothing new: the file isn't touched again. A key typed over a stand-in is locked, the old one forgotten.
  const before = fs.readFileSync(file, 'utf8');
  mcp.lockKeys();
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
  cfg.echo.env.MY_THING = 'FAKE-new';
  write({ echo: cfg.echo });
  mcp.lockKeys();
  const store = Object.values(JSON.parse(secrets.read('mcp-secrets.bin'))).sort();
  assert.deepStrictEqual(store, ['FAKE-a', 'FAKE-b', 'FAKE-new']);
  // Copied to another PC: a clear message, not a stand-in sent as the key.
  secrets.remove('mcp-secrets.bin');
  assert.match((await mcp.start()).servers[0].error, /can't be unlocked/);
});

test('old website sign-ins are written again so they get locked', async () => {
  const calls = [];
  const base = { value: 'v', path: '/', secure: true, httpOnly: true, sameSite: 'lax', expirationDate: 9e9, session: false };
  const jar = {
    get: async () => [{ ...base, name: 'a', domain: '.x.com', hostOnly: false }, { ...base, name: 'b', domain: 'x.com', hostOnly: true },
      { ...base, name: 'bad', domain: 'x.com', hostOnly: true }, { ...base, name: 's', domain: 'x.com', session: true }],
    set: async (c) => { if (c.name === 'bad') throw new Error('no'); calls.push([c.name, c.url, c.domain]); },
    remove: async (url, name) => calls.push(['removed', name]),
    flushStore: async () => calls.push(['flushed'])
  };
  assert.strictEqual(await secrets.relockCookies({ cookies: jar }), true);
  assert.deepStrictEqual(calls, [['a', 'https://x.com/', '.x.com'], ['b', 'https://x.com/', undefined], ['removed', 'bad'], ['flushed']]);
  assert.strictEqual(await secrets.relockCookies({ cookies: () => {} }), false, 'the Tauri preview has no cookie list');
});

// ---------- The rule itself (AGENTS.md) ----------
const code = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? code(path.join(d, e.name)) : /\.js$/.test(e.name) ? [path.join(d, e.name)] : []));

test('rule: only src/secrets.js locks and unlocks', () => {
  const allowed = [path.join('src', 'secrets.js'), path.join('src', 'host', 'electron-shim.js')]; // the shim IS safeStorage in the Tauri preview
  const bad = code(path.join(ROOT, 'src')).filter((f) => /\bsafeStorage\s*[.,}]/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(ROOT, f)).filter((f) => !allowed.includes(f));
  assert.deepStrictEqual(bad, [], 'use save() and read() from src/secrets.js instead');
});

test('rule: settings.json has no place for a secret', () => {
  const NAME = /(api_?key|key$|token|secret|passw|credential|cookie$)/i;
  const FINE = ['hotkey', 'stopHotkey', 'imageKey']; // keyboard keys, and the name of a picture in Discord
  const bad = [];
  const look = (o, at_) => { for (const [k, v] of Object.entries(o || {})) {
    if (NAME.test(k) && !FINE.includes(k)) bad.push(`${at_}${k}`);
    if (v && typeof v === 'object') look(v, `${at_}${k}.`);
  } };
  look(settings.DEFAULTS, '');
  assert.ok(settings.DEFAULTS.discord, 'the list of settings was really checked');
  assert.deepStrictEqual(bad, [], 'save it with src/secrets.js instead');
});

test('rule: the installed app encrypts website sign-ins', () => {
  assert.strictEqual(require('../package.json').build.electronFuses.enableCookieEncryption, true);
});
