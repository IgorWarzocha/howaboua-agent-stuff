import { createConnection } from 'node:net';
import { resolve } from 'node:path';

const label = 'pi.session_file';

async function request(path, method, params) {
  const socket = createConnection({ path, signal: AbortSignal.timeout(1000) });
  try {
    socket.setEncoding('utf8');
    socket.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n');
    let line = '';
    for await (const chunk of socket) {
      line += chunk;
      if (line.length > 1024 * 1024) throw new Error('Core response too large');
      const end = line.indexOf('\n');
      if (end < 0) continue;
      const reply = JSON.parse(line.slice(0, end));
      if (reply?.jsonrpc !== '2.0' || reply.id !== 1 || reply.error || !('result' in reply)) {
        throw new Error('Core rejected ' + method);
      }
      return reply.result;
    }
    throw new Error('Core closed without a response');
  } finally {
    socket.destroy();
  }
}

export default function herdr(pi) {
  const { HC_TERMINAL_ID: terminal, HC_TERMINAL_SOCKET: path } = process.env;
  if (!terminal || !path || !process.stdout.isTTY) return;

  const setFile = file => request(path, 'terminal.label', { terminal, labels: { [label]: file } });
  let sessionFile;
  let state;
  let failed = false;

  function report(next) {
    if (sessionFile === undefined || state === next) return;
    process.stdout.write('\x1b]7501;state=' + next + ':app=pi\x1b\\');
    state = next;
  }

  pi.on('session_start', async (_event, ctx) => {
    if (ctx.mode !== 'tui') return;
    const file = ctx.sessionManager.getSessionFile();
    const value = file ? resolve(file) : '';
    // Never advertise readiness against a previous session's label.
    await setFile(value);
    sessionFile = value;
    failed = false;
    report(ctx.isIdle() ? 'idle' : 'working');
  });

  function working() {
    failed = false;
    report('working');
  }
  pi.on('before_agent_start', working);
  pi.on('agent_start', working);
  pi.on('agent_end', event => {
    failed = event.messages.findLast(message => message.role === 'assistant')?.stopReason === 'error';
  });
  pi.on('agent_settled', event => {
    // Core's guarded send requires literal idle, not done.
    report(failed && !event.aborted ? 'error' : 'idle');
  });

  pi.on('session_shutdown', async () => {
    if (sessionFile === undefined) return;
    const owned = sessionFile;
    try {
      const current = await request(path, 'terminal.get', { terminal });
      if ((current?.labels?.[label] ?? '') !== owned) return;
      report('clear');
      if (owned) await setFile('');
    } catch (error) {
      // OSC still reaches the terminal when the control socket is unavailable.
      report('clear');
      throw error;
    } finally {
      sessionFile = undefined;
      state = undefined;
    }
  });
}
