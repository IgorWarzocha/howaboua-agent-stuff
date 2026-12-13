import { BridgeError, exceptionResult } from './errors.mjs';
import { digest, dispatch, observe, prepare } from './job-dispatch.mjs';
import { inspectJob } from './job-reader.mjs';
import { openJobs, tracking } from './job-store.mjs';

export const VERBS = ['delegate', 'jobs', 'job', 'result'];
export const GUIDE = `delegate REQUEST_KEY TARGET TASK [TARGET TASK ...] — explicitly dispatch to 1–8 distinct idle Core Pi panes reporting session paths. Use a unique key per batch; identical retries return receipts without resending.
jobs [OFFSET] | job ID | result ID [CHAR_OFFSET] | job stop ID
Use job to reconcile, result for that request's exact persisted Pi text. Uncertain delivery is never replayed. Stop ends tracking only; interrupt separately. Remote jobs require Node.js there.`;

const ok = data => ({ code: 'ok', exit_code: 0, stdout: JSON.stringify(data), stderr: '' });
function invalid(hint = GUIDE) { throw new BridgeError('invalid_arguments', hint); }
function number(value = '0') {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) invalid();
  return Number(value);
}

function receipt(job) {
  if (!job) return;
  const { path, digest, event, cursor, ...fields } = job;
  return { ...fields, session_id: cursor.session, user_message_id: cursor.user, message_id: cursor.message };
}

// Leave runner slots for interactive work, even on a large fan-out.
async function pool(values, run) {
  const results = [];
  let next = 0;
  async function worker() {
    while (next < values.length) {
      const index = next++;
      results[index] = await run(values[index]);
    }
  }
  await Promise.all([worker(), worker()]);
  return results;
}

export function createJobs(ctx) {
  const store = ctx.cfg.herdrState && openJobs(ctx);
  const pending = new Map();
  const lifetime = new AbortController();
  let refreshing;
  function start() {
    if (!store) return;
    for (const job of store.pending()) {
      store.publish(job);
      if (job.state === 'reserved') store.save(job, 'failed', 'not_sent');
      if (job.state === 'sending') store.save(job, 'uncertain', 'lost_acknowledgment');
    }
    if (store.active()) ctx.watches.wake();
  }

  async function reconcile(id, signal) {
    if (pending.has(id)) return pending.get(id);
    const job = store.get(id);
    store.publish(job);
    if (!tracking(job) || ['reserved', 'sending'].includes(job.state)) return job;
    const work = (async () => {
      let transition;
      try { transition = await observe(ctx, job, signal); }
      catch (error) {
        const code = exceptionResult(error).code;
        if (signal.aborted || code === 'busy') return store.get(id);
        transition = ['uncertain', code];
      }
      const latest = store.get(id);
      if (signal.aborted || !tracking(latest)) return latest;
      if (job.state === transition[0] && job.reason === transition[1] &&
          JSON.stringify(job) === JSON.stringify(latest)) return latest;
      return store.save(job, ...transition);
    })();
    pending.set(id, work);
    try { return await work; } finally { pending.delete(id); }
  }

  function refresh(signal = lifetime.signal) {
    if (!store || lifetime.signal.aborted) return;
    refreshing ??= pool(store.pending(), job => reconcile(job.id, signal))
      .finally(() => { refreshing = undefined; });
    return refreshing;
  }

  async function delegate([request, ...pairs], signal, machine) {
    if (!request || !/^[a-zA-Z0-9_-]{1,80}$/.test(request) || pairs.length < 2 || pairs.length > 16 ||
        pairs.length % 2 || pairs.some(value => !value.trim() || value.includes('\0'))) invalid();
    const fingerprint = digest(JSON.stringify([machine?.id, ...pairs]));
    const replay = store.existing(request, fingerprint);
    if (replay) return ok({ replay: true, jobs: replay.map(receipt) });
    const tasks = [];
    for (let i = 0; i < pairs.length; i += 2) tasks.push([pairs[i], pairs[i + 1]]);
    let batch;
    try {
      batch = await pool(tasks, ([target, task]) => prepare(ctx, request, target, task, signal, machine));
    } catch (error) {
      // A concurrent identical dispatch can make the target busy while
      // this preflight is still reading it.
      const accepted = store.existing(request, fingerprint);
      if (accepted) return ok({ replay: true, jobs: accepted.map(receipt) });
      throw error;
    }
    if (signal.aborted) throw new BridgeError('cancelled');
    const concurrent = store.reserve(batch.map(item => item.job), fingerprint);
    if (concurrent) return ok({ replay: true, jobs: concurrent.map(receipt) });
    try {
      const jobs = await pool(batch, item => dispatch(ctx, store, item, signal));
      return ok({ replay: false, jobs: jobs.map(receipt) });
    } finally { ctx.watches.wake(); }
  }

  async function execute([verb, ...args], signal, machine) {
    if (!store || lifetime.signal.aborted) throw new BridgeError('runtime_unavailable');
    signal = signal ? AbortSignal.any([lifetime.signal, signal]) : lifetime.signal;
    if (verb === 'delegate') return delegate(args, signal, machine);
    if (machine) invalid('Use job IDs directly without --machine. Each job already records its machine.');
    if (verb === 'jobs' && args.length <= 1) {
      const offset = number(args[0]);
      const rows = store.list(offset);
      return ok({ jobs: rows.slice(0, 50).map(receipt), next_offset: rows.length > 50 ? offset + 50 : null });
    }
    const stop = verb === 'job' && args[0] === 'stop';
    if (!args.length || (verb === 'result' ? args.length > 2 : verb !== 'job' || args.length !== (stop ? 2 : 1))) invalid();
    const id = args[stop ? 1 : 0];
    const job = store.get(id);
    if (!job) invalid('Unknown job ID. Use jobs to find a receipt.');
    if (stop) {
      if (['reserved', 'sending'].includes(job.state)) invalid('Dispatch is in progress. Check job again before stopping tracking.');
      store.publish(job);
      return ok(receipt(tracking(job) ? store.save(job, 'stopped') : job));
    }
    const latest = await reconcile(id, signal);
    if (verb === 'job') return ok(receipt(latest));
    const offset = number(args[1]);
    if (latest.state !== 'completed') return ok({ job: receipt(latest), available: false });
    return ok({ job: receipt(latest), available: true, ...await inspectJob(ctx, latest, signal, offset) });
  }

  return {
    execute, start, refresh, active: () => Boolean(store?.active()), get: id => receipt(store?.get(id)),
    stop() { lifetime.abort(); store?.close(); },
  };
}
