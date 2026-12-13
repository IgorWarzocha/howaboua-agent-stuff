import test from 'node:test';
import assert from 'node:assert/strict';
import { createCoreBackend } from '../src/core.mjs';
import { dispatchAgent, prepareAgent } from '../src/agent-dispatch.mjs';

test('tracked input pins workspace, terminal, process and turn, then requires literal idle at Core', async () => {
  const cwd = '/project';
  const ready = { address: 't1', cwd, state: 'live', turn: 7, created_ms: 1000, pid: 45,
    status: { app: 'worker', state: 'idle' } };
  let record = ready, mismatch = false;
  const sends = [];
  const coreBackend = createCoreBackend({ async run(args) {
    if (args[1] === 'get') return { exit_code: 0, stdout: JSON.stringify(record) };
    sends.push(args);
    if (mismatch) return { exit_code: 10, stderr: '{"error":{"kind":"status_mismatch"}}' };
    return { exit_code: 0, stdout: JSON.stringify({ status: 'idle', turn: record.turn, started: true }) };
  } });
  const ctx = { coreBackend, targetPane: async () => ({ runtime: 'core', pane: await coreBackend.pane('t1') }) };
  const store = { save: (_job, state, reason) => ({ state, reason }) };
  const start = (workspace = cwd) => prepareAgent(ctx, 'key', 'core:t1', 'task', undefined, undefined, workspace);
  await assert.rejects(start(cwd + '-other'), { code: 'invalid_arguments' });
  for (const state of ['blocked', 'working', 'done', 'unknown', 'error']) {
    record = { ...ready, status: { app: 'worker', state } };
    await assert.rejects(start(), { code: state === 'blocked' ? 'target_blocked' : 'target_busy' });
  }
  record = ready;
  const batch = await start();
  for (const changed of [{ address: 't2' }, { cwd: cwd + '-other' }, { turn: 8 }, { pid: 46 }, { created_ms: 2000 },
    { status: { app: 'other', state: 'idle' } }, { status: { app: 'worker', state: 'blocked' } }]) {
    record = { ...ready, ...changed };
    assert.equal((await dispatchAgent(ctx, store, batch)).state, 'failed');
  }
  assert.equal(sends.length, 0);
  record = ready;
  mismatch = true;
  assert.deepEqual(await dispatchAgent(ctx, store, batch), { state: 'failed', reason: 'target_busy' });
  assert.deepEqual(sends, [['--json', 'send', 't1', '--if', 'idle', '--', batch.prompt]]);
  mismatch = false;
  for (const turn of [0, 7]) {
    record = { ...ready, turn };
    assert.equal((await dispatchAgent(ctx, store, await start())).state, 'sent');
  }
});
