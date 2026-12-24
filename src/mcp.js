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
//   - What a tool returns is DATA. The system prompt tells the model never to
//     follow instructions found inside it.
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');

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
  let cfg;
  try { cfg = readConfig(); } catch (err) {
    servers.set('(mcp.json)', { tools: [], error: `mcp.json has a mistake: ${err.message}` });
    ctx.onChange();
    return status();
  }
  await Promise.all(Object.entries(cfg).map(async ([name, c]) => {
    if (c.disabled) return;
    try { servers.set(name, await connectOne(name, c)); } catch (err) {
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

module.exports = { configure, start, stop, status, toolEntries, services, serverNames, configPath, readConfig, _test: { toolName, resultText, slug } };
