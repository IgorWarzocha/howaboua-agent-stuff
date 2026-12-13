import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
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

async function gateway(t) {
  const herdrState = await state(t);
  const pane = corePane('t1');
  const input = { request: 'first', target: pane.pane_id, task: 'private task', workspace: herdrState };
  const events = [];
  const core = { sends: [], reads: 0 };
  const record = { address: 't1', cwd: herdrState, turn: 1, state: 'live', pid: 45, created_ms: 12345,
    status: { app: 'test-agent', state: 'idle' } };
  const ok = data => ({ code: 'ok', stdout: JSON.stringify(data) });
  const ctx = {
    cfg: { herdrState }, watches: { notify: event => events.push(event), wake() {} },
    targetPane: () => ({ runtime: 'core', pane }),
    coreBackend: {
      pane: corePane,
      async call(args) {
        if (args[0] === 'get') return ok(record);
        if (args[0] === 'file') {
          core.reads++;
          return ok({ first: 1, last: 1, lines: 1, text: JSON.stringify(core.reply) });
        }
        core.sends.push(args);
        if (core.loseAck) throw new Error('lost acknowledgment');
        const prompt = args.at(-1);
        core.reply = { job: prompt.match(/job-[a-f0-9]{32}/)[0], nonce: prompt.match(/nonce: ([a-f0-9]{64})/)[1],
          terminal: 't1', text: 'exact 🐝' };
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
  return { ctx, pane, input, events, core, record, jobs, restart };
}

test('a wake can recover the original gateway request without the delegate response', async t => {
  const fixture = await gateway(t);
  const { ctx, pane, input, events, core, record, restart } = fixture;
  let { jobs } = fixture;
  // Concurrent retries, both responses lost: no client-side job registration.
  await Promise.all([jobs.delegateOwned(input), jobs.delegateOwned(input)]);
  await jobs.refresh();
  assert.equal(core.reads, 0);
  assert.equal(events.length, 0);
  record.turn++;
  record.status.state = 'done';
  jobs = restart();
  await jobs.refresh();
  assert.equal(events.length, 1);
  const [{ id, outcome }] = events;
  assert.equal(outcome, 'completed');
  assert.deepEqual(Object.keys(events[0]).sort(), ['id', 'key', 'outcome']);
  core.reply.text = 'changed';
  jobs = restart();
  const page = await jobs.resultOwned({ id });
  assert.equal(page.job.request, 'first');
  assert.equal(page.job.runtime, 'test-agent');
  assert.ok(!('reply_hash' in page.job));
  assert.equal(page.text, 'exact 🐝');
  assert.equal((await jobs.resultOwned({ id, request: 'first', offset: 6 })).text, '🐝');
  assert.deepEqual(await jobs.delegateOwned(input), { replay: true, job: page.job });
  const denied = { code: 'invalid_arguments' };
  await assert.rejects(jobs.resultOwned({ id, request: 'wrong' }), denied);
  await assert.rejects(jobs.delegateOwned({ ...input, workspace: '/elsewhere' }), denied);
  await assert.rejects(jobs.execute(['delegate', input.request, input.target, input.task]), denied);
  assert.equal(core.sends.length, 1);
  assert.equal(events.length, 1);
  assert.equal(core.reads, 1);
  record.status.state = 'idle';
  const later = await jobs.delegateOwned({ ...input, request: 'later' });
  record.turn += 2;
  record.status.state = 'idle';
  const rejected = await jobs.resultOwned({ id: later.job.id });
  assert.equal(rejected.job.reason, 'turn_changed');
  assert.equal(rejected.available, false);
  assert.equal(core.reads, 1);
  const replaced = await jobs.delegateOwned({ ...input, request: 'replaced' });
  record.pid++;
  record.status.state = 'idle';
  const lost = await jobs.resultOwned({ id: replaced.job.id });
  assert.equal(lost.job.state, 'failed');
  assert.equal(lost.job.reason, 'pane_not_found');
  const invalid = await jobs.delegateOwned({ ...input, request: 'wrong-nonce' });
  core.reply.nonce = 'bad';
  record.turn++;
  record.status.state = 'done';
  const malformed = await jobs.resultOwned({ id: invalid.job.id });
  assert.equal(malformed.job.state, 'failed');
  assert.equal(malformed.available, false);
  assert.equal(jobs.active(), false);
  const foreign = { id: 'job-' + 'b'.repeat(32), request: 'standalone', pane_id: pane.pane_id, state: 'reserved' };
  const store = openJobs(ctx);
  try { store.reserve([foreign], 'other'); } finally { store.close(); }
  await assert.rejects(jobs.resultOwned({ id: foreign.id, request: foreign.request }), denied);
  await assert.rejects(jobs.delegateOwned({ ...input, request: foreign.request }), denied);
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
  record.turn++;
  record.status.state = 'idle';
  // A new arrival must not jump the queue even if Core now reports idle.
  const second = await jobs.delegateOwned({ ...input, request: 'second', task: 'next task' });
  assert.equal(second.job.state, 'queued');
  assert.deepEqual(core.sends, []);
  await Promise.all([jobs.refresh(), jobs.refresh(), jobs.resultOwned({ id: a.job.id })]);
  assert.equal(core.sends.length, 1);
  assert.deepEqual(core.sends[0].slice(0, -1), ['send', 't1', '--if', 'idle', '--']);
  assert.ok(core.sends[0].at(-1).includes(input.task));
  assert.equal(core.reply.job, a.job.id);
  // The first send still owns the pane until its turn advances.
  record.status.state = 'idle';
  await jobs.refresh();
  assert.equal(core.sends.length, 1);
  record.turn++;
  await jobs.refresh();
  await jobs.refresh();
  assert.equal(core.reply.job, second.job.id);
  core.reply.text = 'second answer';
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
