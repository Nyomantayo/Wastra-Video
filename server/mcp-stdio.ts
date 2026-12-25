/**
 * Pintu masuk MCP lewat stdio untuk aplikasi yang tidak bisa HTTP (mis. Claude Desktop).
 * Editor tetap harus berjalan (npm start); alamatnya bisa diganti dengan EDITOR_URL.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMcpServer } from './mcp.ts';

// stdout khusus untuk protokol.
console.log = console.info = console.error;
await createMcpServer(process.env.EDITOR_URL || 'http://127.0.0.1:3600').connect(new StdioServerTransport());
