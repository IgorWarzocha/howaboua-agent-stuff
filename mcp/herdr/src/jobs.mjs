import { dispatchAgent, getAgent, prepareAgent } from './agent-dispatch.mjs';
import { agentPage, agentReceipt, observeAgent } from './agent-results.mjs';
import { CORE_ADDRESS } from './core-routing.mjs';
import { BridgeError, exceptionResult } from './errors.mjs';
import { digest, dispatch, observe, prepare } from './job-dispatch.mjs';
import { readConversation } from './job-conversation.mjs';
import { inspectJob } from './job-reader.mjs';
import { openJobs, tracking } from './job-store.mjs';
import { terminalEventMatches } from './watches.mjs';

export const VERBS = ['delegate', 'jobs', 'job', 'result'];
export const GUIDE = `delegate REQUEST_KEY TARGET TASK [TARGET TASK ...]
1 to 8 distinct Core Pi panes with session paths. Busy → FIFO queue. Unique key per batch. Identical retry → receipts only.
jobs [OFFSET] | job ID | result ID [CHAR_OFFSET] | job stop ID
job: reconcile. result: exact saved Pi reply. Uncertain delivery → no resend. Stop tracking ≠ interrupt. Remote jobs need Node.js on target.`;

const ok = data => ({ code: 'ok', exit_code: 0, stdout: JSON.stringify(data), stderr: '' });
function invalid(hint = GUIDE) { throw new BridgeError('invalid_arguments', hint); }
function number(value = '0') {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) invalid();
  return Number(value);
}

function receipt(job) {
  if (!job) return;
  if (job.owner === 'gateway') return agentReceipt(job);
  const { path, digest, event, cursor, task, pid, created_ms, ...fields } = job;
  return { ...fields, session_id: cursor?.session, user_message_id: cursor?.user, message_id: cursor?.message };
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

  async function reconcile(id, signal, options) {
    if (pending.has(id)) return pending.get(id);
    const job = store.get(id);
    store.publish(job);
    if (!tracking(job) || ['queued', 'reserved', 'sending'].includes(job.state)) return job;
    const work = (async () => {
      let transition;
      const inspect = job.owner === 'gateway' ? observeAgent : observe;
      try { transition = await inspect(ctx, job, signal, options); }
      catch (error) {
        const code = exceptionResult(error).code;
        if (signal.aborted || code === 'busy') return store.get(id);
        const definitive = job.owner === 'gateway' &&
          ['target_finished', 'pane_not_found', 'reply_unavailable'].includes(code);
        transition = [definitive ? 'failed' : 'uncertain', code];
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

  function refresh(signal, scope) {
    if (!store || lifetime.signal.aborted) return;
    signal = jobSignal(signal);
    if (refreshing) return refreshing;
    const terminals = scope?.terminals;
    const pendingJobs = terminals
      ? store.pending().filter(job => job.event || terminalEventMatches(job.pane_id, terminals))
      : store.pending();
    refreshing = pool(pendingJobs, job => reconcile(job.id, signal, { background: true }))
      .then(() => {
        if (signal.aborted) return;
        const queuedHeads = terminals
          ? store.heads().filter(job => terminalEventMatches(job.pane_id, terminals))
          : store.heads();
        return pool(queuedHeads, job =>
          (job.owner === 'gateway' ? dispatchAgent : dispatch)(ctx, store, { job }, signal));
      })
      .finally(() => { refreshing = undefined; });
    return refreshing;
  }

  async function delegate([request, ...pairs], signal, machine, gateway) {
    if (!request || !/^[a-zA-Z0-9_-]{1,80}$/.test(request) || pairs.length < 2 || pairs.length > 16 ||
        pairs.length % 2 || pairs.some(value => !value.trim() || value.includes('\0'))) invalid();
    // Keep existing CLI fingerprints. A gateway retry must match the original
    // selectors even if the machine has since gone offline or changed names.
    const fingerprint = digest(JSON.stringify(gateway
      ? { gateway, pairs } : [machine?.id, ...pairs]));
    const replay = store.existing(request, fingerprint);
    if (replay) return { replay: true, jobs: replay.map(receipt) };
    const tasks = [];
    for (let i = 0; i < pairs.length; i += 2) tasks.push([pairs[i], pairs[i + 1]]);
    let batch;
    try {
      if (gateway?.machine !== undefined) machine = await ctx.coreBackend.machine(gateway.machine, signal);
      const preflight = gateway ? prepareAgent : prepare;
      batch = await pool(tasks, ([target, task]) =>
        preflight(ctx, request, target, task, signal, machine, gateway?.workspace));
    } catch (error) {
      // A concurrent identical dispatch can make the target busy while
      // this preflight is still reading it.
      const accepted = store.existing(request, fingerprint);
      if (accepted) return { replay: true, jobs: accepted.map(receipt) };
      throw error;
    }
    if (signal.aborted) throw new BridgeError('cancelled');
    // Persist ownership with the request before any input. A completion wake
    // can beat the delegate response, or that response may never arrive.
    if (gateway) batch[0].job.owner = 'gateway';
    const concurrent = store.reserve(batch.map(item => item.job), fingerprint, batch.map(item => item.prompt));
    if (concurrent) return { replay: true, jobs: concurrent.map(receipt) };
    try {
      const send = gateway ? dispatchAgent : dispatch;
      const jobs = await pool(batch, item =>
        item.job.state === 'queued' ? item.job : send(ctx, store, item, signal));
      return { replay: false, jobs: jobs.map(receipt) };
    } finally { ctx.watches.wake(); }
  }

  function jobSignal(signal) {
    if (!store || lifetime.signal.aborted) throw new BridgeError('runtime_unavailable');
    return signal ? AbortSignal.any([lifetime.signal, signal]) : lifetime.signal;
  }

  async function delegateOwned({ request, target, task, machine, workspace }, signal) {
    if (!target.startsWith('core:') || !CORE_ADDRESS.test(target.slice(5))) invalid();
    const { replay, jobs } = await delegate([request, target, task], jobSignal(signal), undefined, { machine, workspace });
    return { replay, job: jobs[0] };
  }

  async function result(job, signal, offset) {
    if (job.state !== 'completed' || job.result_mode === 'status' || job.capture_reason) {
      return { job: receipt(job), available: false };
    }
    const page = job.owner === 'gateway' ? agentPage(store, job.id, offset) : await inspectJob(ctx, job, signal, offset);
    return { job: receipt(job), available: true, ...page };
  }

  function ownedJob({ id, request }) {
    let job;
    if (id !== undefined) {
      job = store.get(id);
      if (job?.owner !== 'gateway' || (request !== undefined && request !== job.request)) {
        invalid('No matching gateway receipt.');
      }
      return job;
    }
    if (request !== undefined) {
      const rows = store.byRequest(request).filter(row => row.owner === 'gateway');
      if (rows.length !== 1) invalid('No matching gateway receipt.');
      return rows[0];
    }
    invalid('Supply id or request.');
  }

  async function resultOwned({ id, request, offset }, signal) {
    signal = jobSignal(signal);
    // Check before reconciliation: an activity ID alone must never grant
    // access to a standalone job, even indirectly through a session read.
    const job = ownedJob({ id, request });
    return result(await reconcile(job.id, signal), signal, number(offset));
  }

  async function conversationOwned({ id, request, offset }, signal) {
    signal = jobSignal(signal);
    const job = await reconcile(ownedJob({ id, request }).id, signal);
    const page = { job: receipt(job), available: false };
    if (job.result_mode !== 'session' || job.turn !== job.baseline_turn ||
        !job.cursor?.user || !Number.isSafeInteger(job.cursor.conversationStart)) return page;
    const start = number(offset);
    const conversation = await readConversation(ctx, job, signal, start);
    const notice = !start && job.cursor.userMessage
      ? 'User active. One message: possible suggestion. Ongoing exchange: user may be leading.' +
        (page.job.watching ? ' Monitoring unnecessary? herdr_watch enabled:false. Work continues.' : '')
      : undefined;
    return { job: page.job, available: true, notice, ...conversation };
  }

  function watchOwned({ id, request, enabled }) {
    if (!store || lifetime.signal.aborted) throw new BridgeError('runtime_unavailable');
    const job = ownedJob({ id, request });
    if (typeof enabled !== 'boolean') invalid();
    store.setWatching(job, enabled);
    return { job: receipt(job) };
  }

  function listOwned({ state, target, request, offset = 0 } = {}) {
    if (!store || lifetime.signal.aborted) throw new BridgeError('runtime_unavailable');
    const start = number(offset);
    const rows = store.listOwned({ owner: 'gateway', state, target, request, offset: start });
    const page = rows.slice(0, 50).map(receipt);
    return { jobs: page, next_offset: rows.length > 50 ? start + 50 : null };
  }

  async function cancelOwned({ id, request, interrupt = false }, signal) {
    signal = jobSignal(signal);
    let job = ownedJob({ id, request });
    if (['reserved', 'sending'].includes(job.state)) {
      throw new BridgeError('busy', 'Dispatch is in progress. Check jobs again before cancelling.');
    }
    if (interrupt && job.state !== 'queued') job = await reconcile(job.id, signal);
    if (!tracking(job)) {
      return { job: receipt(job), cancelled: false, interrupted: false };
    }
    const wasQueued = job.state === 'queued';
    let interrupted = false;
    let interrupt_outcome;
    if (interrupt && !wasQueued && job.turn === job.baseline_turn) {
      try {
        // Core counts finished turns. A working pane one turn ahead is
        // already doing someone else's work, even if tracking is still active.
        const current = await getAgent(ctx, job, signal);
        if (current.turn === job.turn && ['working', 'blocked'].includes(current.status.state)) {
          const stopped = await ctx.controls.execute(['interrupt', job.pane_id], signal);
          if (stopped.code === 'ok') {
            interrupted = true;
            interrupt_outcome = JSON.parse(stopped.stdout).outcome;
          }
        }
      } catch {
        // Stopping job tracking still succeeds even if the pane already exited or disconnected.
      }
      job = store.get(job.id);
      if (!tracking(job)) return { job: receipt(job), cancelled: false, interrupted, interrupt_outcome };
    }
    store.publish(job);
    const updated = store.save(job, 'stopped', 'cancelled_by_owner') ?? store.get(job.id);
    if (wasQueued) ctx.watches.wake();
    return {
      job: receipt(updated),
      cancelled: true,
      interrupted,
      ...(interrupt_outcome !== undefined ? { interrupt_outcome } : {}),
    };
  }

  function queueDepths() {
    if (!store || lifetime.signal.aborted) return new Map();
    return store.queueDepths();
  }

  async function execute([verb, ...args], signal, machine) {
    signal = jobSignal(signal);
    if (verb === 'delegate') return ok(await delegate(args, signal, machine));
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
    return ok(await result(latest, signal, number(args[1])));
  }

  return {
    execute, delegateOwned, resultOwned, conversationOwned, watchOwned, listOwned, cancelOwned, queueDepths, start, refresh,
    active: () => Boolean(store?.active()), get: id => receipt(store?.get(id)),
    stop() { lifetime.abort(); store?.close(); },
  };
}
