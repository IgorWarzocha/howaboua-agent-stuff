import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCoreBackend } from '../src/core.mjs';
import { dispatchAgent, prepareAgent } from '../src/agent-dispatch.mjs';
import { dispatch, prepare } from '../src/job-dispatch.mjs';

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

test('standalone delegate accepts idle and stable done Pi panes while pinning process and turn', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'herdr-standalone-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'session.jsonl');
  await writeFile(path, JSON.stringify({ type: 'session', version: 3, id: 'session' }) + '\n');
  const base = { address: 't1', cwd: dir, state: 'live', turn: 3, created_ms: 1000, pid: 45,
    status_ms: 2500, status: { app: 'pi', state: 'done' }, labels: { 'pi.session_file': path } };
  let record = base, receipt;
  const calls = [];
  const coreBackend = createCoreBackend({ async run(args) {
    if (args[1] === 'get') return { exit_code: 0, stdout: JSON.stringify(record) };
    calls.push(args);
    return { exit_code: 0, stdout: JSON.stringify({ status: record.status.state, turn: record.turn, started: true, ...receipt }) };
  } });
  const ctx = {
    coreBackend,
    controls: {
      async execute(args) {
        calls.push(args);
        return { code: 'ok', stdout: JSON.stringify({ pane_id: 'core:t1', turn: record.turn, started: true }) };
      },
    },
    targetPane: async () => ({ runtime: 'core', pane: await coreBackend.pane('t1') }),
  };
  const store = { save: (_job, state, reason) => ({ state, reason }) };

  record = { ...base, turn: 0 };
  await assert.rejects(prepare(ctx, 'k0', 'core:t1', 'task'), { code: 'target_busy' });

  record = base;
  const prepared = await prepare(ctx, 'k1', 'core:t1', 'task');
  for (const changed of [{ status_ms: 2600 }, { turn: 4 }, { pid: 46 }, { created_ms: 2000 },
    { cwd: dir + '-other' }, { status: { app: 'pi', state: 'idle' } }]) {
    record = { ...base, ...changed };
    assert.deepEqual(await dispatch(ctx, store, prepared), { state: 'failed', reason: 'target_changed' });
  }
  assert.equal(calls.length, 0);

  record = base;
  assert.deepEqual(await dispatch(ctx, store, prepared), { state: 'sent', reason: undefined });
  assert.deepEqual(calls, [['--json', 'send', 't1', '--', prepared.prompt]]);

  receipt = { status: 'working' };
  assert.deepEqual(await dispatch(ctx, store, await prepare(ctx, 'k2', 'core:t1', 'task')),
    { state: 'uncertain', reason: 'receipt_mismatch' });

  receipt = undefined;
  calls.length = 0;
  record = { ...base, status: { app: 'pi', state: 'idle' } };
  const idleItem = await prepare(ctx, 'k3', 'core:t1', 'task');
  assert.deepEqual(await dispatch(ctx, store, idleItem), { state: 'sent', reason: undefined });
  assert.deepEqual(calls, [['guarded-send', 'core:t1', 'idle', idleItem.prompt]]);
});
