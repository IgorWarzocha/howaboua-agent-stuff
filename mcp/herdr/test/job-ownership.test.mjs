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

test('a wake can recover the original gateway request without the delegate response', async t => {
  const herdrState = await state(t);
  const pane = corePane('t1');
  const input = { request: 'first', target: pane.pane_id, task: 'private task', workspace: herdrState };
  const events = [];
  let sends = 0, reads = 0, reply;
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
          reads++;
          return ok({ first: 1, last: 1, lines: 1, text: JSON.stringify(reply) });
        }
        sends++;
        const prompt = args.at(-1);
        reply = { job: prompt.match(/job-[a-f0-9]{32}/)[0], nonce: prompt.match(/nonce: ([a-f0-9]{64})/)[1],
          terminal: 't1', text: 'exact 🐝' };
        record.status.state = 'working';
        return ok({ status: 'idle', turn: record.turn, started: true });
      },
    },
  };
  let jobs = createJobs(ctx);
  t.after(() => jobs.stop());
  // Concurrent retries, both responses lost: no client-side job registration.
  await Promise.all([jobs.delegateOwned(input), jobs.delegateOwned(input)]);
  await jobs.refresh();
  assert.equal(reads, 0);
  assert.equal(events.length, 0);
  record.turn++;
  record.status.state = 'done';
  jobs.stop();
  jobs = createJobs(ctx);
  jobs.start();
  await jobs.refresh();
  assert.equal(events.length, 1);
  const [{ id, outcome }] = events;
  assert.equal(outcome, 'completed');
  assert.deepEqual(Object.keys(events[0]).sort(), ['id', 'key', 'outcome']);
  reply.text = 'changed';
  jobs.stop();
  jobs = createJobs(ctx);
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
  assert.equal(sends, 1);
  assert.equal(events.length, 1);
  assert.equal(reads, 1);
  record.status.state = 'idle';
  const later = await jobs.delegateOwned({ ...input, request: 'later' });
  record.turn += 2;
  record.status.state = 'idle';
  const rejected = await jobs.resultOwned({ id: later.job.id });
  assert.equal(rejected.job.reason, 'turn_changed');
  assert.equal(rejected.available, false);
  assert.equal(reads, 1);
  const replaced = await jobs.delegateOwned({ ...input, request: 'replaced' });
  record.pid++;
  record.status.state = 'idle';
  const lost = await jobs.resultOwned({ id: replaced.job.id });
  assert.equal(lost.job.state, 'failed');
  assert.equal(lost.job.reason, 'pane_not_found');
  const invalid = await jobs.delegateOwned({ ...input, request: 'wrong-nonce' });
  reply.nonce = 'bad';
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
