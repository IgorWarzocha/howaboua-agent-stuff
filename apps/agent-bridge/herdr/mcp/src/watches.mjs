import { randomBytes } from 'node:crypto';
import { BridgeError } from './errors.mjs';
import { createDelivery, openWatches } from './watch-store.mjs';
import { targets, transitions } from './watch-targets.mjs';
import { createStream } from './watch-stream.mjs';

export const VERBS = ['watch'];
export const GUIDE = `watch add terminal|workspace|machine|job TARGET
watch list | watch get|pause|resume|remove WATCH_ID
watch history [WATCH_ID|JOB_ID] [--before SEQ]
Track changes from now on. Use a pane, App space, remote machine or job ID. Jobs always record local history. With a gateway, only active job watches forward standalone job events. Gateway jobs have their own notification switch. Pausing never cancels work.`;

const ok = value => ({ code: 'ok', exit_code: 0, stdout: JSON.stringify(value), stderr: '' });
function invalid() { throw new BridgeError('invalid_arguments', GUIDE); }
function summary({ members, ...watch }) { return watch; }

function history(store, args) {
  const id = args[0] && args[0] !== '--before' ? args.shift() : null;
  if (id !== null && !/^(job|watch)-[a-f0-9]{32}$/.test(id)) invalid();
  let before = Number.MAX_SAFE_INTEGER;
  if (args.length) {
    if (args.length !== 2 || args[0] !== '--before' || !/^[1-9]\d*$/.test(args[1]) || !Number.isSafeInteger(Number(args[1]))) invalid();
    before = Number(args[1]);
  }
  const watch = store.all().find(w => w.id === id);
  const activity = store.history(watch?.kind === 'job' ? watch.target : id, before);
  return ok({ activity, ...(activity.length === 50 ? { next_before: activity.at(-1).seq } : {}) });
}

export function createWatches(ctx) {
  const { cfg } = ctx;
  if (!cfg.herdrState) return {
    execute() { throw new BridgeError('runtime_unavailable', 'Configure a private Herdr state directory.'); },
  };
  const store = openWatches(cfg);
  const controller = new AbortController();
  const { signal } = controller;
  const drain = createDelivery(cfg, store, signal);
  const stream = createStream(ctx.core, wake);
  let running = false, scanning = false, dirty = false, timer, scheduled = false;
  const watches = new Map(store.all().map(w => [w.id, w]));

  function save(watch, events) {
    store.save(watch, events);
    watches.set(watch.id, watch);
    if (running && events?.length) void drain();
  }
  function notify(event, job) {
    // The coordinator follows its own delegations. Standalone jobs on a
    // shared bridge need an explicit job watch to reach the same feed.
    const forward = job.owner === 'gateway' ? job.watching !== false :
      !cfg.gateway || [...watches.values()].some(w => w.kind === 'job' && w.target === job.id && !w.paused);
    store.record(event, forward);
    if (running && forward) void drain();
  }
  async function sample(watch, read) {
    let current;
    try { current = await read(watch.kind, watch.target); }
    catch (error) {
      // Busy slots, cancellation and malformed data are not disconnects.
      if (!['runtime_unavailable', 'pane_not_found', 'herdr_unavailable'].includes(error.code)) throw error;
      current = { state: 'disconnected' };
    }
    // A remove, pause or resume during the read invalidates its result.
    if (signal.aborted || watches.get(watch.id) !== watch) return;
    const next = { ...watch, ...current, error: null };
    if (JSON.stringify(next) === JSON.stringify(watch)) return;
    const events = transitions(watch, next);
    save({ ...next, updated_at: new Date().toISOString() }, events);
  }
  function wake() {
    if (!running || scheduled) return;
    if (scanning) { dirty = true; return; }
    clearTimeout(timer);
    scheduled = true;
    timer = setTimeout(scan, 200).unref();
  }
  async function scan() {
    scanning = true;
    scheduled = dirty = false;
    try {
      const active = [...watches.values()].filter(w => !w.paused);
      const jobs = ctx.jobs.active();
      if (jobs || active.some(w => w.kind !== 'job')) stream.start();
      else stream.stop();
      if (jobs) await ctx.jobs.refresh(signal);
      const read = targets(ctx, signal);
      for (const watch of active) {
        if (signal.aborted) return;
        try { await sample(watch, read); }
        catch (error) {
          if (signal.aborted || watches.get(watch.id) !== watch) continue;
          const code = error instanceof BridgeError ? error.code : 'bridge_error';
          if (watch.error !== code) save({ ...watch, error: code });
        }
      }
    } catch {
      if (!signal.aborted) console.error('Herdr observation failed. Retrying on the next scan.');
    } finally {
      scanning = false;
      if (running) {
        if (dirty) wake();
        else timer = setTimeout(scan, cfg.watchPollMs ?? 30000).unref();
      }
    }
  }

  async function execute([, action, ...args], request, machine) {
    if (machine && action !== 'add') invalid();
    if (action === 'history') return history(store, args);
    if (action === 'list' && !args.length) return ok({
      watches: [...watches.values()].map(summary), stream: stream.status(), relay: store.relay, pending: store.pending(),
    });
    if (action === 'add') {
      if (args.length !== 2 || !args[1]) invalid();
      const [kind, target] = args;
      const initial = await targets(ctx, request)(kind, target, machine, true);
      request?.throwIfAborted();
      const existing = [...watches.values()].find(w => w.kind === kind && w.target === initial.target);
      if (existing) return ok(summary(existing));
      if (watches.size >= 64) throw new BridgeError('invalid_arguments', 'Remove a watch before adding another. Limit: 64.');
      const watch = { id: 'watch-' + randomBytes(16).toString('hex'), kind, ...initial,
        paused: false, updated_at: new Date().toISOString(), error: null };
      save(watch);
      wake();
      return ok(summary(watch));
    }
    const watch = watches.get(args[0]);
    if (args.length !== 1 || !watch) invalid();
    if (action === 'get') return ok(summary(watch));
    if (action === 'remove') {
      store.remove(watch.id);
      watches.delete(watch.id);
      wake();
      return ok({ removed: watch.id });
    }
    if (!['pause', 'resume'].includes(action)) invalid();
    const paused = action === 'pause';
    if (watch.paused === paused) return ok(summary(watch));
    const current = paused ? {} : await targets(ctx, request)(watch.kind, watch.target);
    if (watches.get(watch.id) !== watch) throw new BridgeError('busy', 'Watch changed. Read watch list.');
    const next = { ...watch, ...current, paused, updated_at: new Date().toISOString(), error: null };
    save(next);
    wake();
    return ok(summary(next));
  }

  return {
    execute, notify, wake, mutePending: store.mutePending,
    start() {
      if (running || signal.aborted) return;
      running = true;
      void drain();
      wake();
    },
    stop() {
      if (signal.aborted) return;
      running = false;
      clearTimeout(timer);
      controller.abort();
      stream.stop();
      store.close();
    },
  };
}
