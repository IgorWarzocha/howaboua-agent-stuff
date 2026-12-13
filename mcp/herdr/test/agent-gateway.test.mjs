import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createHandler } from '../src/http.mjs';
import { createRuntimes } from '../src/runtimes.mjs';
import { config } from '../src/server.mjs';

test('agent gateway isolates read, delegate, events and MCP authority and never accepts raw commands', async t => {
  const read = 'r'.repeat(32), delegate = 'd'.repeat(32), events = 'e'.repeat(32), token = 'a'.repeat(64);
  const env = { HERDR_MCP_READ_TOKEN: read, HERDR_MCP_DELEGATE_TOKEN: delegate,
    HERDR_MCP_EVENTS_URL: 'http://127.0.0.1:1234/ingest', HERDR_EVENTS_TOKEN: events };
  assert.equal(config({}).gateway, undefined);
  for (const value of [undefined, read, events]) {
    assert.throws(() => config({ ...env, HERDR_MCP_DELEGATE_TOKEN: value }));
  }
  const herdrState = await mkdtemp(join(tmpdir(), 'herdr-http-'));
  const calls = [];
  const core = { async run(args) {
    calls.push(args[1]);
    const terminal = { address: 't1', status: 'idle', turn: 0, state: 'live', cwd: '/project', where: 'private' };
    const data = args[1] === 'ls' ? { terminals: [
      { ...terminal, agent: 'worker' }, { ...terminal, address: 't2', agent: 'other', state: 'finished' },
      { ...terminal, address: 't3', agent: 'shell', status: null },
    ] } : { ...terminal, status: { app: 'worker', state: 'idle' } };
    return { exit_code: 0, stdout: JSON.stringify(data), stderr: '' };
  } };
  const runner = createRuntimes({ core, cfg: { herdrState } });
  const { gateway } = config(env);
  assert.throws(() => createHandler({ token: read, runner, gateway }));
  const oauth = { matches: () => false, authenticate: auth => auth === 'Bearer mcp-grant', close() {} };
  const handler = createHandler({ token, origins: [], runner, gateway, oauth });
  const http = createServer(handler);
  t.after(async () => {
    http.close(); http.closeAllConnections();
    await handler.close(); runner.stop();
    await rm(herdrState, { recursive: true, force: true });
  });
  http.listen(0, '127.0.0.1'); await once(http, 'listening');
  const base = 'http://127.0.0.1:' + http.address().port + '/mcp';
  const post = (route, key, body = {}) => fetch(base + (route ? '/agents/' + route : ''), {
    method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  for (const [route, key] of [['targets', token], ['targets', events], ['targets', 'mcp-grant'], ['result', delegate],
    ['delegate', read], ['', read], ['', delegate]]) {
    assert.equal((await post(route, key)).status, 401);
  }
  const input = { request: 'test', target: 'core:t2', task: 'reply' };
  for (const extra of [{ target: 'alias' }, { args: ['send'] }, { machine: null }, { task: ' ' }]) {
    assert.equal((await post('delegate', delegate, { ...input, ...extra })).status, 400);
  }
  assert.deepEqual(calls, []);
  const { targets } = await (await post('targets', read, { machine: 'local', workspace: '/project' })).json();
  assert.deepEqual(targets[0], { target: 'core:t1', machine: 'local', machine_id: 'local',
    workspace: '/project', status: 'idle', runtime: 'worker', capabilities: ['delegate', 'file_result'] });
  assert.equal(targets.length, 1);
  assert.deepEqual((await (await post('targets', read, { workspace: '/other' })).json()).targets, []);
  // The returned address disagrees with the one requested. Never send on another terminal.
  assert.deepEqual(await (await post('delegate', delegate, input)).json(), { error: 'bridge_error' });
  assert.deepEqual(await (await post('result', read, { id: 'job-' + '0'.repeat(32) })).json(),
    { error: 'invalid_arguments' });
  assert.deepEqual(calls, ['ls', 'ls', 'get']);
});
