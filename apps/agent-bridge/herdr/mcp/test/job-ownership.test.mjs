import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { corePane } from '../src/core-routing.mjs';
import { createJobs } from '../src/jobs.mjs';
import { openJobs } from '../src/job-store.mjs';
import { createDelivery, openWatches } from '../src/watch-store.mjs';

async function state(t) {
  const dir = await mkdtemp(join(tmpdir(), 'herdr-job-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function developerContext() {
  return { '@howaboua/pi-codex-conversion/developer-message': { protocol: 1, id: crypto.randomUUID() } };
}

async function gateway(t) {
  const herdrState = await state(t);
  const pane = corePane('t1');
  const input = { request: 'first', target: pane.pane_id, task: 'private task', workspace: herdrState };
  const events = [];
  const core = { sends: [] };
  const path = join(herdrState, 'session.jsonl');
  await writeFile(path, JSON.stringify({ type: 'session', version: 3, id: 'session' }) + '\n');
  let tail = null, sequence = 0;
  async function append(entry, parentId = tail) {
    const id = String(++sequence);
    await appendFile(path, JSON.stringify({ id, parentId, ...entry }) + '\n');
    tail = id;
  }
  async function message(role, text, parentId = tail) {
    const message = { role, content: [{ type: 'text', text }] };
    if (role === 'assistant') message.stopReason = 'stop';
    await append({ type: 'message', message }, parentId);
  }
  async function exchange(task, answer) {
    await message('user', task);
    await message('assistant', answer);
  }
  const record = { address: 't1', cwd: herdrState, turn: 1, state: 'live', pid: 45, created_ms: 12345,
    status: { app: 'pi', state: 'idle' }, labels: { 'pi.session_file': path } };
  const ok = data => ({ code: 'ok', stdout: JSON.stringify(data) });
  const ctx = {
    cfg: { herdrState }, watches: { notify: event => events.push(event), wake() {} },
    targetPane: () => ({ runtime: 'core', pane }),
    coreBackend: {
      pane: corePane,
      async call(args) {
        if (args[0] === 'get') return ok(record);
        core.sends.push(args);
        if (core.loseAck) throw new Error('lost acknowledgment');
        const status = record.status.state;
        record.status.state = 'working';
        return ok({ status, turn: record.turn, started: true });
      },
    },
  };
  let jobs = createJobs(ctx);
  t.after(() => jobs.stop());
  function restart() {
    jobs.stop();
    jobs = createJobs(ctx);
    jobs.start();
    return jobs;
  }
  return { ctx, pane, input, events, core, record, jobs, restart, path, append, message, exchange };
}

test('a wake can recover the original gateway request without the delegate response', async t => {
  const fixture = await gateway(t);
  const { ctx, pane, input, events, core, record, restart } = fixture;
  let { jobs } = fixture;
  // Concurrent retries, both responses lost: no client-side job registration.
  await Promise.all([jobs.delegateOwned(input), jobs.delegateOwned(input)]);
  await jobs.refresh();
  assert.deepEqual(core.sends, [['send', 't1', '--if', 'idle', '--', input.task]]);
  assert.equal(events.length, 0);
  await fixture.message('user', input.task);
  // A fresh Notes-enabled session persists startup context after the user entry.
  await fixture.append({ type: 'custom_message', customType: 'notes-compaction:roles',
    display: false, content: 'Current role: none', details: developerContext() });
  const windowId = crypto.randomUUID();
  await fixture.append({ type: 'custom_message', customType: 'notes-compaction:window:v1',
    display: true, content: '<context_window>Agent name: worker</context_window>',
    details: { ...developerContext(), protocol: 1, kind: 'window', trim: false,
      identity: { firstWindowId: windowId, currentWindowId: windowId, windowNumber: 0 } } });
  await fixture.message('assistant', 'exact 🐝');
  record.turn++;
  record.status.state = 'done';
  jobs = restart();
  await jobs.refresh();
  assert.equal(events.length, 1);
  const [{ id, outcome }] = events;
  assert.equal(outcome, 'completed');
  assert.deepEqual(Object.keys(events[0]).sort(), ['id', 'key', 'outcome']);
  await rm(fixture.path);
  jobs = restart();
  const page = await jobs.resultOwned({ id });
  assert.equal(page.job.request, 'first');
  assert.equal(page.job.runtime, 'pi');
  assert.equal(page.job.result_mode, 'session');
  for (const key of ['path', 'cursor', 'digest', 'task']) assert.ok(!(key in page.job));
  assert.equal(page.text, 'exact 🐝');
  assert.equal((await jobs.resultOwned({ id, request: 'first', offset: 6 })).text, '🐝');
  assert.deepEqual(await jobs.delegateOwned(input), { replay: true, job: page.job });
  const denied = { code: 'invalid_arguments' };
  await assert.rejects(jobs.resultOwned({ id, request: 'wrong' }), denied);
  await assert.rejects(jobs.delegateOwned({ ...input, workspace: '/elsewhere' }), denied);
  await assert.rejects(jobs.execute(['delegate', input.request, input.target, input.task]), denied);
  assert.equal(core.sends.length, 1);
  assert.equal(events.length, 1);
  record.status.state = 'idle';
  const later = await jobs.delegateOwned({ ...input, request: 'later' });
  record.turn += 2;
  record.status.state = 'idle';
  const rejected = await jobs.resultOwned({ id: later.job.id });
  assert.equal(rejected.job.reason, 'turn_changed');
  assert.equal(rejected.available, false);
  const replaced = await jobs.delegateOwned({ ...input, request: 'replaced' });
  record.pid++;
  record.status.state = 'idle';
  const lost = await jobs.resultOwned({ id: replaced.job.id });
  assert.equal(lost.job.state, 'failed');
  assert.equal(lost.job.reason, 'pane_not_found');
  assert.equal(jobs.active(), false);
  const foreign = { id: 'job-' + 'b'.repeat(32), request: 'standalone', pane_id: pane.pane_id, state: 'reserved' };
  const store = openJobs(ctx);
  try { store.reserve([foreign], 'other'); } finally { store.close(); }
  await assert.rejects(jobs.resultOwned({ id: foreign.id, request: foreign.request }), denied);
  await assert.rejects(jobs.delegateOwned({ ...input, request: foreign.request }), denied);
});

test('automatic subdirectory guidance after a tool result preserves one exact gateway answer', async t => {
  const { input, jobs, record, append, message, exchange, events, core, restart } = await gateway(t);
  const { job } = await jobs.delegateOwned(input);
  await message('user', input.task);
  await append({ type: 'message', message: { role: 'assistant', stopReason: 'toolUse' } });
  await message('toolResult', 'tool output');
  await append({ type: 'custom_message', customType: 'subdir-agents-context', display: true,
    details: { ...developerContext(), subdirContextAutoload: { files: [{ path: '/project/AGENTS.md', sha256: 'a'.repeat(64) }] } } });
  await message('assistant', 'exact answer');
  record.turn++;
  record.status.state = 'done';
  await Promise.all([jobs.refresh(), jobs.resultOwned({ id: job.id })]);
  const recovered = restart();
  await exchange('another task', 'another answer');
  assert.equal((await recovered.resultOwned({ id: job.id, request: input.request })).text, 'exact answer');
  assert.deepEqual(events.map(e => e.outcome), ['completed']);
  assert.equal(core.sends.length, 1);
});

test('Core completion triggers optional capture once, even when the session becomes unreadable', async t => {
  for (const scenario of ['shell', 'new context type', 'unreadable', 'no final', 'error', 'lost ack']) {
    const { input, jobs, record, append, message, events, core, path, restart } = await gateway(t);
    core.loseAck = scenario === 'lost ack';
    const { job } = await jobs.delegateOwned(input);
    await message('user', input.task);
    await append({ type: 'message', message: { role: 'assistant', stopReason: 'toolUse' } });
    await message('toolResult', 'tool output');
    await append({ type: 'custom_message', customType: scenario === 'shell' ? 'codex-shell-completion' : 'new-context',
      display: true, details: developerContext() });
    if (scenario !== 'no final') await message('assistant', 'exact answer');
    if (scenario === 'unreadable' || core.loseAck) await rm(path);
    if (core.loseAck) record.status.state = 'working';
    await jobs.refresh();
    assert.equal(events.length, core.loseAck ? 1 : 0);
    if (core.loseAck) assert.equal(jobs.get(job.id).state, 'uncertain');
    record.turn++;
    record.status.state = scenario === 'error' ? 'error' : 'done';
    const [page] = await Promise.all([jobs.resultOwned({ id: job.id }), jobs.refresh()]);
    const valid = ['shell', 'new context type'].includes(scenario);
    const state = core.loseAck ? 'uncertain' : scenario === 'error' ? 'failed' : 'completed';
    assert.equal(page.job.state, state, scenario);
    assert.equal(page.available, valid, scenario);
    assert.equal(page.text, valid ? 'exact answer' : undefined);
    if (state === 'completed' && !valid) assert.ok(page.job.capture_reason);
    if (state === 'failed') assert.equal(page.job.reason, 'target_error');
    const recovered = restart();
    assert.deepEqual(await recovered.resultOwned({ id: job.id }), page);
    assert.deepEqual(events.map(e => e.outcome), [core.loseAck ? 'blocked' : state]);
    assert.equal(core.sends.length, 1);
  }
});

test('gateway never returns another prompt, branch or interleaved turn as the requested answer', async t => {
  for (const conflict of ['other prompt', 'wrong branch', 'custom kickoff', 'extra turn', 'unmarked steer', 'second final', 'after final']) {
    const { input, jobs, record, append, message, exchange } = await gateway(t);
    const { job } = await jobs.delegateOwned(input);
    if (conflict === 'other prompt') await exchange('unrelated', 'wrong answer');
    if (conflict === 'wrong branch') {
      await message('user', input.task);
      await message('assistant', 'wrong answer', null);
    }
    if (conflict === 'custom kickoff') {
      await message('user', input.task);
      await append({ type: 'custom_message', customType: 'other-task', display: true, content: 'different task' });
      await message('assistant', 'wrong answer');
    }
    if (conflict === 'unmarked steer') {
      await message('user', input.task);
      await append({ type: 'message', message: { role: 'assistant', stopReason: 'toolUse' } });
      await message('toolResult', 'tool output');
      await append({ type: 'custom_message', customType: 'subdir-agents-context', display: true });
      await message('assistant', 'wrong answer');
    }
    if (conflict === 'second final' || conflict === 'after final') {
      await exchange(input.task, 'ambiguous answer');
      if (conflict === 'after final') await append({ type: 'custom_message', details: developerContext() });
      else await message('assistant', 'another answer');
    }
    if (conflict === 'extra turn') {
      await exchange(input.task, 'ambiguous answer');
      await exchange(input.task, 'another answer');
    }
    record.turn++;
    record.status.state = 'done';
    const page = await jobs.resultOwned({ id: job.id });
    assert.equal(page.job.state, 'completed', conflict);
    assert.equal(page.job.capture_reason, 'interleaved', conflict);
    assert.equal(page.available, false);
    assert.ok(!('text' in page));
  }
});

test('a terminal assistant error is not a capture failure', async t => {
  const { input, jobs, record, append, message } = await gateway(t);
  const { job } = await jobs.delegateOwned(input);
  await message('user', input.task);
  await append({ type: 'message', message: { role: 'assistant', stopReason: 'error' } });
  record.turn++;
  record.status.state = 'idle';
  const page = await jobs.resultOwned({ id: job.id });
  assert.equal(page.job.reason, 'assistant_error');
  assert.equal(page.job.failure_stage, undefined);
  assert.equal(page.available, false);
});

test('a status-only agent completes without inventing an answer or reading a file', async t => {
  const { input, core, events, jobs, record, restart } = await gateway(t);
  record.status.app = 'worker';
  delete record.labels;
  const { job } = await jobs.delegateOwned(input);
  assert.equal(job.result_mode, 'status');
  record.turn++;
  record.status.state = 'done';
  await jobs.refresh();
  assert.deepEqual(events.map(({ id, outcome }) => [id, outcome]), [[job.id, 'completed']]);
  const recovered = restart();
  const page = await recovered.resultOwned({ id: job.id });
  assert.equal(page.job.state, 'completed');
  assert.equal(page.available, false);
  assert.ok(!('text' in page));
  assert.deepEqual(core.sends, [['send', 't1', '--if', 'idle', '--', input.task]]);
  // A later turn alone cannot prove delivery after a lost acknowledgement.
  core.loseAck = true;
  record.status.state = 'idle';
  const lost = await recovered.delegateOwned({ ...input, request: 'unknown' });
  record.turn++;
  await recovered.refresh();
  assert.equal(recovered.get(lost.job.id).state, 'uncertain');
  assert.equal(core.sends.length, 2);
});

test('busy gateway requests survive restart and drain in order with one exact completion each', async t => {
  const fixture = await gateway(t);
  const { input, events, core, record, restart } = fixture;
  let { jobs } = fixture;
  record.status.state = 'working';
  const [a, b] = await Promise.all([jobs.delegateOwned(input), jobs.delegateOwned(input)]);
  assert.notEqual(a.replay, b.replay);
  assert.deepEqual(a.job, b.job);
  assert.equal(a.job.state, 'queued');
  assert.ok(!('task' in a.job));
  assert.equal(jobs.active(), true);
  jobs = restart();
  assert.deepEqual(await jobs.delegateOwned(input), { replay: true, job: a.job });
  await assert.rejects(jobs.delegateOwned({ ...input, task: 'changed' }), { code: 'invalid_arguments' });
  await jobs.refresh();
  assert.deepEqual(events, []);
  // Even identical text from the previous turn must be behind the dispatch cursor.
  await fixture.exchange(input.task, 'stale answer');
  record.turn++;
  record.status.state = 'idle';
  // A new arrival must not jump the queue even if Core now reports idle.
  const second = await jobs.delegateOwned({ ...input, request: 'second', task: 'next task' });
  assert.equal(second.job.state, 'queued');
  assert.deepEqual(core.sends, []);
  await Promise.all([jobs.refresh(), jobs.refresh(), jobs.resultOwned({ id: a.job.id })]);
  assert.equal(core.sends.length, 1);
  assert.deepEqual(core.sends[0], ['send', 't1', '--if', 'idle', '--', input.task]);
  // The first send still owns the pane until its turn advances.
  record.status.state = 'idle';
  await jobs.refresh();
  assert.equal(core.sends.length, 1);
  await fixture.exchange(input.task, 'exact 🐝');
  record.turn++;
  await jobs.refresh();
  await jobs.refresh();
  assert.deepEqual(core.sends[1], ['send', 't1', '--if', 'idle', '--', 'next task']);
  await fixture.exchange('next task', 'second answer');
  record.turn++;
  record.status.state = 'done';
  await jobs.refresh();
  jobs = restart();
  await jobs.refresh();
  assert.deepEqual(events.map(({ id, outcome }) => [id, outcome]),
    [[a.job.id, 'completed'], [second.job.id, 'completed']]);
  assert.equal((await jobs.resultOwned({ id: a.job.id })).text, 'exact 🐝');
  assert.equal((await jobs.resultOwned({ id: second.job.id })).text, 'second answer');
  assert.equal(core.sends.length, 2);
  assert.equal(jobs.active(), false);
});

test('a queued job never follows a replacement process or retries an uncertain send', async t => {
  const { input, core, record, jobs, restart } = await gateway(t);
  record.status.state = 'working';
  const { job } = await jobs.delegateOwned(input);
  record.pid++;
  record.status.state = 'idle';
  await jobs.refresh();
  assert.equal(jobs.get(job.id).state, 'failed');
  assert.equal(core.sends.length, 0);
  record.status.state = 'working';
  const switched = await jobs.delegateOwned({ ...input, request: 'switched' });
  record.labels['pi.session_file'] = join(input.workspace, 'other.jsonl');
  record.status.state = 'idle';
  await jobs.refresh();
  assert.equal(jobs.get(switched.job.id).state, 'failed');
  assert.equal(core.sends.length, 0);
  record.status.state = 'working';
  const next = { ...input, request: 'lost' };
  const lost = await jobs.delegateOwned(next);
  record.status.state = 'idle';
  core.loseAck = true;
  await jobs.refresh();
  assert.equal(jobs.get(lost.job.id).state, 'uncertain');
  const waiting = await jobs.delegateOwned({ ...input, request: 'behind-uncertain' });
  assert.equal(waiting.job.state, 'queued');
  const recovered = restart();
  await recovered.refresh();
  assert.equal((await recovered.delegateOwned(next)).job.id, lost.job.id);
  await recovered.refresh();
  assert.equal(core.sends.length, 1);
  assert.equal(recovered.get(waiting.job.id).state, 'queued');
});

test('cancelling queued jobs unblocks successors without interrupting; active interrupt checks process identity', async t => {
  const { input, ctx, core, record, jobs } = await gateway(t);
  const interrupts = [];
  ctx.controls = {
    async execute(args) {
      interrupts.push(args);
      return { code: 'ok', stdout: JSON.stringify({ pane_id: args[1], key: 'esc', outcome: 'stopped' }) };
    },
  };
  record.status.state = 'working';
  const first = await jobs.delegateOwned({ ...input, request: 'q-1', task: 'first queued' });
  const second = await jobs.delegateOwned({ ...input, request: 'q-2', task: 'second queued' });
  assert.equal((await jobs.resultOwned({ request: 'q-1' })).job.id, first.job.id);

  // Cancelling a queued job must not interrupt the running process and must unblock the next queued job.
  const cancelledQueued = await jobs.cancelOwned({ request: 'q-1', interrupt: true });
  assert.equal(cancelledQueued.interrupted, false);
  assert.deepEqual(interrupts, []);

  record.status.state = 'idle';
  await jobs.refresh();
  assert.equal(core.sends.length, 1);
  assert.equal(core.sends[0].at(-1), 'second queued');

  // Interrupting an active job must skip hc interrupt if the process was replaced.
  record.pid++;
  const replaced = await jobs.cancelOwned({ id: second.job.id, interrupt: true });
  assert.equal(replaced.interrupted, false);
  assert.deepEqual(interrupts, []);

  // Matching pid/created_ms sends hc interrupt and stops tracking.
  record.status.state = 'idle';
  const live = await jobs.delegateOwned({ ...input, request: 'q-3', task: 'runaway' });
  const stopped = await jobs.cancelOwned({ id: live.job.id, interrupt: true });
  assert.equal(stopped.interrupted, true);
  assert.equal(stopped.job.state, 'stopped');
  assert.deepEqual(interrupts, [['interrupt', 'core:t1']]);
});

test('standalone delegate queues busy Pi panes in order and resumes on refresh', async t => {
  const { ctx, core, record, jobs, exchange } = await gateway(t);
  ctx.controls = {
    async execute([verb, paneId, expected, text]) {
      assert.equal(verb, 'guarded-send');
      core.sends.push([verb, paneId, expected, text]);
      record.status.state = 'working';
      return { code: 'ok', stdout: JSON.stringify({ pane_id: paneId, turn: record.turn, started: true }) };
    },
  };
  record.status.state = 'working';
  const res = JSON.parse((await jobs.execute(['delegate', 'sa-1', 'core:t1', 'queued standalone'])).stdout);
  assert.equal(res.jobs.length, 1);
  assert.equal(res.jobs[0].state, 'queued');
  assert.ok(!('task' in res.jobs[0]));
  assert.equal(core.sends.length, 0);

  record.status.state = 'idle';
  await jobs.refresh();
  assert.equal(core.sends.length, 1);
  const prompt = core.sends[0][3];
  assert.match(prompt, /queued standalone$/);
  await exchange(prompt, 'standalone answer');
  record.turn++;
  record.status.state = 'done';
  const result = JSON.parse((await jobs.execute(['result', res.jobs[0].id])).stdout);
  assert.equal(result.available, true);
  assert.equal(result.text, 'standalone answer');
});

test('a replayed completion delivers only ID and outcome with the original transition key', async t => {
  const herdrState = await state(t);
  const deliveries = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    deliveries.push({ key: req.headers['idempotency-key'], data: JSON.parse(body) });
    res.writeHead(deliveries.length === 1 ? 503 : 200).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const cfg = { herdrState, eventsURL: 'http://127.0.0.1:' + server.address().port, eventsToken: 'test' };
  const event = { id: 'job-' + 'a'.repeat(32), outcome: 'completed', key: crypto.randomUUID() };
  for (const pending of [1, 0]) {
    const store = openWatches(cfg);
    const controller = new AbortController();
    try {
      store.record(event);
      await createDelivery(cfg, store, controller.signal)();
      assert.equal(store.pending(), pending);
      assert.equal(store.history(event.id, Number.MAX_SAFE_INTEGER).length, 1);
    } finally { controller.abort(); store.close(); }
  }
  const expected = { key: event.key, data: { id: event.id, outcome: event.outcome } };
  assert.deepEqual(deliveries, [expected, expected]);
});
