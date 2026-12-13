// A tiny MCP tool server for the tests: one read-only tool and one that "changes" something.
const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { ListToolsRequestSchema, CallToolRequestSchema } = require('@modelcontextprotocol/sdk/types.js');

const server = new Server({ name: 'echo', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    { name: 'echo', description: 'Say the text back', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
      annotations: { readOnlyHint: true } },
    { name: 'Save-Note', description: 'Pretend to save a note', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }
  ]
}));
server.setRequestHandler(CallToolRequestSchema, async (req) => ({
  content: [{ type: 'text', text: `${req.params.name}: ${req.params.arguments?.text ?? ''}` }]
}));
server.connect(new StdioServerTransport());
