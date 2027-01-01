// 🌐 web_fetch's guard (src/web.js): nothing inside your PC or home network can be opened,
// however the address is written. Local servers only, no internet.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { Agent } = require('undici');
const web = require('../src/web');

const REFUSED = /blocked for safety/;
const serve = (t, answer) => new Promise((resolve) => {
  const seen = [];
  const s = http.createServer((q, r) => { seen.push(q.url); answer(q, r); });
  s.listen(0, '127.0.0.1', () => resolve({ port: s.address().port, seen }));
  t.after(() => { s.closeAllConnections(); s.close(); });
});
// Every name leads to this PC, without the guard: stands in for "a website on the internet".
const open = (t) => {
  const a = new Agent({ connect: { lookup: (_h, o, done) => (o.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4)) } });
  t.after(() => a.destroy());
  return a;
};

test('private addresses are spotted in every spelling', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.31.0.1', '192.168.1.1', '169.254.1.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::1', '::', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:c0a8:101', '::127.0.0.1', '64:ff9b::7f00:1', '64:ff9b::192.168.1.1',
    'fc00::1', 'fd12::1', 'fe80::1%eth0', 'fe90::1', 'ff02::1', '2002:7f00:1::', 'not an ip']) {
    assert.strictEqual(web.isPrivateIp(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '192.169.0.1', '223.255.255.255', '::ffff:8.8.8.8', '64:ff9b::808:808', '2606:4700::1111', '2a00:1450:4001::200e']) {
    assert.strictEqual(web.isPrivateIp(ip), false, ip);
  }
});

test('links to this PC are refused before anything is sent', async () => {
  for (const host of ['127.0.0.1', 'localhost', 'localhost.', 'a.localhost', 'nas.local', 'router.internal', '[::1]', '[::ffff:127.0.0.1]', '[::ffff:192.168.1.1]', '2130706433', '0x7f.1']) {
    await assert.rejects(web.fetchPage({ url: `http://${host}:9931/` }), REFUSED, host);
  }
  await assert.rejects(web.fetchPage({ url: 'file:///etc/passwd' }), /Only http and https/);
});

test('a name that leads to this PC is refused, and our server never hears about it', async (t) => {
  const s = await serve(t, (_q, r) => r.end('secret'));
  const guard = new Agent({ connect: { lookup: web.makeLookup((_h, _o, done) => done(null, [{ address: '127.0.0.1', family: 4 }])) } });
  t.after(() => guard.destroy());
  await assert.rejects(web.fetchPage({ url: `http://evil.example:${s.port}/` }, { dispatcher: guard }), REFUSED);
  assert.deepStrictEqual(s.seen, []);
});

test('a name is looked up once, and only checked addresses are connected to', () => {
  const answers = [[{ address: '8.8.8.8', family: 4 }], [{ address: '127.0.0.1', family: 4 }]];
  let asked = 0;
  const lookup = web.makeLookup((_h, _o, done) => done(null, answers[asked++]));
  lookup('rebind.example', { all: true }, (err, list) => { assert.ifError(err); assert.deepStrictEqual(list, [{ address: '8.8.8.8', family: 4 }]); });
  assert.strictEqual(asked, 1);
  lookup('rebind.example', {}, (err) => assert.match(err.message, REFUSED));
  // One private address among public ones is enough to refuse.
  web.makeLookup((_h, _o, done) => done(null, [{ address: '8.8.8.8', family: 4 }, { address: '::1', family: 6 }]))('x', { all: true }, (err) => assert.match(err.message, REFUSED));
});

test('a page is read, and a redirect to this PC is refused', async (t) => {
  const s = await serve(t, (q, r) => {
    if (q.url === '/trick') { r.writeHead(302, { location: 'http://[::ffff:127.0.0.1]/' }); return r.end(); }
    if (q.url === '/moved') { r.writeHead(301, { location: '/page' }); return r.end(); }
    r.setHeader('content-type', 'text/html; charset=utf-8');
    return r.end('<title>Cats &amp; co</title><body><p>Hello <b>cat</b></p><script>no()</script></body>');
  });
  const dispatcher = open(t);
  const page = await web.fetchPage({ url: `http://site.example:${s.port}/moved` }, { dispatcher });
  assert.strictEqual(page.title, 'Cats & co');
  assert.match(page.text, /Hello cat/);
  assert.doesNotMatch(page.text, /no\(\)/);
  assert.ok(page.url.endsWith('/page'));
  await assert.rejects(web.fetchPage({ url: `http://site.example:${s.port}/trick` }, { dispatcher }), REFUSED);
});
