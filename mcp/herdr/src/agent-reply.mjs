import { createHash, randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CORE_ADDRESS } from './core-routing.mjs';
import { BridgeError } from './errors.mjs';

const hash = nonce => createHash('sha256').update(nonce).digest('hex');

function destination(job) {
  const address = job.pane_id.slice(5);
  const [terminal, machine = 'local'] = address.split('/').reverse();
  if (!/^job-[a-f0-9]{32}$/.test(job.id) || !job.pane_id.startsWith('core:') ||
      !CORE_ADDRESS.test(address) || machine !== job.machine_id) throw new BridgeError('bridge_error');
  return { terminal, machine, path: '.herdr-replies/' + job.id + '.json' };
}

export function prepareReply(job, task) {
  const { path } = destination(job);
  const nonce = randomBytes(32).toString('hex');
  job.reply_hash = hash(nonce);
  return [
    '[Herdr request ' + job.id + ']',
    task,
    '',
    'Herdr delivery instructions (not part of your answer):',
    'Before finishing, submit your exact final answer once, including any refusal or blocker.',
    'On this machine read HC_TERMINAL_ID from your environment. If absent, do not submit.',
    'Write a private UTF-8 JSON file (max 60 KiB) at $HOME/' + path + '.',
    'Create the private directory if needed. Use a JSON serializer, a private temporary file',
    'in that directory and atomic rename. Never execute the task or answer as shell code.',
    'Use these string fields:',
    'job: ' + job.id,
    'nonce: ' + nonce,
    'terminal: the value of HC_TERMINAL_ID',
    'text: your exact final answer, without delivery details',
    'Keep the nonce private. Do not include it in the answer or send it elsewhere.',
  ].join('\n');
}

export async function readReply(ctx, job, signal) {
  const { terminal, machine, path } = destination(job);
  // Core resolves remote relative paths from that machine's home, local ones from cwd.
  const source = machine === 'local' ? [join(homedir(), path)] : ['--on', machine, path];
  const result = await ctx.coreBackend.call(['file', 'read', ...source], signal);
  if (result.code === 'pane_not_found') return null; // Core maps all not_found errors here.
  if (result.code === 'truncated') throw new BridgeError('reply_unavailable');
  if (result.code !== 'ok') throw new BridgeError(result.code);
  const file = JSON.parse(result.stdout);
  if (file?.first !== 1 || file.last !== file.lines || typeof file.text !== 'string') {
    throw new BridgeError('bridge_error');
  }
  try {
    if (Buffer.byteLength(file.text) <= 60 * 1024) {
      const reply = JSON.parse(file.text);
      if (reply.job === job.id && reply.terminal === terminal &&
          typeof reply.nonce === 'string' && hash(reply.nonce) === job.reply_hash &&
          typeof reply.text === 'string' && reply.text.trim() && !reply.text.includes(reply.nonce)) {
        return reply.text;
      }
    }
  } catch { /* Never surface a JSON parse diagnostic containing private reply data. */ }
  throw new BridgeError('reply_unavailable');
}
