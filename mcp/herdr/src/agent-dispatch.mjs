import { randomBytes } from 'node:crypto';
import { prepareReply } from './agent-reply.mjs';
import { guardedSend } from './controls.mjs';
import { terminal } from './core-routing.mjs';
import { BridgeError, exceptionResult } from './errors.mjs';

function readiness(record) {
  const { state } = record.status;
  if (state === 'blocked') throw new BridgeError('target_blocked');
  if (state === 'idle' || (state === 'done' && record.turn > 0)) return state;
  throw new BridgeError('target_busy');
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
  const working = record.status.state === 'working';
  const expected = working ? undefined : readiness(record);
  const now = new Date().toISOString();
  const job = {
    id: 'job-' + randomBytes(16).toString('hex'), request, pane_id: target, machine_id: pane.machine_id,
    workspace: record.cwd, runtime: record.status.app, pid: record.pid, created_ms: record.created_ms,
    baseline_turn: record.turn, state: working ? 'queued' : 'reserved', created_at: now, updated_at: now,
  };
  return { job, task, prompt: working ? undefined : prepareReply(job, task), pane, expected, statusMs: record.status_ms };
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

export async function dispatchAgent(ctx, store, { job, task, prompt, pane, expected, statusMs }, signal) {
  const queued = job.state === 'queued';
  // Core guards idle atomically, but has no --if done. Never fall back
  // from a refused idle guard to an unguarded send.
  try {
    if (queued) {
      // The previous task may have advanced the turn. Only rebase after
      // verifying the original terminal, process, workspace and runtime.
      pane = await ctx.coreBackend.pane(job.pane_id.slice(5), signal);
      const ready = await getAgent(ctx, job, signal, pane);
      if (signal.aborted || ready.status.state === 'working') return;
      expected = readiness(ready);
      job.baseline_turn = ready.turn;
      statusMs = ready.status_ms;
      prompt = prepareReply(job, job.task);
    }
    const record = await getAgent(ctx, job, signal, pane);
    if (queued && signal.aborted) return;
    if (record.status.state === 'working') {
      if (queued) return;
      job.task = task;
      return store.save(job, 'queued');
    }
    if (readiness(record) !== expected || record.turn !== job.baseline_turn ||
        record.status_ms !== statusMs) throw new BridgeError('target_busy');
  } catch (error) {
    const code = exceptionResult(error).code;
    if (queued && (signal.aborted || ['busy', 'runtime_unavailable', 'timeout'].includes(code))) return;
    return store.save(job, 'failed', code);
  }
  if (signal?.aborted) return store.save(job, 'failed', 'not_sent');
  // A stop or another scan may have won while we checked Core. The
  // conditional write drops the private task and claims the send together.
  job.dispatch_at = new Date().toISOString();
  if (!store.save(job, 'sending')) return;
  let result;
  try {
    result = expected === 'done'
      ? await ctx.coreBackend.call(['send', pane.address, '--', prompt], signal)
      : await guardedSend(ctx.coreBackend, pane, 'idle', prompt, signal);
    if (result.code === 'ok') {
      const receipt = JSON.parse(result.stdout);
      if (receipt.status !== expected || receipt.turn !== job.baseline_turn ||
          !(receipt.started === null || typeof receipt.started === 'boolean')) {
        if (Number.isSafeInteger(receipt.turn) && receipt.turn >= 0 && receipt.turn !== job.baseline_turn) {
          job.turn = receipt.turn;
        }
        result = { code: 'receipt_mismatch' };
      } else {
        job.turn = receipt.turn;
        job.started = receipt.started;
      }
    }
  } catch (error) { result = exceptionResult(error); }
  if (result.code === 'ok') return store.save(job, 'sent');
  const refused = ['target_busy', 'target_blocked', 'target_finished', 'pane_not_found', 'busy', 'invalid_arguments'];
  return store.save(job, refused.includes(result.code) ? 'failed' : 'uncertain', result.code);
}
