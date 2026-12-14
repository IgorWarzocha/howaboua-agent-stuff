import { spawn } from 'node:child_process';
import { dirname } from 'node:path';
import { createCoreRpc } from './core-rpc.mjs';
import { BridgeError } from './errors.mjs';

// Quote-only shell words: no substitution, expansion, operators, or shell process.
export function splitCommand(command) {
  const words = [];
  let word = '', quote = '', started = false;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (!quote && /\s/.test(c)) {
      if (started) words.push(word);
      word = ''; started = false;
    } else if (c === quote) {
      quote = ''; started = true;
    } else if (!quote && (c === '"' || c === "'")) {
      quote = c; started = true;
    } else if (c === '\\' && quote !== "'") {
      const next = command[++i];
      if (next === undefined) throw new Error('Trailing backslash; use args for literal text');
      if (quote === '"' && !['"', '\\', '$', '`', '\n'].includes(next)) word += '\\';
      if (next !== '\n') word += next;
      started = true;
    } else {
      if (!quote && /[;|&<>`]/.test(c)) throw new Error('Shell operators are unsupported; quote literal text or use args');
      word += c; started = true;
    }
  }
  if (quote) throw new Error('Unclosed quote; use args for literal text');
  if (started) words.push(word);
  return words;
}

export function normalize(input, operations) {
  if ((input.args !== undefined) === (input.command !== undefined)) {
    throw new Error('Supply exactly one of args or command');
  }
  let args = input.args ?? splitCommand(input.command);
  if (!Array.isArray(args) || args.some(a => typeof a !== 'string' || a.includes('\0')) ||
      args.length > 256 || Buffer.byteLength(JSON.stringify(args)) > 65536) {
    throw new Error('Arguments must be strings without NUL, at most 256 arguments and 64 KiB');
  }
  if (!args.length) return ['--help'];
  if (args[0] === '--machine') {
    if (!args[1] || args[1].startsWith('-') || args.length < 3) throw new Error('Use --machine <name-or-ID> before the command.');
    if (args[2] === '--machine') throw new Error('Choose one machine.');
    return ['--machine', args[1], ...normalize({ args: args.slice(2) }, operations)];
  }
  const [verb, target, ...rest] = args;
  if (operations?.has(verb) || ['spawn', 'get', 'close', 'read', 'wait', 'reply'].includes(verb)) return args;
  if (verb === 'list' && args.length === 1) return args;
  if (verb === 'send' && target && rest.length) {
    const flags = [];
    let i = 0;
    while (i < rest.length) {
      if (rest[i] === '--wait') { flags.push('--wait'); i++; continue; }
      if (rest[i] === '--timeout' && i + 1 < rest.length) { flags.push('--timeout', rest[i + 1]); i += 2; continue; }
      if (rest[i].startsWith('--timeout=')) { flags.push(rest[i]); i++; continue; }
      break;
    }
    const text = rest.slice(i);
    if (!text.length) throw new Error('send requires message text after target and optional --wait/--timeout flags.');
    return [verb, target, ...flags, text.join(' ')];
  }
  if (args.length === 1 && ['--help', '-h'].includes(verb)) return args;
  throw new Error('Unknown command or missing arguments. Read herdr_skill for syntax.');
}

export function commandEnvironment({ home, path, runtime = 'core', appSocket, coreSocket, coreSession = 'default', configHome, stateHome, runtimeDir }, source = process.env, platform = process.platform) {
  const env = { HOME: home, PATH: path, LANG: 'C.UTF-8' };
  if (runtime === 'core') {
    env.HC_SESSION = coreSession;
    if (coreSocket) env.HC_SOCKET = coreSocket;
    for (const [key, value] of Object.entries({ XDG_CONFIG_HOME: configHome, XDG_STATE_HOME: stateHome, XDG_RUNTIME_DIR: runtimeDir })) {
      if (value) env[key] = value;
    }
  } else if (runtime === 'app') {
    if (appSocket) env.HERDR_APP_HOME = dirname(appSocket);
    else if (configHome) env.XDG_CONFIG_HOME = configHome;
  }
  // Keep Windows loader/profile variables, but never inherit pane identity or secrets.
  if (platform === 'win32') {
    for (const key of ['SystemRoot', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PATHEXT', 'TEMP', 'TMP']) {
      const actual = Object.keys(source).find(k => k.toLowerCase() === key.toLowerCase());
      if (actual !== undefined) env[key] = source[actual];
    }
  }
  return env;
}

export function createRunner({ binary, timeoutMs = 25000, outputBytes = 131072, concurrency = 4, budget = { active: 0 }, ...environment }) {
  const children = new Set();
  const env = commandEnvironment(environment);
  const rpcClient = environment.runtime !== 'app'
    ? createCoreRpc({ binary, env, cwd: environment.home, timeoutMs, outputBytes })
    : undefined;
  async function run(args, signal, { timeoutMs: callTimeoutMs = timeoutMs } = {}) {
    if (budget.active >= concurrency) throw new BridgeError('busy');
    if (signal?.aborted) throw new BridgeError('cancelled');
    budget.active++;
    try {
      return await new Promise((resolve, reject) => {
        const child = spawn(binary, args, { env, cwd: environment.home, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        children.add(child);
        const chunks = { stdout: [], stderr: [] };
        let remaining = outputBytes, timedOut = false, truncated = false, cancelled = false, killTimer;
        const terminate = () => {
          // Node supports these on Windows too, where either signal forcibly terminates the child.
          child.kill('SIGTERM');
          killTimer ??= setTimeout(() => child.kill('SIGKILL'), 500);
        };
        const timer = setTimeout(() => { timedOut = true; terminate(); }, callTimeoutMs);
        const abort = () => { cancelled = true; terminate(); };
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) abort();
        for (const stream of ['stdout', 'stderr']) {
          child[stream].on('data', data => {
            const size = Math.min(remaining, data.length);
            if (size) chunks[stream].push(data.subarray(0, size));
            remaining -= size;
            if (size < data.length) truncated = true;
          });
        }
        child.once('error', reject);
        child.once('close', (code, exitSignal) => {
          clearTimeout(timer); clearTimeout(killTimer);
          signal?.removeEventListener('abort', abort);
          children.delete(child);
          resolve({ exit_code: code, signal: exitSignal, stdout: Buffer.concat(chunks.stdout).toString('utf8'),
            stderr: Buffer.concat(chunks.stderr).toString('utf8'), timed_out: timedOut, truncated, cancelled });
        });
      });
    } finally { budget.active--; }
  }
  // One long-lived Core observer, independent of bounded interactive commands.
  function events(signal) {
    const child = spawn(binary, ['events', '--json'], {
      signal, env, cwd: environment.home, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    });
    children.add(child);
    child.once('close', () => children.delete(child));
    return child;
  }
  return {
    run,
    ...(rpcClient ? { rpc: rpcClient.rpc } : {}),
    ...(environment.runtime !== 'app' ? { events } : {}),
    stop: () => {
      rpcClient?.stop();
      for (const child of children) child.kill('SIGKILL');
    },
  };
}

export const DEFAULT_WAIT_MAX_MS = 90000;
