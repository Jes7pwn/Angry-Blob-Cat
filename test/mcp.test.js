// test/mcp.test.js
// 🧩 Outside tools: connect to a real (tiny) MCP server and use its tools.
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mcp = require('../src/mcp');
const tools = require('../src/tools');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-mcp-'));
mcp.configure({ configDir: () => dir, onChange: () => tools.setExternal(mcp.toolEntries()) });

test('names are safe for every model', () => {
  assert.strictEqual(mcp._test.toolName('My Server', 'Save-Note'), 'mcp_my_server_save_note');
  assert.ok(mcp._test.toolName('x'.repeat(50), 'y'.repeat(50)).length <= 64);
});

test('a starter mcp.json is made the first time', () => {
  const cfg = mcp.readConfig();
  assert.ok(cfg.example?.disabled);
});

test('tools from an MCP server work like built-in ones, with Yes/No for changes', async (t) => {
  fs.writeFileSync(path.join(dir, 'mcp.json'), JSON.stringify({ mcpServers: {
    echo: { command: process.execPath, args: [path.join(__dirname, 'fixtures', 'echo-mcp-server.js')] },
    broken: { command: 'this-program-does-not-exist-123' }
  } }));
  t.after(() => mcp.stop());
  const st = await mcp.start();
  const echo = st.servers.find((x) => x.name === 'echo');
  assert.strictEqual(echo.tools, 2);
  assert.ok(st.servers.find((x) => x.name === 'broken').error, 'a broken server reports its error');

  const enabled = mcp.services();
  assert.deepStrictEqual(enabled, { mcp_echo: true });
  const names = tools.definitions(enabled).map((d) => d.function.name).sort();
  assert.deepStrictEqual(names, ['mcp_echo_echo', 'mcp_echo_save_note']);

  // Read-only: runs without asking.
  let asked = 0;
  const ask = async () => { asked++; return false; };
  assert.strictEqual(await tools.runTool('mcp_echo_echo', { text: 'hi' }, ask, enabled), 'echo: hi');
  assert.strictEqual(asked, 0);
  // Changes something: asks first, and "No" stops it.
  assert.match(await tools.runTool('mcp_echo_save_note', { text: 'x' }, ask, enabled), /said no/);
  assert.strictEqual(asked, 1);
  assert.strictEqual(await tools.runTool('mcp_echo_save_note', { text: 'x' }, async () => true, enabled), 'Save-Note: x');
});
