// Installed Core gate: private sessions, synthetic OSC programs and loopback MCP only.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { config } from '../src/server.mjs';
import { createHandler } from '../src/http.mjs';
import { createRuntimes } from '../src/runtimes.mjs';
import { checkProtocols } from './protocol-smoke.mjs';
import { coreSmoke } from './core-live.mjs';

export async function checkLive() {
  const cfg = config();
  const token = randomBytes(32).toString('hex');
  const root = await mkdtemp(join(tmpdir(), 'herdr-mcp-core-'));
  let core, http, handler, client;
  try {
    core = await coreSmoke(cfg, root);
    handler = createHandler({ token, runner: createRuntimes({ core: core.runner }), origins: [] });
    http = createServer(handler); http.listen(0, '127.0.0.1'); await once(http, 'listening');
    const url = new URL(`http://127.0.0.1:${http.address().port}/mcp`);
    await checkProtocols(url, token);
    client = new Client({ name: 'core-smoke', version: '1' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    await core.exercise(async args => {
      const response = await client.callTool({ name: 'herdr', arguments: { args } }, { timeout: 35000 });
      const result = JSON.parse(response.content[0].text);
      assert.equal(result.code, 'ok', `${args[0]}: ${result.code} ${result.next ?? ''}`);
      assert.equal(response.isError, false);
      return result;
    });
  } finally {
    try { await client?.close(); } finally {
      try { await handler?.close(); } finally {
        http?.close(); http?.closeAllConnections();
        try { await core?.close(); } finally { await rm(root, { recursive: true, force: true }); }
      }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  checkLive().catch(error => { console.error(`Live smoke failed: ${error.message}`); process.exitCode = 1; });
}
