import { createHash, randomBytes } from 'node:crypto';
import { BridgeError, exceptionResult } from './errors.mjs';
import { terminal } from './core-routing.mjs';
import { inspectJob, sessionPath } from './job-reader.mjs';

export const digest = text => createHash('sha256').update(text).digest('hex');

export async function prepare(ctx, request, target, task, signal, machine) {
  const resolved = await ctx.targetPane(target, signal, machine);
  if (resolved.result) throw new BridgeError(resolved.result.code, resolved.result.next);
  if (resolved.runtime !== 'core') throw new BridgeError('invalid_arguments', 'Choose a Core Pi terminal from list.');
  const { pane } = resolved;
  const record = await terminal(ctx, pane, signal);
  const path = sessionPath(record);
  if (record.state !== 'live') throw new BridgeError('target_finished');
  if (!path) {
    throw new BridgeError('reply_unavailable', 'Choose Pi reporting its exact session file. No input was sent.');
  }
  const state = record.status?.state;
  if (state === 'blocked') throw new BridgeError('target_blocked');
  const working = state === 'working';
  if (!working && state !== 'idle' && !(state === 'done' && record.turn > 0)) {
    throw new BridgeError('target_busy');
  }
  if ((working || state === 'done') && (!Number.isSafeInteger(record.pid) || record.pid <= 0 ||
      !Number.isSafeInteger(record.created_ms) || record.created_ms <= 0 ||
      typeof record.cwd !== 'string' || !record.cwd)) {
    throw new BridgeError('target_busy');
  }
  const id = 'job-' + randomBytes(16).toString('hex');
  const prompt = '[Herdr request ' + id + ']\n' + task.trim().replace(/\r\n?/g, '\n');
  const now = new Date().toISOString();
  const job = { id, request, pane_id: pane.pane_id, machine_id: pane.machine_id,
    workspace: record.cwd, pid: record.pid, created_ms: record.created_ms,
    baseline_turn: record.turn, path, digest: digest(prompt),
    state: working ? 'queued' : 'reserved', created_at: now, updated_at: now };
  if (!working) job.cursor = (await inspectJob(ctx, job, signal)).cursor;
  return { job, prompt, expected: working ? undefined : state, statusMs: record.status_ms };
}

export async function dispatch(ctx, store, { job, prompt, expected = 'idle', statusMs }, signal) {
  const queued = job.state === 'queued';
  if (!queued && signal?.aborted) return store.save(job, 'failed', 'not_sent');
  // Another member's preflight or paste may have taken seconds. Recheck
  // the pinned session before crossing the send boundary. Core itself
  // guards idle atomically, but has no --if done or session-file CAS.
  let pane, record;
  try {
    pane = await ctx.coreBackend.pane(job.pane_id.slice(5), signal);
    if (queued) {
      const ready = await terminal(ctx, pane, signal);
      if (signal?.aborted || ready.status?.state === 'working') return;
      if (ready.state !== 'live' || sessionPath(ready) !== job.path ||
          (job.pid !== undefined && ready.pid !== job.pid) ||
          (job.created_ms !== undefined && ready.created_ms !== job.created_ms) ||
          (job.workspace !== undefined && ready.cwd !== job.workspace)) {
        return store.save(job, 'failed', 'target_changed');
      }
      const nextState = ready.status?.state;
      if (nextState === 'blocked') return store.save(job, 'failed', 'target_blocked');
      if (nextState !== 'idle' && !(nextState === 'done' && ready.turn > 0)) {
        return store.save(job, 'failed', 'target_busy');
      }
      expected = nextState;
      job.baseline_turn = ready.turn;
      statusMs = ready.status_ms;
      prompt = job.task;
      delete job.cursor;
      job.cursor = (await inspectJob(ctx, job, signal)).cursor;
    }
    record = await terminal(ctx, pane, signal);
    if (queued && signal?.aborted) return;
    if (record.status?.state === 'working') {
      if (queued) return;
      job.task = prompt;
      return store.save(job, 'queued');
    }
  } catch (error) {
    const code = exceptionResult(error).code;
    if (queued && (signal?.aborted || ['busy', 'runtime_unavailable', 'timeout'].includes(code))) return;
    return store.save(job, 'failed', code);
  }
  if (record.state !== 'live' || record.turn !== job.baseline_turn ||
      sessionPath(record) !== job.path || record.status?.state !== expected ||
      (expected === 'done' && (record.status_ms !== statusMs ||
        (job.pid !== undefined && record.pid !== job.pid) ||
        (job.created_ms !== undefined && record.created_ms !== job.created_ms) ||
        (job.workspace !== undefined && record.cwd !== job.workspace)))) {
    return store.save(job, 'failed', 'target_changed');
  }
  if (signal?.aborted) return store.save(job, 'failed', 'not_sent');
  if (!store.save(job, 'sending')) return;
  let result;
  try {
    if (expected === 'done') {
      result = await ctx.coreBackend.call(['send', pane.address, '--', prompt], signal);
      if (result.code === 'ok') {
        const receipt = JSON.parse(result.stdout);
        if (receipt.status !== expected || receipt.turn !== job.baseline_turn ||
            !(receipt.started === null || typeof receipt.started === 'boolean')) {
          result = { code: 'receipt_mismatch' };
        } else {
          job.turn = receipt.turn;
          job.started = receipt.started;
        }
      }
    } else {
      result = await ctx.controls.execute(['guarded-send', job.pane_id, 'idle', prompt], signal);
      if (result.code === 'ok') {
        const receipt = JSON.parse(result.stdout);
        if (receipt.pane_id !== job.pane_id || !Number.isSafeInteger(receipt.turn)) throw Error();
        job.turn = receipt.turn;
        job.started = receipt.started;
      }
    }
  } catch (error) { result = exceptionResult(error); }
  // Only definitive refusals prove there was no paste. Lost acknowledgments
  // are reconciled against Pi, never by replaying input or waiting on idle.
  if (result.code === 'ok') return store.save(job, 'sent');
  const refused = ['target_busy', 'target_blocked', 'target_finished', 'pane_not_found', 'busy', 'invalid_arguments'];
  return store.save(job, refused.includes(result.code) ? 'failed' : 'uncertain', result.code);
}

const REMOTE_WORKING_INSPECT_MS = 8000;
const remoteObserveState = new Map();

function noteRemoteObserve(job, turn, status) {
  if (job.machine_id === 'local') return;
  if (status !== 'working') {
    remoteObserveState.delete(job.id);
    return;
  }
  remoteObserveState.set(job.id, { at: Date.now(), turn, status });
  if (remoteObserveState.size > 256) {
    const oldest = remoteObserveState.keys().next().value;
    if (oldest !== undefined) remoteObserveState.delete(oldest);
  }
}

export async function observe(ctx, job, signal, { background = false } = {}) {
  let prefetchedRecord;
  if (background && job.machine_id !== 'local' && job.state === 'running' && job.cursor?.user) {
    const previous = remoteObserveState.get(job.id);
    if (previous && previous.status === 'working' && Date.now() - previous.at < REMOTE_WORKING_INSPECT_MS) {
      const pane = await ctx.coreBackend.pane(job.pane_id.slice(5), signal);
      const record = await terminal(ctx, pane, signal);
      prefetchedRecord = record;
      job.observed_turn = record.turn;
      if (record.state === 'live' && record.status?.state === 'working' &&
          sessionPath(record) === job.path && record.turn === previous.turn) {
        return ['running'];
      }
    }
  }
  const { cursor, reason } = await inspectJob(ctx, job, signal);
  job.cursor = cursor;
  if (cursor.message) {
    remoteObserveState.delete(job.id);
    return ['completed'];
  }
  if (reason) {
    remoteObserveState.delete(job.id);
    return ['failed', reason];
  }
  const record = prefetchedRecord ?? await terminal(ctx, await ctx.coreBackend.pane(job.pane_id.slice(5), signal), signal);
  job.observed_turn = record.turn;
  if (record.state === 'finished') {
    remoteObserveState.delete(job.id);
    return ['uncertain', 'terminal_finished'];
  }
  if (sessionPath(record) !== job.path) {
    remoteObserveState.delete(job.id);
    return ['uncertain', 'session_changed'];
  }
  if (record.status.state === 'blocked') {
    remoteObserveState.delete(job.id);
    return ['blocked', 'target_blocked'];
  }
  if (record.status.state === 'error') {
    remoteObserveState.delete(job.id);
    return cursor.retry ? ['failed', 'assistant_error'] : ['uncertain', 'target_error'];
  }
  if (cursor.user) {
    noteRemoteObserve(job, record.turn, record.status.state);
    return record.status.state === 'working' ? ['running'] : ['uncertain', 'no_final_reply'];
  }
  remoteObserveState.delete(job.id);
  if (job.turn === undefined) return ['uncertain', 'unconfirmed_send'];
  if (record.turn > job.turn || (record.status.state !== 'working' && Date.now() - Date.parse(job.created_at) > 60000)) {
    return ['uncertain', 'no_request_record'];
  }
  return ['sent'];
}
