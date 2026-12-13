import { createHash, randomBytes } from 'node:crypto';
import { BridgeError, exceptionResult } from './errors.mjs';
import { corePane } from './core-routing.mjs';
import { inspectJob } from './job-reader.mjs';

export const digest = text => createHash('sha256').update(text).digest('hex');

async function terminal(ctx, pane, signal) {
  const response = await ctx.coreBackend.call(['get', pane.address], signal);
  if (response.code !== 'ok') throw new BridgeError(response.code, response.next);
  const record = JSON.parse(response.stdout);
  const machines = [{ name: pane.machine_name, id: pane.machine_id }];
  if (corePane(record.address, machines).pane_id !== pane.pane_id ||
      !Number.isSafeInteger(record.turn) || record.turn < 0) throw new BridgeError('bridge_error');
  return record;
}

export async function prepare(ctx, request, target, task, signal, machine) {
  const resolved = await ctx.targetPane(target, signal, machine);
  if (resolved.result) throw new BridgeError(resolved.result.code, resolved.result.next);
  if (resolved.runtime !== 'core') throw new BridgeError('invalid_arguments', 'Choose a Core Pi terminal from list.');
  const { pane } = resolved;
  const record = await terminal(ctx, pane, signal);
  const path = record.labels?.['pi.session_file'];
  if (record.state !== 'live') throw new BridgeError('target_finished');
  if (record.status?.app !== 'pi' || typeof path !== 'string' || !path) {
    throw new BridgeError('reply_unavailable', 'Choose Pi reporting its exact session file. No input was sent.');
  }
  if (record.status.state !== 'idle') throw new BridgeError(record.status.state === 'blocked' ? 'target_blocked' : 'target_busy');
  const id = 'job-' + randomBytes(16).toString('hex');
  const prompt = '[Herdr request ' + id + ']\n' + task.trim().replace(/\r\n?/g, '\n');
  const now = new Date().toISOString();
  const job = { id, request, pane_id: pane.pane_id, machine_id: pane.machine_id,
    baseline_turn: record.turn, path, digest: digest(prompt), state: 'reserved', created_at: now, updated_at: now };
  job.cursor = (await inspectJob(ctx, job, signal)).cursor;
  return { job, prompt };
}

export async function dispatch(ctx, store, { job, prompt }, signal) {
  if (signal?.aborted) return store.save(job, 'failed', 'not_sent');
  // Another member's preflight or paste may have taken seconds. Recheck
  // the pinned session before crossing the send boundary. Core itself
  // checks idle atomically, but has no session-file compare-and-set.
  let record;
  try {
    const pane = await ctx.coreBackend.pane(job.pane_id.slice(5), signal);
    record = await terminal(ctx, pane, signal);
  } catch (error) { return store.save(job, 'failed', exceptionResult(error).code); }
  if (record.state !== 'live' || record.turn !== job.baseline_turn ||
      record.status?.app !== 'pi' || record.labels?.['pi.session_file'] !== job.path) {
    return store.save(job, 'failed', 'target_changed');
  }
  if (signal?.aborted) return store.save(job, 'failed', 'not_sent');
  store.save(job, 'sending');
  let result;
  try {
    result = await ctx.controls.execute(['guarded-send', job.pane_id, 'idle', prompt], signal);
    if (result.code === 'ok') {
      const receipt = JSON.parse(result.stdout);
      if (receipt.pane_id !== job.pane_id || !Number.isSafeInteger(receipt.turn)) throw Error();
      job.turn = receipt.turn;
      job.started = receipt.started;
    }
  } catch (error) { result = exceptionResult(error); }
  // Only definitive refusals prove there was no paste. Lost acknowledgments
  // are reconciled against Pi, never by replaying input or waiting on idle.
  if (result.code === 'ok') return store.save(job, 'sent');
  const refused = ['target_busy', 'target_blocked', 'target_finished', 'pane_not_found', 'busy', 'invalid_arguments'];
  return store.save(job, refused.includes(result.code) ? 'failed' : 'uncertain', result.code);
}

export async function observe(ctx, job, signal) {
  const { cursor, reason } = await inspectJob(ctx, job, signal);
  job.cursor = cursor;
  if (cursor.message) return ['completed'];
  if (reason) return ['failed', reason];
  const pane = await ctx.coreBackend.pane(job.pane_id.slice(5), signal);
  const record = await terminal(ctx, pane, signal);
  job.observed_turn = record.turn;
  if (record.state === 'finished') return ['uncertain', 'terminal_finished'];
  if (record.labels?.['pi.session_file'] !== job.path || record.status?.app !== 'pi') return ['uncertain', 'session_changed'];
  if (record.status.state === 'blocked') return ['blocked', 'target_blocked'];
  if (record.status.state === 'error') return cursor.retry ? ['failed', 'assistant_error'] : ['uncertain', 'target_error'];
  if (cursor.user) {
    return record.status.state === 'working' ? ['running'] : ['uncertain', 'no_final_reply'];
  }
  if (job.turn === undefined) return ['uncertain', 'unconfirmed_send'];
  if (record.turn > job.turn || (record.status.state !== 'working' && Date.now() - Date.parse(job.created_at) > 60000)) {
    return ['uncertain', 'no_request_record'];
  }
  return ['sent'];
}
