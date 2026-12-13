import { getAgent } from './agent-dispatch.mjs';
import { readReply } from './agent-reply.mjs';
import { BridgeError } from './errors.mjs';

export function agentReceipt({ id, request, pane_id, machine_id, runtime, workspace, state, reason,
  created_at, updated_at, baseline_turn, turn, observed_turn }) {
  return { id, request, pane_id, machine_id, runtime, workspace, state, reason,
    created_at, updated_at, baseline_turn, turn, observed_turn };
}

export async function observeAgent(ctx, job, signal) {
  const record = await getAgent(ctx, job, signal);
  job.observed_turn = record.turn;
  const status = record.status.state;
  // The guard and preflight must refer to the same turn. If the ACK was
  // lost, the one-use reply plus the original baseline can still prove it.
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
  const answer = await readReply(ctx, job, signal);
  return answer === null ? ['failed', 'missing_reply'] : ['completed', undefined, answer];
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
