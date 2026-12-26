// mcp.js
// ------------------------------------------------------------
// 🧩 Outside tools through MCP (Model Context Protocol).
//
// MCP is a common plug: thousands of ready-made "tool servers" (files, databases,
// Notion, home automation…) speak it. The cat connects to the ones YOU list, and
// their tools show up next to the built-in ones, without editing tools.js.
//
//   mcp.json (your list) ─► start each server ─► ask "what tools do you have?"
//        │                                              │
//        │                          tools become  mcp_<server>_<tool>
//        ▼                                              ▼
//   the model calls one ─► Yes/No pop-up (unless the server marks it read-only)
//                         ─► the server runs it ─► the result goes back as text
//
// The list lives in  %APPDATA%\desktop-assistant\mcp.json , in the same shape
// other apps use, so you can copy a server's setup from its README:
//
//   {
//     "mcpServers": {
//       "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "C:\\Users\\you\\Notes"] },
//       "remote": { "url": "https://example.com/mcp", "headers": { "Authorization": "Bearer …" } },
//       "home": { "command": "home-mcp", "askEveryTime": true, "disabled": false }
//     }
//   }
//
// Safety:
//   - A tool asks Yes/No first unless its server says it only reads (readOnlyHint).
//     "askEveryTime": true makes every tool of that server ask.
//   - 🔐 Keys don't stay readable in mcp.json. At start, on Reconnect and when the app closes, each one
//     moves to mcp-secrets.bin (encrypted), and mcp.json keeps a stand-in:
//        "Authorization": "Bearer msy_abc"  ─►  "Authorization": "🔒saved:0f3a…"
//     To change a key, type the new one over the stand-in and click Reconnect.
//   - What a tool returns is DATA. The system prompt tells the model never to
//     follow instructions found inside it.
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const secrets = require('./secrets');

let ctx = {
  configDir: () => require('os').tmpdir(),
  onChange: () => {}           // tools were added or removed (main.js refreshes status)
};
function configure(c) { ctx = { ...ctx, ...c }; }

const configPath = () => path.join(ctx.configDir(), 'mcp.json');
const EXAMPLE = {
  mcpServers: {
    example: {
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-filesystem', process.platform === 'linux' ? '/home/YOU/Documents' : 'C:\\Users\\YOU\\Documents'],
      disabled: true
    }
  }
};

// The servers in mcp.json (makes a starter file the first time).
function readConfig() {
  const file = configPath();
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(EXAMPLE, null, 2));
  }
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  return data.mcpServers || {};
}

// ---------- Names ----------
// Tool names must be short and simple for every model: letters, digits, _ (max 64).
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'x';
function toolName(server, tool) {
  const name = `mcp_${slug(server)}_${slug(tool)}`;
  return name.length <= 64 ? name : name.slice(0, 64);
}
const serviceName = (server) => `mcp_${slug(server)}`;

// ---------- 🔐 Keys in mcp.json ----------
const STORE = 'mcp-secrets.bin';                       // { id: secret }, encrypted
const storeFile = () => path.join(ctx.configDir(), STORE);
const MARK = /🔒saved:([0-9a-f]{16})/g;
const isMarked = (text) => text.includes('🔒saved:');
function readStore() { try { return JSON.parse(secrets.read(storeFile())); } catch { return {}; } }

const SECRET_NAME = '[\\w.-]*(?:key|token|secret|passw|pwd|auth|cookie|credential|signature)[\\w.-]*';
// Places in an argument or address that hold a secret: [pattern, which group is the secret].
const HIDING_PLACES = [
  [new RegExp(`^(-{0,2}${SECRET_NAME}\\s*[=:]\\s*)(.+)$`, 'i')],      // --api-key=…   KEY=…   Authorization: Bearer …
  [new RegExp(`([?&]${SECRET_NAME}=)([^&#\\s]+)`, 'gi')],              // https://x.com/mcp?token=…
  [/(:\/\/[^/\s:@]*:)([^/\s@]+)(?=@)/g],                              // postgres://me:password@host
  [/(:\/\/)([^/\s:@]+)(?=@)/g],                                       // https://token@host
  [/(^|[^\w-])((?:sk-|gh[pousr]_|github_pat_|glpat-|msy_|xox[a-z]-|hf_|npm_|AIza)[\w-]{12,})/g] // well-known key shapes
];
// Some services put the key inside the address: https://x.com/s/<long random text>/mcp
const LONG_PART = /(\/)((?=[\w-]*\d)[\w-]{24,}={0,2})(?=[/?#]|$)/g;

// One server's settings with every secret replaced by hide(secret).
// All "env" and "headers" values count as secret: guessing wrong would leave a key readable.
function hideSecrets(c, hide) {
  if (!c || typeof c !== 'object') return c;
  const whole = (v) => (typeof v === 'string' && v && !isMarked(v) ? hide(v) : v);
  const inside = (text, places) => places.reduce((t, [re]) => t.replace(re, (all, before, secret) => (isMarked(secret) ? all : before + hide(secret))), text);
  const group = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, whole(v)]));
  const out = { ...c };
  for (const k of ['env', 'headers']) if (c[k] && typeof c[k] === 'object') out[k] = group(c[k]);
  if (typeof c.url === 'string') out.url = inside(c.url, [...HIDING_PLACES, [LONG_PART]]);
  if (Array.isArray(c.args)) {
    const flag = new RegExp(`^-{1,2}${SECRET_NAME}$`, 'i');
    out.args = c.args.map((a, i) => {
      if (typeof a !== 'string') return a;
      if (flag.test(c.args[i - 1] || '') && !a.startsWith('-')) return whole(a);        // "--token", "abc"
      return inside(a, /^https?:/i.test(a) ? [...HIDING_PLACES, [LONG_PART]] : HIDING_PLACES);
    });
  }
  return out;
}

// Move every readable key out of mcp.json. Without a keyring (Linux) there is nothing safer to
// move them to, so they stay where you typed them.
function lockKeys() {
  if (!secrets.strong() || !fs.existsSync(configPath())) return;
  let data;
  try { data = JSON.parse(fs.readFileSync(configPath(), 'utf8')); } catch { return; } // start() reports the mistake
  if (!data?.mcpServers || typeof data.mcpServers !== 'object') return;
  const old = readStore();
  const added = {};
  const hide = (secret) => { const id = crypto.randomBytes(8).toString('hex'); added[id] = secret; return `🔒saved:${id}`; };
  const mcpServers = Object.fromEntries(Object.entries(data.mcpServers).map(([n, c]) => [n, hideSecrets(c, hide)]));
  const text = JSON.stringify({ ...data, mcpServers }, null, 2);
  // First the encrypted file, then mcp.json: a crash in between loses nothing.
  if (Object.keys(added).length) {
    const next = JSON.stringify({ ...old, ...added });
    secrets.save(storeFile(), next);
    if (secrets.read(storeFile()) !== next) throw new Error('the keys in mcp.json could not be locked');
    secrets.writeWhole(configPath(), text);
  }
  // Forget keys mcp.json no longer uses (you removed the server or typed a new key).
  const used = new Set([...text.matchAll(MARK)].map((m) => m[1]));
  const all = { ...old, ...added };
  const kept = Object.fromEntries(Object.entries(all).filter(([id]) => used.has(id)));
  if (Object.keys(kept).length !== Object.keys(all).length) secrets.save(storeFile(), Object.keys(kept).length ? JSON.stringify(kept) : '');
}

// The real values again, in memory only, for the moment a server starts.
function withKeys(value, store) {
  if (typeof value === 'string') {
    return value.replace(MARK, (_all, id) => {
      if (!(id in store)) throw new Error('its saved key can\'t be unlocked on this PC. Type the key again in mcp.json, then Reconnect.');
      return store[id];
    });
  }
  if (Array.isArray(value)) return value.map((v) => withKeys(v, store));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withKeys(v, store)]));
  return value;
}

// ---------- Connections ----------
// name -> { client, tools: [{ name, mcpName, description, inputSchema, readOnly }], error, askEveryTime }
const servers = new Map();

async function connectOne(name, cfg) {
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  let transport;
  if (cfg.url) {
    const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
    transport = new StreamableHTTPClientTransport(new URL(cfg.url), { requestInit: { headers: cfg.headers || {} } });
  } else if (cfg.command) {
    const { StdioClientTransport, getDefaultEnvironment } = require('@modelcontextprotocol/sdk/client/stdio.js');
    transport = new StdioClientTransport({
      command: cfg.command,
      args: cfg.args || [],
      env: { ...getDefaultEnvironment(), ...(cfg.env || {}) },
      cwd: cfg.cwd || undefined,
      stderr: 'ignore'
    });
  } else {
    throw new Error('needs a "command" (a program to start) or a "url"');
  }
  const client = new Client({ name: 'angry-blob-cat', version: '1.0.0' });
  await client.connect(transport, { timeout: 30000 });
  const { tools = [] } = await client.listTools(undefined, { timeout: 30000 });
  return {
    client,
    askEveryTime: !!cfg.askEveryTime,
    tools: tools.map((t) => ({
      name: toolName(name, t.name),
      mcpName: t.name,
      description: t.description || `${t.name} (from ${name})`,
      inputSchema: t.inputSchema && t.inputSchema.type === 'object' ? t.inputSchema : { type: 'object', properties: {} },
      readOnly: t.annotations?.readOnlyHint === true
    }))
  };
}

// (Re)connect everything in mcp.json. Each server's problem stays its own.
async function start() {
  await stop();
  try { lockKeys(); } catch (err) { console.warn('[mcp]', err.message); }
  const store = readStore();
  let cfg;
  try { cfg = readConfig(); } catch (err) {
    servers.set('(mcp.json)', { tools: [], error: `mcp.json has a mistake: ${err.message}` });
    ctx.onChange();
    return status();
  }
  await Promise.all(Object.entries(cfg).map(async ([name, c]) => {
    if (c.disabled) return;
    try { servers.set(name, await connectOne(name, withKeys(c, store))); } catch (err) {
      servers.set(name, { tools: [], error: err.message });
    }
  }));
  ctx.onChange();
  return status();
}

async function stop() {
  await Promise.all([...servers.values()].map((s) => s.client?.close().catch(() => {})));
  servers.clear();
}

function status() {
  return {
    file: configPath(),
    servers: [...servers.entries()].map(([name, s]) => ({ name, tools: s.tools.length, error: s.error || '' }))
  };
}

// ---------- What tools.js and main.js use ----------
// Every connected tool, in the same shape as the built-in tools in tools.js.
function toolEntries() {
  const out = {};
  for (const [server, s] of servers) {
    for (const t of s.tools) {
      out[t.name] = {
        service: serviceName(server),
        description: `[${server}] ${t.description}`.slice(0, 1024),
        parameters: t.inputSchema,
        label: `🧩 ${server}: ${t.mcpName}`,
        confirm: s.askEveryTime || !t.readOnly
          ? (args) => `Use "${t.mcpName}" from the ${server} tool server?\n\n${JSON.stringify(args, null, 1).slice(0, 800)}`
          : undefined,
        run: (args) => callTool(server, t.mcpName, args)
      };
    }
  }
  return out;
}

// Which services are connected right now: { mcp_files: true, ... }
function services() {
  const out = {};
  for (const [server, s] of servers) if (s.client && s.tools.length) out[serviceName(server)] = true;
  return out;
}
// Their names, so a message that mentions "files" wakes mcp_files.
const serverNames = () => [...servers.keys()];

// Run one tool and turn its answer into text for the model.
async function callTool(server, name, args) {
  const s = servers.get(server);
  if (!s?.client) throw new Error(`The ${server} tool server isn't connected.`);
  const res = await s.client.callTool({ name, arguments: args || {} }, undefined, { timeout: 120000 });
  return resultText(res);
}
function resultText(res) {
  const parts = [];
  for (const c of res.content || []) {
    if (c.type === 'text') parts.push(c.text);
    else if (c.type === 'resource' && c.resource?.text) parts.push(c.resource.text);
    else if (c.type === 'resource_link') parts.push(`(link: ${c.uri})`);
    else parts.push(`(${c.type} content not shown)`);
  }
  if (!parts.length && res.structuredContent) parts.push(JSON.stringify(res.structuredContent, null, 1));
  const text = parts.join('\n').slice(0, 30000) || '(no output)';
  return res.isError ? `Error: ${text}` : text;
}

module.exports = { configure, start, stop, status, lockKeys, toolEntries, services, serverNames, configPath, readConfig, _test: { hideSecrets, toolName, resultText, slug } };
