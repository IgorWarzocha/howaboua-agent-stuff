import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { config, configuredToken, localMcpUrl } from '../src/server.mjs';
import { checkProtocols } from './protocol-smoke.mjs';

export async function checkConnection(url) {
  const cfg = config();
  const token = cfg.mcpEnabled ? await configuredToken(cfg) : undefined;
  const targets = new URL(url);
  targets.pathname = targets.pathname.replace(/\/$/, '') + '/agents/targets';
  const deadline = Date.now() + 10000;
  while (true) {
    try {
      assert.equal((await fetch(token ? url : targets, { method: 'POST', signal: AbortSignal.timeout(1000) })).status, 401,
        'The endpoint must reject unauthenticated requests');
      break;
    } catch (error) {
      if (error.cause?.code !== 'ECONNREFUSED' || Date.now() >= deadline) throw error;
      await delay(100);
    }
  }
  if (token) return checkProtocols(url, token);
  assert.equal((await fetch(url, { method: 'POST', signal: AbortSignal.timeout(1000) })).status, 404,
    'Full MCP must not be available in gateway-only mode');
  const response = await fetch(targets, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000), body: '{}',
    headers: { Authorization: 'Bearer ' + cfg.gateway.read, 'Content-Type': 'application/json' },
  });
  assert.equal(response.status, 200, 'Gateway discovery failed');
  assert.ok(Array.isArray((await response.json()).targets));
  console.log('ok: authenticated Herdr gateway discovery, full MCP disabled');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const local = localMcpUrl(config());
  const url = process.argv[2] === '--local' ? local : process.env.HERDR_MCP_URL ?? local;
  checkConnection(url).catch(error => { console.error(`Connection check failed: ${error.message}`); process.exitCode = 1; });
}
