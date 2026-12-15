import { ResourceNotFoundError, Server } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { normalize } from './bridge.mjs';
import { PANES_URI } from './directory.mjs';
import { failure, toolResult } from './errors.mjs';

const schemas = {
  herdr: z.object({ args: z.array(z.string()).max(256).optional(), command: z.string().max(65536).optional() }),
  herdr_skill: z.strictObject({ topic: z.enum(['core', 'app']).optional() }),
};
const inputSchemas = Object.fromEntries(Object.entries(schemas).map(([name, schema]) =>
  [name, z.toJSONSchema(schema, { io: 'input', target: 'draft-2020-12' })]));

export function createMcpServer({ runner, updates, waitMaxMs, era }) {
  const server = new Server({ name: 'herdr-mcp', version: '0.3.0' }, {
    supportedProtocolVersions: ['2026-07-28', '2025-06-18', '2025-03-26'],
    capabilities: { tools: { listChanged: false }, resources: { listChanged: false, subscribe: era === 'modern' } },
  });
  server.setRequestHandler('tools/list', () => ({ tools: [
    { name: 'herdr_skill', description: 'Bridge commands. topic: installed Core or App CLI guide.', inputSchema: inputSchemas.herdr_skill },
    {
      name: 'herdr', inputSchema: inputSchemas.herdr,
      description: `Agents, layouts, jobs, watches. Commands: herdr_skill. Wait limit ${waitMaxMs} ms. Sent ≠ completed.`,
    },
  ] }));

  // Low-level SDK registration keeps the bridge's short validation envelope.
  // SDK v2 owns protocol encoding and cancellation.
  server.setRequestHandler('tools/call', async (request, ctx) => {
    const name = request.params.name;
    if (!Object.hasOwn(schemas, name)) return toolResult(failure('invalid_arguments', 'Use herdr or herdr_skill.'));
    const input = schemas[name].safeParse(request.params.arguments ?? {});
    if (!input.success) return toolResult(failure('invalid_arguments', name === 'herdr'
      ? 'args: up to 256 strings. Or command: up to 65536 characters.'
      : 'No arguments: bridge guide. CLI topic: core or app.'));
    let args = ['--skill'];
    if (name === 'herdr') {
      try { args = normalize(input.data, runner.operations); }
      catch (error) { return toolResult(failure('invalid_arguments', error.message)); }
    }
    const result = name === 'herdr_skill' && input.data.topic
      ? await runner.readSkill(input.data.topic, ctx.mcpReq.signal)
      : await runner.execute(args, ctx.mcpReq.signal, waitMaxMs);
    if (name === 'herdr_skill') {
      if (result.code === 'ok') return { content: [{ type: 'text', text: result.stdout }] };
      if (result.code === 'truncated') {
        return toolResult({ ...result, next: 'CLI guide too long. Bridge guide: herdr_skill without arguments.' });
      }
    }
    return toolResult(result);
  });

  server.setRequestHandler('resources/list', () => ({ resources: [{
    uri: PANES_URI, name: 'panes', title: 'Herdr panes', mimeType: 'application/json',
    description: 'Pane IDs, workspaces, tabs, agents, titles, state. Change notification → reread. Errors: code, message, next.',
  }] }));
  server.setRequestHandler('resources/templates/list', () => ({ resourceTemplates: [] }));
  server.setRequestHandler('resources/read', async (request, ctx) => {
    if (request.params.uri !== PANES_URI) throw new ResourceNotFoundError(request.params.uri);
    return { contents: [{ uri: PANES_URI, mimeType: 'application/json', text: await updates.read(ctx.mcpReq.signal) }] };
  });
  return server;
}
