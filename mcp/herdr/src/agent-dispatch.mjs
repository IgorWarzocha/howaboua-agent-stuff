import { randomBytes } from 'node:crypto';
import { prepareReply } from './agent-reply.mjs';
import { guardedSend } from './controls.mjs';
import { terminal } from './core-routing.mjs';
import { BridgeError, exceptionResult } from './errors.mjs';

function requireIdle(record) {
  if (record.status.state === 'blocked') throw new BridgeError('target_blocked');
  if (record.status.state !== 'idle') throw new BridgeError('target_busy');
}

export async function prepareAgent(ctx, request, target, task, signal, machine, workspace) {
  const { pane, result } = await ctx.targetPane(target, signal, machine);
  if (result) throw new BridgeError(result.code, result.next);
  if (pane.pane_id !== target) throw new BridgeError('invalid_arguments');
  const record = await terminal(ctx, pane, signal);
  if (record.state !== 'live') throw new BridgeError('target_finished');
  if (typeof record.cwd !== 'string' || !record.cwd || (workspace !== undefined && workspace !== record.cwd)) {
    throw new BridgeError('invalid_arguments', 'Workspace and terminal disagree. No input was sent.');
  }
  if (typeof record.status?.app !== 'string' || !record.status.app.trim() ||
      !Number.isSafeInteger(record.pid) || record.pid <= 0 ||
      !Number.isSafeInteger(record.created_ms) || record.created_ms <= 0) {
    throw new BridgeError('target_busy', 'Core could not verify the running agent. No input was sent.');
  }
  requireIdle(record);
  const now = new Date().toISOString();
  const job = {
    id: 'job-' + randomBytes(16).toString('hex'), request, pane_id: target, machine_id: pane.machine_id,
    workspace: record.cwd, runtime: record.status.app, pid: record.pid, created_ms: record.created_ms,
    baseline_turn: record.turn, state: 'reserved', created_at: now, updated_at: now,
  };
  return { job, prompt: prepareReply(job, task), pane };
}

export async function getAgent(ctx, job, signal, pane) {
  pane ??= await ctx.coreBackend.pane(job.pane_id.slice(5), signal);
  const record = await terminal(ctx, pane, signal);
  if (record.state !== 'live') throw new BridgeError('target_finished');
  if (pane.pane_id !== job.pane_id || pane.machine_id !== job.machine_id ||
      record.cwd !== job.workspace || record.created_ms !== job.created_ms ||
      record.pid !== job.pid || record.status?.app !== job.runtime) {
    throw new BridgeError('pane_not_found');
  }
  return record;
}

export async function dispatchAgent(ctx, store, { job, prompt, pane }, signal) {
  // Recheck the reserved process immediately before sending. Core compares
  // literal status at paste time, not PID, workspace or turn.
  try {
    const record = await getAgent(ctx, job, signal, pane);
    requireIdle(record);
    if (record.turn !== job.baseline_turn) throw new BridgeError('target_busy');
  } catch (error) { return store.save(job, 'failed', exceptionResult(error).code); }
  if (signal?.aborted) return store.save(job, 'failed', 'not_sent');
  store.save(job, 'sending');
  let result;
  try {
    result = await guardedSend(ctx.coreBackend, pane, 'idle', prompt, signal);
    if (result.code === 'ok') {
      const receipt = JSON.parse(result.stdout);
      job.turn = receipt.turn;
      job.started = receipt.started;
    }
  } catch (error) { result = exceptionResult(error); }
  if (result.code === 'ok') return store.save(job, 'sent');
  const refused = ['target_busy', 'target_blocked', 'target_finished', 'pane_not_found', 'busy', 'invalid_arguments'];
  return store.save(job, refused.includes(result.code) ? 'failed' : 'uncertain', result.code);
}
