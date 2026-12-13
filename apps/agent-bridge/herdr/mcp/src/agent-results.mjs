import { getAgent } from './agent-dispatch.mjs';
import { BridgeError } from './errors.mjs';
import { inspectJob, readAnswer } from './job-reader.mjs';

export function agentReceipt({ id, request, pane_id, machine_id, runtime, workspace, state, reason,
  created_at, updated_at, baseline_turn, turn, observed_turn, result_mode }) {
  return { id, request, pane_id, machine_id, runtime, workspace, state, reason,
    created_at, updated_at, baseline_turn, turn, observed_turn, result_mode };
}

export async function observeAgent(ctx, job, signal) {
  // Older in-flight requests have no native session watermark.
  job.result_mode ??= 'status';
  const record = await getAgent(ctx, job, signal);
  job.observed_turn = record.turn;
  const status = record.status.state;
  // Never attribute a later turn to the original dispatch.
  if ((job.turn !== undefined && job.turn !== job.baseline_turn) ||
      record.turn < job.baseline_turn || record.turn > job.baseline_turn + 1) {
    return ['failed', 'turn_changed'];
  }
  if (status === 'error') return ['failed', 'target_error'];
  if (status === 'blocked') return ['blocked', 'target_blocked'];
  if (status === 'working') return ['running'];
  if (status !== 'idle' && status !== 'done') return ['uncertain', 'unknown_status'];
  if (record.turn === job.baseline_turn) {
    if (job.turn === undefined) return ['uncertain', 'unconfirmed_send'];
    return Date.now() - Date.parse(job.dispatch_at ?? job.created_at) > 60000 ? ['uncertain', 'no_turn'] : ['sent'];
  }
  if (job.result_mode === 'status') {
    // Without a session there is no independent proof of an unacknowledged send.
    return job.turn === undefined ? ['uncertain', 'unconfirmed_send'] : ['completed'];
  }
  const { cursor, reason, more } = await inspectJob(ctx, job, signal);
  job.cursor = cursor;
  if (reason) return ['failed', reason];
  if (more) return ['running'];
  if (!cursor.message) return ['failed', 'missing_reply'];
  return ['completed', undefined, await readAnswer(ctx, job, signal)];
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
