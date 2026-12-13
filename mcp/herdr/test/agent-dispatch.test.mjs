import test from 'node:test';
import assert from 'node:assert/strict';
import { createCoreBackend } from '../src/core.mjs';
import { dispatchAgent, prepareAgent } from '../src/agent-dispatch.mjs';

test('gateway rejects commands and control bytes before resolving a target', async () => {
  const ctx = { targetPane: () => assert.fail('unexpected target lookup') };
  for (const task of ['/new', ' \r\n\t/quit', '!pwd', '\t!!pwd', 'a\x1bb', 'a\x7fb', 'a\x9bb']) {
    await assert.rejects(prepareAgent(ctx, 'key', 'core:t1', task), { code: 'invalid_arguments' });
  }
});

test('tracked input pins workspace, terminal, process and turn for guarded idle and stable done', async () => {
  const cwd = '/project';
  const ready = { address: 't1', cwd, state: 'live', turn: 7, created_ms: 1000, pid: 45,
    status: { app: 'worker', state: 'idle' } };
  let record = ready, mismatch = false, receipt;
  const sends = [];
  const coreBackend = createCoreBackend({ async run(args) {
    if (args[1] === 'get') return { exit_code: 0, stdout: JSON.stringify(record) };
    sends.push(args);
    if (mismatch) return { exit_code: 10, stderr: '{"error":{"kind":"status_mismatch"}}' };
    return { exit_code: 0, stdout: JSON.stringify({ status: record.status.state, turn: record.turn, started: true, ...receipt }) };
  } });
  const ctx = { coreBackend, targetPane: async () => ({ runtime: 'core', pane: await coreBackend.pane('t1') }) };
  const plain = await prepareAgent(ctx, 'key', 'core:t1', '  Explain /tmp!\r\nNext\tline  ');
  assert.equal(plain.prompt, 'Explain /tmp!\nNext\tline');
  const store = { save: (_job, state, reason) => ({ state, reason }) };
  const start = (workspace = cwd) => prepareAgent(ctx, 'key', 'core:t1', 'task', undefined, undefined, workspace);
  await assert.rejects(start(cwd + '-other'), { code: 'invalid_arguments' });
  for (const state of ['blocked', 'unknown', 'error']) {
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
  sends.length = 0;
  const done = { ...ready, status: { app: 'worker', state: 'done' }, status_ms: 1500 };
  record = { ...done, turn: 0 };
  await assert.rejects(start(), { code: 'target_busy' });
  record = done;
  const completed = await start();
  for (const changed of [{ status_ms: 1600 }, { turn: 8 }, { pid: 47 }, { status: ready.status },
    { status: { app: 'worker', state: 'blocked' } }]) {
    record = { ...done, ...changed };
    assert.equal((await dispatchAgent(ctx, store, completed)).state, 'failed');
  }
  record = { ...done, status: { app: 'worker', state: 'working' } };
  assert.equal((await dispatchAgent(ctx, store, completed)).state, 'queued');
  record = done;
  assert.equal((await dispatchAgent(ctx, store, completed)).state, 'sent');
  assert.deepEqual(sends, [['--json', 'send', 't1', '--', completed.prompt]]);
  for (receipt of [{ status: 'working' }, { turn: 8 }, { started: 'yes' }]) {
    assert.deepEqual(await dispatchAgent(ctx, store, await start()), { state: 'uncertain', reason: 'receipt_mismatch' });
  }
  assert.equal(sends.length, 4, 'no replay after an uncertain acknowledgement');
});
