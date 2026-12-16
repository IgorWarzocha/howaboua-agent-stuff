import { getAgent } from './agent-dispatch.mjs';
import { BridgeError } from './errors.mjs';
import { inspectJob, readAnswer } from './job-reader.mjs';
import { tracking } from './job-store.mjs';

const captureFailures = new Set(['interleaved', 'incomplete_record', 'missing_reply', 'empty_reply', 'reply_unavailable']);
const REMOTE_WORKING_INSPECT_MS = 8000;
const remoteInspectState = new Map();

function shouldThrottleRemoteWorkingInspect(job, turn, status, background) {
  if (!background || status !== 'working' || job.machine_id === 'local') return false;
  const previous = remoteInspectState.get(job.id);
  if (!previous) return false;
  if (previous.turn !== turn || previous.status !== status) return false;
  return Date.now() - previous.at < REMOTE_WORKING_INSPECT_MS;
}

function noteRemoteInspect(job, turn, status) {
  if (job.machine_id === 'local') return;
  if (status !== 'working') {
    remoteInspectState.delete(job.id);
    return;
  }
  remoteInspectState.set(job.id, { at: Date.now(), turn, status });
  if (remoteInspectState.size > 256) {
    const oldest = remoteInspectState.keys().next().value;
    if (oldest !== undefined) remoteInspectState.delete(oldest);
  }
}

export function agentReceipt({ id, request, pane_id, machine_id, runtime, workspace, state, reason,
  created_at, updated_at, baseline_turn, turn, observed_turn, result_mode, capture_reason, cursor, watching }) {
  return { id, request, pane_id, machine_id, runtime, workspace, state, reason,
    watching: watching !== false && tracking({ state }),
    ...(state === 'completed' && !capture_reason && cursor?.message ? { answer_message_id: cursor.message } : {}),
    ...(state === 'failed' && captureFailures.has(reason) ? { failure_stage: 'capture' } : {}),
    ...(capture_reason ? { capture_reason } : {}),
    ...(cursor?.userMessage ? { user_message: cursor.userMessage } : {}),
    created_at, updated_at, baseline_turn, turn, observed_turn, result_mode };
}

export async function observeAgent(ctx, job, signal, { background = false } = {}) {
  // Older in-flight requests have no native session watermark.
  job.result_mode ??= 'status';
  const record = await getAgent(ctx, job, signal);
  job.observed_turn = record.turn;
  const status = record.status.state;
  // A late observation can cover several exchanges. Only a confirmed send
  // with a pinned session can recover its own answer across that gap.
  const advanced = record.turn > job.baseline_turn + 1;
  if ((job.turn !== undefined && job.turn !== job.baseline_turn) ||
      record.turn < job.baseline_turn ||
      (advanced && (job.turn === undefined || job.result_mode !== 'session' || !job.cursor || !job.digest))) {
    remoteInspectState.delete(job.id);
    return ['failed', 'turn_changed'];
  }
  if (!advanced) {
    if (['working', 'blocked', 'error'].includes(status)) {
      // Even an error may be the first observation after a shared prompt.
      // A best-effort live read must not replace Core's outcome.
      if (job.turn !== undefined && job.result_mode === 'session' &&
          !shouldThrottleRemoteWorkingInspect(job, record.turn, status, background)) {
        try {
          job.cursor = (await inspectJob(ctx, job, signal)).cursor;
          noteRemoteInspect(job, record.turn, status);
        } catch (error) {
          if (!(error instanceof BridgeError) || signal.aborted) throw error;
        }
      }
      if (status === 'error') {
        remoteInspectState.delete(job.id);
        return ['failed', 'target_error'];
      }
      if (status === 'blocked') {
        remoteInspectState.delete(job.id);
        return ['blocked', 'target_blocked'];
      }
      return job.turn === undefined ? ['uncertain', 'unconfirmed_send'] : ['running'];
    }
    if (status !== 'idle' && status !== 'done') return ['uncertain', 'unknown_status'];
  }
  remoteInspectState.delete(job.id);
  if (record.turn === job.baseline_turn) {
    if (job.turn === undefined) return ['uncertain', 'unconfirmed_send'];
    return Date.now() - Date.parse(job.dispatch_at ?? job.created_at) > 60000 ? ['uncertain', 'no_turn'] : ['sent'];
  }
  if (job.result_mode === 'status') {
    // Without a session there is no independent proof of an unacknowledged send.
    return job.turn === undefined ? ['uncertain', 'unconfirmed_send'] : ['completed'];
  }
  return captureAnswer(ctx, job, signal, advanced);
}

async function captureAnswer(ctx, job, signal, advanced) {
  function unavailable(reason) {
    if (advanced && !job.cursor.userMessage) return ['failed', 'turn_changed'];
    if (job.turn === undefined) return ['uncertain', 'unconfirmed_send'];
    job.capture_reason = reason;
    return ['completed'];
  }
  try {
    const { cursor, reason, more } = await inspectJob(ctx, job, signal);
    job.cursor = cursor;
    if (reason === 'aborted' || reason === 'assistant_error') return ['failed', reason];
    if (reason) return unavailable(reason);
    if (more) return job.turn === undefined ? ['uncertain', 'unconfirmed_send'] : ['running'];
    if (!cursor.message) return cursor.retry ? ['failed', 'assistant_error'] : unavailable('missing_reply');
    const answer = await readAnswer(ctx, job, signal);
    return answer.trim() ? ['completed', undefined, answer] : unavailable('empty_reply');
  } catch (error) {
    if (!(error instanceof BridgeError) || signal.aborted || error.code === 'busy') throw error;
    return unavailable(error.code);
  }
}

export function agentPage(store, id, offset) {
  const answer = store.answer(id);
  if (typeof answer !== 'string') throw new BridgeError('reply_unavailable');
  const chars = Array.from(answer);
  if (offset > chars.length) throw new BridgeError('invalid_arguments');
  const end = Math.min(chars.length, offset + 14000);
  return { text: chars.slice(offset, end).join(''), offset,
    next_offset: end < chars.length ? end : null, total_characters: chars.length };
}
