import { spawn } from 'node:child_process';

const MAX_FRAME_BYTES = 16 * 1024 * 1024;
const HEADER_BYTES = 9;

function encodeFrame(channel, kind, payload) {
  const header = Buffer.allocUnsafe(HEADER_BYTES);
  header.writeUInt32LE(channel, 0);
  header.writeUInt8(kind, 4);
  header.writeUInt32LE(payload.length, 5);
  return Buffer.concat([header, payload]);
}

function unavailableResult() {
  return {
    exit_code: 1, signal: null, stdout: '',
    stderr: JSON.stringify({ error: { kind: 'unavailable' } }),
    timed_out: false, truncated: false, cancelled: false,
  };
}

// Persistent framed `hc connect` JSON-RPC 2.0 client (channel 0 carries concurrent calls).
export function createCoreRpc({ binary, env, cwd, timeoutMs = 25000, outputBytes = 131072 }) {
  let child, connecting, ready = false, stopped = false;
  let nextId = 0;
  let buffer = Buffer.alloc(0);
  const pending = new Map();

  function failAll(error) {
    const entries = [...pending.values()];
    pending.clear();
    for (const entry of entries) entry.fail(error);
  }

  function disconnect(error) {
    const old = child;
    child = undefined;
    connecting = undefined;
    ready = false;
    buffer = Buffer.alloc(0);
    if (old && !old.killed) old.kill('SIGKILL');
    failAll(error);
  }

  function drainFrames() {
    while (buffer.length >= HEADER_BYTES) {
      const channel = buffer.readUInt32LE(0);
      const kind = buffer.readUInt8(4);
      const len = buffer.readUInt32LE(5);
      if (len > MAX_FRAME_BYTES) {
        disconnect();
        return;
      }
      if (buffer.length < HEADER_BYTES + len) return;
      const payload = buffer.subarray(HEADER_BYTES, HEADER_BYTES + len);
      buffer = buffer.subarray(HEADER_BYTES + len);
      if (channel !== 0 || kind !== 0) continue;
      let msg;
      try { msg = JSON.parse(payload.toString('utf8')); } catch { continue; }
      const entry = pending.get(msg?.id);
      if (!entry) continue;
      pending.delete(msg.id);
      entry.resolve(msg);
    }
  }

  function connect() {
    if (ready && child) return Promise.resolve();
    if (connecting) return connecting;
    if (stopped) return Promise.reject(Object.assign(new Error('Core RPC stopped'), { code: 'STOPPED' }));

    connecting = new Promise((resolve, reject) => {
      const proc = spawn(binary, ['connect'], {
        env, cwd, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
      });
      child = proc;
      buffer = Buffer.alloc(0);
      let settled = false;
      const helloTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        disconnect();
        reject(new Error('hc connect handshake timed out'));
      }, 5000);

      const failConnect = error => {
        clearTimeout(helloTimer);
        if (child === proc) {
          child = undefined;
          connecting = undefined;
          ready = false;
          buffer = Buffer.alloc(0);
        }
        if (!settled) { settled = true; reject(error); }
        else failAll(error);
      };

      proc.once('error', failConnect);
      proc.once('close', () => failConnect());
      proc.stdin.on('error', () => {});

      proc.stdout.on('data', chunk => {
        if (child !== proc) return;
        buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
        if (!ready) {
          const nl = buffer.indexOf(10);
          if (nl < 0) {
            if (buffer.length > 65536) failConnect();
            return;
          }
          const line = buffer.subarray(0, nl).toString('utf8');
          buffer = buffer.subarray(nl + 1);
          try {
            const reply = JSON.parse(line);
            if (reply?.id !== 0 || reply?.result?.framed !== true) throw new Error('Framed mode rejected');
          } catch (error) {
            failConnect(error);
            return;
          }
          clearTimeout(helloTimer);
          ready = true;
          connecting = undefined;
          if (!settled) { settled = true; resolve(); }
        }
        if (buffer.length) drainFrames();
      });

      proc.stdin.write('{"jsonrpc":"2.0","id":0,"method":"hello","params":{"framed":true}}\n');
    });
    return connecting;
  }

  async function rpc(method, params, signal, { timeoutMs: callTimeoutMs = timeoutMs } = {}) {
    if (signal?.aborted) {
      return { exit_code: 1, signal: null, stdout: '', stderr: '', timed_out: false, truncated: false, cancelled: true };
    }
    try {
      await connect();
    } catch (error) {
      if (['ENOENT', 'EACCES', 'ENOEXEC', 'EPERM'].includes(error?.code)) throw error;
      return unavailableResult();
    }
    if (signal?.aborted) {
      return { exit_code: 1, signal: null, stdout: '', stderr: '', timed_out: false, truncated: false, cancelled: true };
    }
    if (!child || !ready) return unavailableResult();

    const id = ++nextId;
    const payload = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id, method, params }), 'utf8');
    return await new Promise((resolve, reject) => {
      let done = false;
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        pending.delete(id);
      };
      const finish = result => {
        if (done) return;
        done = true;
        cleanup();
        resolve(result);
      };
      const onAbort = () => finish({
        exit_code: 1, signal: null, stdout: '', stderr: '', timed_out: false, truncated: false, cancelled: true,
      });
      const timer = setTimeout(() => finish({
        exit_code: 1, signal: null, stdout: '', stderr: '', timed_out: true, truncated: false, cancelled: false,
      }), callTimeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });

      pending.set(id, {
        resolve(msg) {
          if (msg.error) {
            const kind = msg.error?.data?.kind;
            finish({
              exit_code: 1, signal: null, stdout: '',
              stderr: kind ? JSON.stringify({ error: { kind } }) : String(msg.error.message ?? ''),
              timed_out: false, truncated: false, cancelled: false,
            });
            return;
          }
          const stdout = JSON.stringify(msg.result ?? {});
          // Core sends full records (including argv) for the whole fleet.
          // The frame cap bounds that input. directory() enforces the public
          // output cap after projecting records to pane summaries.
          if (method !== 'terminal.list' && Buffer.byteLength(stdout) > outputBytes) {
            finish({
              exit_code: 0, signal: null, stdout: stdout.slice(0, outputBytes), stderr: '',
              timed_out: false, truncated: true, cancelled: false,
            });
            return;
          }
          finish({
            exit_code: 0, signal: null, stdout, stderr: '',
            timed_out: false, truncated: false, cancelled: false,
          });
        },
        fail(error) {
          if (['ENOENT', 'EACCES', 'ENOEXEC', 'EPERM'].includes(error?.code)) {
            if (!done) { done = true; cleanup(); reject(error); }
            return;
          }
          finish(unavailableResult());
        },
      });

      try {
        child.stdin.write(encodeFrame(0, 0, payload));
      } catch {
        disconnect();
      }
    });
  }

  return {
    rpc,
    stop() {
      stopped = true;
      disconnect();
    },
  };
}
