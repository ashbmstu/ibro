import pkg from '../package.json' with { type: 'json' };
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { actions, createClient, instructions, parseOptions } from './contract.mjs';

export async function serve(options, client = createClient(options)) {
  const server = new Server({ name: 'ibro', version: pkg.version }, {
    capabilities: { tools: {} }, instructions
  });
  const tools = Object.entries(actions).map(([action, { schema, description }]) => ({
    name: 'ibro_' + action, description, inputSchema: z.toJSONSchema(schema)
  }));
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const action = params.name.startsWith('ibro_') ? params.name.slice(5) : '';
    const result = await client.run(action, params.arguments ?? {});
    if (action === 'shared' && result.ok && result.data.image) {
      return { content: [{ type: 'image', data: result.data.image, mimeType: 'image/png' }] };
    }
    return { content: [{ type: 'text', text: JSON.stringify(result) }], isError: !result.ok };
  });

  const transport = new StdioServerTransport();
  let closing;
  function stop() {
    closing ??= client.close().finally(() => server.close()).catch(() => { process.exitCode = 1; });
  }
  process.stdin.once('end', stop);
  process.stdin.once('error', stop);
  process.stdout.once('error', stop);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  server.onclose = stop;
  await server.connect(transport);
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parseOptions(process.argv.slice(2));
  if (options.positionals.length) throw new Error('Expected only --profile NAME and --headless.');
  await serve(options);
}
