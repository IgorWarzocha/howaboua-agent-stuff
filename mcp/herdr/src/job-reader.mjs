import { BridgeError } from './errors.mjs';

// This function also runs unchanged under Node on the target machine. Keep
// imports inside it; argv carries a cursor and digests, never the task text.
async function inspect({ path, cursor, digest, offset }) {
  const { open } = await import('node:fs/promises');
  const { createHash } = await import('node:crypto');
  const { isAbsolute, extname } = await import('node:path');
  const hash = value => createHash('sha256').update(value).digest('hex');
  if (!isAbsolute(path) || extname(path) !== '.jsonl') throw Error();
  let file;
  try {
    try { file = await open(path, 'r'); }
    catch (error) {
      // New Pi sessions may not exist until the first assistant response.
      if (error.code !== 'ENOENT' || cursor?.session) throw error;
      return { cursor: { pos: 0 } };
    }
    const stat = await file.stat();
    if (!stat.isFile()) throw Error();
    const { size } = stat;
    async function bytes(start, length) {
      const buffer = Buffer.alloc(length);
      if ((await file.read(buffer, 0, length, start)).bytesRead !== length) throw Error();
      return buffer;
    }
    const head = await bytes(0, Math.min(size, 65536));
    const newline = head.indexOf(10);
    if (newline < 0) throw Error();
    const header = JSON.parse(head.subarray(0, newline));
    if (header.type !== 'session' || header.version !== 3 || typeof header.id !== 'string' || !header.id ||
        (cursor?.session && cursor.session !== header.id)) throw Error();
    if (!cursor) {
      if ((await bytes(size - 1, 1))[0] !== 10) throw Error();
      return { cursor: { session: header.id, pos: size } };
    }
    const current = { ...cursor, session: header.id, pos: cursor.pos || newline + 1 };
    if (current.pos > size) throw Error();
    const maxLine = 4 * 1024 * 1024;
    // A completed receipt points directly at its immutable JSONL record.
    if (offset !== undefined) {
      if (!(current.length > 0 && current.length <= maxLine)) throw Error();
      const raw = await bytes(current.pos, current.length);
      if (hash(raw) !== current.hash) throw Error();
      const message = JSON.parse(raw).message;
      const text = message.content.filter(x => x.type === 'text' && typeof x.text === 'string').map(x => x.text).join('\n');
      const chars = Array.from(text);
      if (offset > chars.length) return { invalid: true };
      const end = Math.min(chars.length, offset + 14000);
      return { text: chars.slice(offset, end).join(''), offset,
        next_offset: end < chars.length ? end : null, total_characters: chars.length };
    }
    // Only scan complete new records. Carry the parent and byte position
    // forward so large tool-heavy turns need no full transcript or rescan.
    const chunk = await bytes(current.pos, Math.min(size - current.pos, 16 * 1024 * 1024));
    let start = 0;
    for (;;) {
      const end = chunk.indexOf(10, start);
      if (end === -1) {
        if (chunk.length - start > maxLine) throw Error();
        return { cursor: current };
      }
      if (end - start > maxLine) throw Error();
      const raw = chunk.subarray(start, end);
      const entry = JSON.parse(raw);
      if (typeof entry.id !== 'string' || !entry.id) throw Error();
      const message = entry.type === 'message' ? entry.message : undefined;
      if (!current.user) {
        if (message?.role === 'user') {
          const content = message.content;
          const text = typeof content === 'string' ? content :
            content.filter(x => x.type === 'text').map(x => x.text).join('\n');
          if (hash(text) === digest) current.user = entry.id;
        }
      } else {
        // Never cross branch changes or another prompt, even if a later
        // assistant message looks like a plausible answer.
        if (entry.parentId !== current.tail || entry.type === 'custom_message' || message?.role === 'user') {
          return { cursor: current, reason: 'interleaved' };
        }
        if (message?.role === 'assistant') {
          if (message.stopReason === 'stop') {
            if (!message.content.some(x => x.type === 'text' && typeof x.text === 'string' && x.text.trim())) {
              return { cursor: current, reason: 'empty_reply' };
            }
            return { cursor: { ...current, message: entry.id, length: raw.length, hash: hash(raw) } };
          }
          // Pi persists failed attempts and recoverable length stops before
          // retrying. Context edits and compaction may precede the answer.
          if (['error', 'length'].includes(message.stopReason)) current.retry = true;
          else if (message.stopReason === 'toolUse') delete current.retry;
          else {
            return { cursor: current, reason: message.stopReason === 'aborted' ? 'aborted' : 'assistant_error' };
          }
        }
      }
      if (current.user) current.tail = entry.id;
      current.pos += end + 1 - start;
      start = end + 1;
    }
  } finally { await file?.close(); }
}

const program = 'const read = ' + inspect.toString() +
  '; console.log(JSON.stringify(await read(JSON.parse(process.argv[1]))));';

export async function inspectJob(ctx, job, signal, offset) {
  const input = { path: job.path, cursor: job.cursor, digest: job.digest, offset };
  try {
    signal?.throwIfAborted();
    let data;
    if (job.machine_id === 'local') data = await inspect(input);
    else {
      const result = await ctx.coreBackend.call(['exec', '--on', job.machine_id, '--timeout', '20', '--',
        'node', '--input-type=module', '-e', program, JSON.stringify(input)], signal);
      if (result.code !== 'ok') throw new BridgeError(result.code);
      const run = JSON.parse(result.stdout);
      if (run.timed_out || run.truncated || run.code !== 0) throw Error();
      data = JSON.parse(Buffer.from(run.stdout, 'base64').toString('utf8'));
    }
    if (data.invalid) throw new BridgeError('invalid_arguments', 'The offset exceeds the length of this job result.');
    if (offset === undefined ? !Number.isSafeInteger(data.cursor?.pos) || data.cursor.pos < 0 :
      typeof data.text !== 'string' || data.offset !== offset) throw Error();
    if (offset === undefined) return { cursor: data.cursor, reason: data.reason };
    return { text: data.text, offset, next_offset: data.next_offset, total_characters: data.total_characters };
  } catch (error) {
    if (signal?.aborted) throw new BridgeError('cancelled');
    if (error instanceof BridgeError) throw error;
    throw new BridgeError('reply_unavailable', 'Check the pinned Pi session and remote Node.js availability. No other reply was substituted.');
  }
}
