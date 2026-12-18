import { BridgeError } from './errors.mjs';

export function sessionPath(record) {
  const path = record.labels?.['pi.session_file'];
  if (record.status?.app === 'pi' && typeof path === 'string' && path) return path;
}

// This function also runs unchanged under Node on the target machine. Keep
// imports inside it; argv carries a cursor and digests, never the task text.
async function inspect({ path, cursor, digest, offset, strict, acknowledged, full, maxBytes, maxChars }) {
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
    const maxLine = 4 * 1024 * 1024;
    const generation = stat.dev + ':' + stat.ino;
    if (!cursor) {
      if ((await bytes(size - 1, 1))[0] !== 10) throw Error();
      if (!strict) return { cursor: { session: header.id, pos: size } };
      // Pi pruning atomically replaces the file. Keep the last pre-send
      // entry as a stable boundary, not just its old byte offset.
      const end = await bytes(Math.max(0, size - maxLine - 2), Math.min(size, maxLine + 2));
      const start = end.lastIndexOf(10, end.length - 2) + 1;
      if (!start && size > end.length) throw Error();
      const anchor = JSON.parse(end.subarray(start)).id;
      if (typeof anchor !== 'string' || !anchor) throw Error();
      return { cursor: { session: header.id, pos: size, generation, anchor } };
    }
    if (acknowledged && offset === undefined && cursor.anchor && cursor.generation !== generation) {
      // Replay the normal digest and parent checks from the same boundary.
      // Never search for a matching prompt beyond an intervening exchange.
      const base = Math.max(0, size - 16 * 1024 * 1024);
      const tail = await bytes(base, size - base);
      let pos;
      for (let end = tail.lastIndexOf(10); end > 0;) {
        const start = tail.lastIndexOf(10, end - 1) + 1;
        if (!start && base) break;
        if (end - start > maxLine) throw Error();
        if (JSON.parse(tail.subarray(start, end)).id === cursor.anchor) {
          pos = base + end + 1;
          break;
        }
        end = start - 1;
      }
      if (!pos) throw Error();
      cursor = { session: header.id, pos, generation, anchor: cursor.anchor,
        expectedUser: cursor.user ?? cursor.expectedUser };
    }
    const current = { ...cursor, session: header.id, pos: cursor.pos || newline + 1 };
    // The attribution scan stops at another prompt. The coordinator's view
    // includes that exchange, but never records appended after observation.
    if (acknowledged) current.conversationEnd = size;
    function matchesTask(content) {
      const text = typeof content === 'string' ? content :
        content.filter(x => x.type === 'text').map(x => x.text).join('\n');
      return hash(text) === digest;
    }
    function markedDeveloperMessage(entry) {
      const marker = entry.details?.['@howaboua/pi-codex-conversion/developer-message'];
      return marker?.protocol === 1 && typeof marker.id === 'string' && marker.id.length > 0;
    }
    function automaticContext(entry) {
      const details = entry.details;
      if (strict) {
        // Only gateway jobs use this path. Context is not a
        // prompt or answer. Never cross an unmarked steer or a final reply.
        return entry.customType !== 'github-watch' && !current.message &&
          (!current.assistant || current.afterToolResult) && markedDeveloperMessage(entry);
      }
      // Standalone jobs scan while the turn is live, without Core confirmation.
      if (current.assistant) return false;
      if (entry.customType === 'notes-compaction:roles') return entry.display === false;
      if (entry.customType !== 'notes-compaction:window:v1' || details?.protocol !== 1 ||
          details.trim !== false) return false;
      return details.kind === 'identity' ||
        (details.kind === 'window' && details.identity?.windowNumber === 0);
    }
    if (current.pos > size) throw Error();
    // A completed receipt points directly at its immutable JSONL record.
    if (offset !== undefined) {
      if (!(current.length > 0 && current.length <= maxLine)) throw Error();
      const raw = await bytes(current.answerPos ?? current.pos, current.length);
      if (hash(raw) !== current.hash) throw Error();
      const message = JSON.parse(raw).message;
      const text = message.content.filter(x => x.type === 'text' && typeof x.text === 'string').map(x => x.text).join('\n');
      if (full) return { text, offset, next_offset: null };
      const chars = Array.from(text);
      if (offset > chars.length) return { invalid: true };
      const limit = maxChars ?? 14000;
      let end = Math.min(chars.length, offset + limit);
      const page = next => ({
        text: chars.slice(offset, next).join(''),
        offset,
        next_offset: next < chars.length ? next : null,
        total_characters: chars.length,
      });
      if (maxBytes !== undefined) {
        let low = offset, high = end;
        while (low < high) {
          const mid = Math.ceil((low + high) / 2);
          if (Buffer.byteLength(JSON.stringify(page(mid))) <= maxBytes) low = mid;
          else high = mid - 1;
        }
        end = low;
        if (end === offset && offset < chars.length) throw Error();
      }
      return page(end);
    }
    // Only scan complete new records. Carry the parent and byte position
    // forward so large tool-heavy turns need no full transcript or rescan.
    const chunk = await bytes(current.pos, Math.min(size - current.pos, 16 * 1024 * 1024));
    const more = current.pos + chunk.length < size;
    let start = 0;
    for (;;) {
      const end = chunk.indexOf(10, start);
      if (end === -1) {
        if (chunk.length - start > maxLine) throw Error();
        if (strict && !more && start !== chunk.length) return { cursor: current, reason: 'incomplete_record' };
        return { cursor: current, more };
      }
      if (end - start > maxLine) throw Error();
      const raw = chunk.subarray(start, end);
      const entry = JSON.parse(raw);
      if (typeof entry.id !== 'string' || !entry.id) throw Error();
      const message = entry.type === 'message' ? entry.message : undefined;
      // Plain tasks have no unique tag. Never skip a competing prompt or
      // accept the first of multiple answers in the dispatch window.
      if (!current.user) {
        const window = acknowledged && entry.customType === 'notes-compaction:window:v1' &&
          entry.details?.kind === 'window' && entry.details.protocol === 1 && automaticContext(entry);
        if (strict && ((entry.type === 'custom_message' && !window) || message?.role === 'assistant')) {
          return { cursor: current, reason: 'interleaved' };
        }
        if (message?.role === 'user') {
          if (matchesTask(message.content) && (!current.expectedUser || current.expectedUser === entry.id)) {
            current.user = entry.id;
            if (acknowledged) current.conversationStart = current.pos;
          }
          else if (strict) return { cursor: current, reason: 'interleaved' };
        }
      } else {
        // A distinct follow-up closes an already answered exchange. Never
        // search past a steer, a repeated task or a branch change for text.
        if (acknowledged && entry.parentId === current.tail) {
          if (message?.role === 'user') {
            current.userMessage = current.message ? 'after_reply' : 'before_reply';
            if (current.message && !matchesTask(message.content)) return { cursor: current };
          }
          // GitHub watch starts a separate follow-up turn. Stop before it;
          // never scan its assistant reply as part of the dispatched task.
          if (current.message && entry.type === 'custom_message' &&
              entry.customType === 'github-watch' && markedDeveloperMessage(entry)) return { cursor: current };
        }
        if (entry.parentId !== current.tail || message?.role === 'user' ||
            (entry.type === 'custom_message' && !automaticContext(entry))) {
          return { cursor: current, reason: 'interleaved' };
        }
        if (message?.role === 'assistant') {
          if (current.message) return { cursor: current, reason: 'interleaved' };
          current.assistant = true;
          if (message.stopReason === 'stop') {
            if (!message.content.some(x => x.type === 'text' && typeof x.text === 'string' && x.text.trim())) {
              return { cursor: current, reason: 'empty_reply' };
            }
            Object.assign(current, { message: entry.id, length: raw.length, hash: hash(raw) });
            if (!strict) return { cursor: current };
            current.answerPos = current.pos;
          } else if (['error', 'length'].includes(message.stopReason)) {
            // Pi persists failed attempts and recoverable length stops before
            // retrying. Context edits and compaction may precede the answer.
            current.retry = true;
          } else if (message.stopReason === 'toolUse') delete current.retry;
          else {
            return { cursor: current, reason: message.stopReason === 'aborted' ? 'aborted' : 'assistant_error' };
          }
        }
      }
      if (current.user) {
        current.tail = entry.id;
        if (strict && message?.role === 'toolResult') current.afterToolResult = true;
        else if (entry.type !== 'custom_message') delete current.afterToolResult;
      }
      current.pos += end + 1 - start;
      start = end + 1;
    }
  } finally { await file?.close(); }
}

export async function runRemoteJobReader(ctx, machine, signal, reader, input) {
  const program = 'const read = ' + reader.toString() +
    '; console.log(JSON.stringify(await read(JSON.parse(process.argv[1]))));';
  const result = await ctx.coreBackend.call(['exec', '--on', machine, '--timeout', '20', '--',
    'node', '--input-type=module', '-e', program, JSON.stringify(input)], signal);
  if (result.code !== 'ok') throw new BridgeError(result.code);
  const run = JSON.parse(result.stdout);
  if (run.timed_out || run.truncated || run.code !== 0) throw Error();
  return JSON.parse(Buffer.from(run.stdout, 'base64').toString('utf8'));
}

const REMOTE_PAGE_BYTES = 90000;

export async function inspectJob(ctx, job, signal, offset, remoteFull = false) {
  const input = { path: job.path, cursor: job.cursor, digest: job.digest, offset, strict: job.result_mode === 'session',
    acknowledged: job.result_mode === 'session' && job.turn === job.baseline_turn };
  try {
    signal?.throwIfAborted();
    let data;
    if (job.machine_id === 'local') data = await inspect({ ...input, full: input.strict && offset === 0 });
    else {
      const remoteInput = offset === undefined ? input : {
        ...input,
        maxBytes: REMOTE_PAGE_BYTES,
        maxChars: remoteFull ? REMOTE_PAGE_BYTES : 14000,
      };
      data = await runRemoteJobReader(ctx, job.machine_id, signal, inspect, remoteInput);
    }
    if (data.invalid) throw new BridgeError('invalid_arguments', 'The offset exceeds the length of this job result.');
    if (offset === undefined ? !Number.isSafeInteger(data.cursor?.pos) || data.cursor.pos < 0 :
      typeof data.text !== 'string' || data.offset !== offset) throw Error();
    if (offset === undefined) return { cursor: data.cursor, reason: data.reason, more: data.more === true };
    return { text: data.text, offset, next_offset: data.next_offset, total_characters: data.total_characters };
  } catch (error) {
    if (signal?.aborted) throw new BridgeError('cancelled');
    if (error instanceof BridgeError) throw error;
    throw new BridgeError('reply_unavailable', 'Check the pinned Pi session and remote Node.js availability. No other reply was substituted.');
  }
}

export async function readAnswer(ctx, job, signal) {
  const parts = [];
  let offset = 0;
  do {
    const page = await inspectJob(ctx, job, signal, offset, true);
    if (page.next_offset !== null && (!Number.isSafeInteger(page.next_offset) || page.next_offset <= offset)) {
      throw new BridgeError('reply_unavailable');
    }
    parts.push(page.text);
    offset = page.next_offset;
  } while (offset !== null);
  return parts.join('');
}
