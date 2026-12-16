import { isAbsolute, extname } from 'node:path';
import { BridgeError, commandResult, exceptionResult, failure } from './errors.mjs';
import { readSessionReply } from './reply.mjs';
import { readRemoteSessionReply } from './remote-reply.mjs';
import { CORE_ADDRESS, CORE_ID, LOCAL_MACHINE, machineCatalogue, selectMachine, requireConnected, corePane } from './core-routing.mjs';

// Core reserves this exact ID shape. Other t-prefixed words are names and
// must never bypass the bridge's cross-runtime ambiguity checks.
export { CORE_ID, CORE_ADDRESS } from './core-routing.mjs';
const kinds = {
  not_found: 'pane_not_found', unavailable: 'runtime_unavailable', blocked: 'target_blocked',
  status_mismatch: 'target_busy', finished: 'target_finished', usage: 'invalid_arguments',
  machine_unknown: 'invalid_arguments', needs_update: 'runtime_unavailable',
};
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const optionalString = value => value == null || typeof value === 'string';
const turnValid = value => Number.isSafeInteger(value) && value >= 0;
function requireData(valid) { if (!valid) throw new BridgeError('bridge_error'); }

function coreResult(raw) {
  if (!raw.cancelled && !raw.timed_out && raw.exit_code !== 0) {
    for (const line of raw.stderr.split('\n')) {
      let kind;
      try { kind = JSON.parse(line)?.error?.kind; } catch { continue; }
      if (Object.hasOwn(kinds, kind)) {
        const detail = failure(kinds[kind]);
        return { ...raw, stdout: '', stderr: detail.message, ...detail };
      }
    }
  }
  return commandResult(raw);
}

function summary(row, machines = []) {
  const statusWord = typeof row.status === 'string'
    ? row.status
    : row.status == null
      ? null
      : object(row.status) && typeof row.status.state === 'string'
        ? row.status.state
        : undefined;
  const agent = typeof row.agent === 'string'
    ? row.agent
    : object(row.status) && typeof row.status.app === 'string'
      ? row.status.app
      : Array.isArray(row.argv) && typeof row.argv[0] === 'string'
        ? row.argv[0]
        : '';
  const where = row.where ?? (object(row.labels) ? row.labels.where : undefined) ?? null;
  requireData(object(row) && typeof row.address === 'string' &&
    ['live', 'finished'].includes(row.state) && turnValid(row.turn) &&
    typeof agent === 'string' && typeof row.cwd === 'string' &&
    statusWord !== undefined &&
    ['name'].every(key => optionalString(row[key])) &&
    optionalString(where));
  return {
    ...corePane(row.address, machines),
    workspace_id: row.labels?.['herdr.space'] || null, workspace_label: null,
    tab_id: row.labels?.['herdr.tab'] || null, tab_label: where,
    name: row.name ?? null, terminal_title: null, agent,
    agent_status: statusWord ?? 'unknown', state: row.state,
    state_change_seq: null, completion_seq: row.turn, cwd: row.cwd,
  };
}

function record(row, pane) {
  const machines = [{ id: pane.machine_id, name: pane.machine_name, state: 'connected' }];
  requireData(object(row) && corePane(row.address, machines).pane_id === pane.pane_id && ['live', 'finished'].includes(row.state) &&
    turnValid(row.turn) && typeof row.cwd === 'string' && optionalString(row.name) &&
    ['exit_code', 'signal'].every(key => row[key] == null || Number.isSafeInteger(row[key])) &&
    optionalString(row.reason) &&
    (row.status == null || (object(row.status) && typeof row.status.state === 'string' && optionalString(row.status.app))));
  const metadata = summary({ ...row, agent: row.status?.app ?? '', status: row.status?.state,
    where: row.labels?.where }, machines);
  const seen = row.labels?.['herdr.seen'];
  const seenTurn = typeof seen === 'string' && /^\d+$/.test(seen) && turnValid(Number(seen)) ? Number(seen) : null;
  return { ...metadata, keep: row.keep ?? null, pinned: Boolean(row.labels?.['herdr.pinned']),
    seen_turn: seenTurn, unread: seenTurn === null ? null : row.turn > seenTurn,
    status: row.status ?? null, exit_code: row.exit_code ?? null,
    signal: row.signal ?? null, reason: row.reason ?? null };
}

function flags(options, allowed) {
  if (!Array.isArray(options) || options.some(value => typeof value !== 'string' || value.includes('\0'))) {
    throw new BridgeError('invalid_arguments');
  }
  const values = {};
  for (let i = 0; i < options.length; i++) {
    const [flag, inline] = options[i].split(/=(.*)/s, 2);
    if (!allowed.includes(flag) || Object.hasOwn(values, flag)) throw new BridgeError('invalid_arguments');
    const value = inline ?? options[++i];
    if (value === undefined) throw new BridgeError('invalid_arguments');
    values[flag] = value;
  }
  return values;
}

function integer(value) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new BridgeError('invalid_arguments');
  return Number(value);
}

function toRpc(args) {
  const [cmd, ...rest] = args;
  if (cmd === 'ls') {
    const params = {};
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '--all') params.all = true;
      else if (rest[i] === '--on' && i + 1 < rest.length) params.on = rest[++i];
      else return;
    }
    return ['terminal.list', params];
  }
  if (cmd === 'machine' && rest.length === 1 && rest[0] === 'ls') return ['machine.list', {}];
  if (cmd === 'templates' && !rest.length) return ['templates.list', {}];
  if (cmd === 'get' && rest.length === 1) return ['terminal.get', { terminal: rest[0] }];
  if (cmd === 'kill' && rest.length === 1) return ['terminal.kill', { terminal: rest[0] }];
  if (cmd === 'interrupt' && rest.length === 1) return ['terminal.interrupt', { terminal: rest[0] }];
  if (cmd === 'keep' && (rest.length === 1 || (rest.length === 2 && rest[1] === '--off'))) {
    return ['terminal.keep', { terminal: rest[0], keep: rest.length === 1 }];
  }
  if (cmd === 'label' && rest.length === 2 && rest[1].includes('=')) {
    const idx = rest[1].indexOf('=');
    return ['terminal.label', { terminal: rest[0], labels: { [rest[1].slice(0, idx)]: rest[1].slice(idx + 1) } }];
  }
  if (cmd === 'read' && rest.length === 3 && rest[1] === '--lines') {
    return ['terminal.read', { terminal: rest[0], lines: Number(rest[2]) }];
  }
  if (cmd === 'send' && rest.length >= 3) {
    const params = { terminal: rest[0] };
    let i = 1;
    while (i < rest.length && rest[i] !== '--') {
      if (rest[i] === '--if' && i + 1 < rest.length) params.if = rest[++i];
      else if (rest[i] === '--wait') params.wait = true;
      else if (rest[i] === '--timeout' && i + 1 < rest.length) params.timeout = Number(rest[++i]);
      else return;
      i++;
    }
    if (rest[i] !== '--' || i + 2 !== rest.length) return;
    params.text = rest[i + 1];
    return ['terminal.send', params];
  }
  if (cmd === 'wait' && rest.length >= 1) {
    const params = { terminal: rest[0] };
    for (let i = 1; i < rest.length; i++) {
      if (rest[i] === '--timeout' && i + 1 < rest.length) params.timeout = Number(rest[++i]);
      else if (rest[i] === '--output' && i + 1 < rest.length) params.output = rest[++i];
      else return;
    }
    return ['terminal.wait', params];
  }
  if (cmd === 'run') {
    const params = { wait: false };
    let i = 0;
    while (i < rest.length && rest[i] !== '--') {
      const flag = rest[i++];
      if (flag === '--bg') params.wait = false;
      else if (flag === '--no-parent') params.no_parent = true;
      else if (flag === '--no-notify') params.no_notify = true;
      else if (flag === '--keep') params.keep = true;
      else if (flag === '--label' && i < rest.length) {
        const pair = rest[i++];
        const split = pair.indexOf('=');
        if (split < 1) return;
        (params.labels ??= {})[pair.slice(0, split)] = pair.slice(split + 1);
      }
      else if (flag === '--parent' && i < rest.length) params.parent = rest[i++];
      else if (flag === '--on' && i < rest.length) params.on = rest[i++];
      else if (flag === '--name' && i < rest.length) params.name = rest[i++];
      else if (flag === '--cwd' && i < rest.length) params.cwd = rest[i++];
      else return;
    }
    if (rest[i] !== '--') return;
    params.argv = rest.slice(i + 1);
    return ['terminal.run', params];
  }
  if (cmd === 'exec') {
    const params = {};
    let i = 0;
    while (i < rest.length && rest[i] !== '--') {
      const flag = rest[i++];
      if (flag === '--on' && i < rest.length) params.on = rest[i++];
      else if (flag === '--timeout' && i < rest.length) params.timeout = Number(rest[i++]);
      else return;
    }
    if (rest[i] !== '--') return;
    params.argv = rest.slice(i + 1);
    return ['machine.exec', params];
  }
}

const CATALOGUE_TTL_MS = 5000;

// The runner owns the pinned session, isolated environment and subprocess slots.
// This adapter owns only the public-to-Core contract; it never retries mutations.
export function createCoreBackend(runner) {
  let cachedCatalogue;
  function invalidateCatalogue() { cachedCatalogue = undefined; }
  async function call(args, signal, budget) {
    if (typeof runner.rpc === 'function') {
      const mapped = toRpc(args);
      if (mapped) return coreResult(await runner.rpc(mapped[0], mapped[1], signal, budget));
    }
    return coreResult(await runner.run(['--json', ...args], signal, budget));
  }
  async function guarded(action) {
    try { return await action(); } catch (error) { return exceptionResult(error); }
  }
  function json(result) {
    try { return JSON.parse(result.stdout); } catch { throw new BridgeError('bridge_error'); }
  }
  function output(result, value) {
    const stdout = JSON.stringify(value);
    if (Buffer.byteLength(stdout) > 131072) return { ...result, stdout: '', ...failure('truncated'), truncated: true };
    return { ...result, stdout };
  }

  async function catalogue(signal, { fresh = false } = {}) {
    if (!fresh && cachedCatalogue && Date.now() < cachedCatalogue.expiresAt) {
      return cachedCatalogue.rows;
    }
    const result = await call(['machine', 'ls'], signal);
    if (result.code !== 'ok') throw new BridgeError(result.code, result.next);
    const rows = machineCatalogue(json(result).machines);
    cachedCatalogue = { rows, expiresAt: Date.now() + CATALOGUE_TTL_MS };
    return rows;
  }

  async function machine(selector, signal) {
    if (selector === 'local') return LOCAL_MACHINE;
    const fromCache = Boolean(cachedCatalogue && Date.now() < cachedCatalogue.expiresAt);
    let rows = await catalogue(signal);
    let selected;
    try {
      selected = selectMachine(rows, selector);
    } catch (error) {
      if (fromCache && error instanceof BridgeError && error.code === 'invalid_arguments') {
        rows = await catalogue(signal, { fresh: true });
        selected = selectMachine(rows, selector);
      } else {
        throw error;
      }
    }
    requireConnected(selected);
    return selected;
  }

  async function pane(address, signal) {
    if (!CORE_ADDRESS.test(address)) throw new BridgeError('invalid_arguments');
    const selected = address.includes('/') ? await machine(address.split('/')[0], signal) : LOCAL_MACHINE;
    return corePane(address, [selected]);
  }

  async function directory(signal, selected) {
    return guarded(async () => {
      const result = await call(['ls'], signal);
      if (result.code !== 'ok') return { ...result, stdout: '' };
      const data = json(result);
      requireData(object(data) && Array.isArray(data.terminals));
      requireData(data.machines === undefined || Array.isArray(data.machines));
      // `hc ls` deliberately projects machine health without permanent IDs.
      // Only the catalogue can turn its alias-prefixed rows into durable IDs.
      const buildPanes = machines => {
        const panes = [], ids = new Set();
        for (const row of data.terminals) {
          requireData(object(row) && typeof row.address === 'string');
          const pane = summary(row, machines);
          requireData(!ids.has(pane.pane_id));
          ids.add(pane.pane_id);
          if (!selected || pane.machine_id === selected.id) panes.push(pane);
        }
        panes.sort((a, b) => a.pane_id.localeCompare(b.pane_id));
        return panes;
      };
      const fromCache = Boolean(cachedCatalogue && Date.now() < cachedCatalogue.expiresAt);
      let machines = data.machines?.length ? await catalogue(signal) : [];
      let panes;
      try {
        panes = buildPanes(machines);
      } catch (error) {
        if (data.machines?.length && fromCache && error instanceof BridgeError && error.code === 'invalid_arguments') {
          machines = await catalogue(signal, { fresh: true });
          panes = buildPanes(machines);
        } else {
          throw error;
        }
      }
      return output(result, { panes, machines: [LOCAL_MACHINE, ...machines] });
    });
  }

  async function execute(verb, pane, options = [], signal, waitMaxMs = 90000) {
    return guarded(async () => {
      const id = pane?.address ?? pane?.local_id;
      if (!pane || !CORE_ADDRESS.test(id) || pane.pane_id !== `core:${id}` || pane.runtime !== 'core') throw new BridgeError('invalid_arguments');
      const machines = [{ id: pane.machine_id, name: pane.machine_name, state: 'connected' }];
      if (verb === 'read') {
        const opts = flags(options, ['--lines', '--source']);
        const source = opts['--source'] ?? 'recent-unwrapped';
        if (!['visible', 'recent', 'recent-unwrapped'].includes(source)) throw new BridgeError('invalid_arguments');
        const lines = opts['--lines'] === undefined ? 80 : integer(opts['--lines']);
        const result = await call(['read', id, '--lines', String(source === 'visible' ? 0 : lines)], signal);
        if (result.code !== 'ok') return { ...result, stdout: '' };
        const data = json(result);
        requireData(object(data) && typeof data.text === 'string' && typeof data.complete === 'boolean' &&
          typeof data.how === 'string' && optionalString(data.why));
        return { ...result, stdout: data.text, pane_id: pane.pane_id, source, how: data.how,
          truncated: !data.complete, ...(data.why == null ? {} : { why: data.why }) };
      }
      if (verb === 'send') {
        if (!Array.isArray(options) || !options.length || options.some(v => typeof v !== 'string' || v.includes('\0'))) {
          throw new BridgeError('invalid_arguments');
        }
        let wait = false, timeout;
        let i = 0;
        while (i < options.length - 1) {
          const arg = options[i];
          if (arg === '--wait' && !wait) { wait = true; i++; continue; }
          const [flag, inline] = arg.split(/=(.*)/s, 2);
          if (flag === '--timeout' && timeout === undefined) {
            const value = inline ?? options[++i];
            if (value === undefined || i >= options.length - 1) throw new BridgeError('invalid_arguments');
            timeout = integer(value);
            i++;
            continue;
          }
          throw new BridgeError('invalid_arguments');
        }
        const text = options[i];
        if (!text || (timeout !== undefined && !wait)) throw new BridgeError('invalid_arguments');
        if (!wait) {
          const result = await call(['send', id, '--', text], signal);
          if (result.code !== 'ok') return { ...result, stdout: '' };
          const data = json(result);
          requireData(object(data) && optionalString(data.status) && turnValid(data.turn) &&
            (data.started === null || typeof data.started === 'boolean'));
          return output({ ...result, pane_id: pane.pane_id, state: data.status ?? 'unknown' },
            { pane_id: pane.pane_id, status: data.status ?? null, turn: data.turn, started: data.started });
        }
        if (!Number.isSafeInteger(waitMaxMs) || waitMaxMs < 1) throw new BridgeError('invalid_arguments');
        const ms = Math.min(waitMaxMs, timeout === undefined ? waitMaxMs : timeout);
        let result = await call(['send', id, '--wait', '--timeout', String(ms / 1000), '--', text], signal, { timeoutMs: ms + 2000 });
        const meta = { pane_id: pane.pane_id, wait_timeout_ms: ms };
        if (result.code === 'timeout') {
          return {
            ...result, ...failure('wait_timeout', 'Input may have been sent and the wait timed out. Inspect get and read before taking another action; do not resend.'),
            ...meta, state: 'unknown',
          };
        }
        if (result.code !== 'ok') return { ...result, stdout: '', ...meta };
        const data = json(result);
        const w = data.wait;
        requireData(object(data) && optionalString(data.status) && turnValid(data.turn) &&
          (data.started === null || typeof data.started === 'boolean') &&
          object(w) && typeof w.ended === 'boolean' && typeof w.reason === 'string' &&
          optionalString(w.status) && turnValid(w.turn) &&
          ['exit_code', 'signal'].every(key => w[key] == null || Number.isSafeInteger(w[key])));
        const payload = {
          pane_id: pane.pane_id, status: data.status ?? null, turn: data.turn, started: data.started,
          wait: {
            ended: w.ended, reason: w.reason, status: w.status ?? null, turn: w.turn,
            exit_code: w.exit_code ?? null, signal: w.signal ?? null,
          },
        };
        result = output(result, payload);
        return {
          ...result,
          ...(!w.ended ? failure('wait_timeout', 'Input was sent, but the turn did not finish within the wait limit. Inspect get/read or wait again; do not resend.') : {}),
          ...meta, state: w.status ?? data.status ?? 'unknown',
        };
      }
      if (verb === 'wait') {
        const opts = flags(options, ['--timeout', '--match']);
        if (!Number.isSafeInteger(waitMaxMs) || waitMaxMs < 1) throw new BridgeError('invalid_arguments');
        const ms = Math.min(waitMaxMs, opts['--timeout'] === undefined ? waitMaxMs : integer(opts['--timeout']));
        const args = ['wait', id, '--timeout', String(ms / 1000)];
        if (opts['--match'] !== undefined) args.push('--output', opts['--match']);
        let result = await call(args, signal, { timeoutMs: ms + 2000 });
        const meta = { pane_id: pane.pane_id, wait_timeout_ms: ms,
          ...(opts['--match'] === undefined ? {} : { output_scope: 'after_wait_started' }) };
        if (result.code === 'timeout') return { ...result, ...failure('wait_timeout'), ...meta, state: 'unknown' };
        if (result.code !== 'ok') return { ...result, ...meta };
        const data = json(result);
        requireData(object(data) && corePane(data.terminal, machines).pane_id === pane.pane_id && typeof data.ended === 'boolean' &&
          typeof data.reason === 'string' && optionalString(data.status) && turnValid(data.turn) &&
          ['exit_code', 'signal'].every(key => data[key] == null || Number.isSafeInteger(data[key])));
        result = output(result, { pane_id: pane.pane_id, ended: data.ended, reason: data.reason,
          status: data.status ?? null, turn: data.turn, exit_code: data.exit_code ?? null, signal: data.signal ?? null });
        return { ...result, ...(!data.ended ? failure('wait_timeout') : {}), ...meta, state: data.status ?? 'unknown' };
      }
      if (!['get', 'close', 'reply'].includes(verb) || (verb !== 'reply' && options.length)) throw new BridgeError('invalid_arguments');
      const result = await call([verb === 'close' ? 'kill' : 'get', id], signal);
      if (result.code !== 'ok') return { ...result, stdout: '' };
      const data = json(result);
      const parseRecord = async (data) => {
        try {
          return record(data, pane);
        } catch (error) {
          if (pane.machine_id !== 'local' && error instanceof BridgeError && error.code === 'invalid_arguments') {
            const rows = await catalogue(signal, { fresh: true });
            const current = rows.find(m => m.id === pane.machine_id);
            if (current) return record(data, { ...pane, machine_name: current.name });
          }
          throw error;
        }
      };
      if (verb === 'reply') {
        const path = data?.labels?.['pi.session_file'];
        if (data?.status?.app !== 'pi' || typeof path !== 'string' || extname(path) !== '.jsonl') throw new BridgeError('reply_unavailable');
        const metadata = await parseRecord(data);
        if (pane.machine_id !== 'local') return readRemoteSessionReply(call, pane, path, options, signal, metadata.agent_status);
        if (!isAbsolute(path)) throw new BridgeError('reply_unavailable');
        return readSessionReply(path, pane, options, signal, metadata.agent_status);
      }
      const metadata = await parseRecord(data);
      return output({ ...result, pane_id: pane.pane_id, state: metadata.agent_status }, metadata);
    });
  }

  async function spawn(spec, signal, selected = LOCAL_MACHINE, parent, labels = {}) {
    return guarded(async () => {
      if (!object(spec) || Object.keys(spec).some(key => !['argv', 'cwd', 'name', 'keep'].includes(key)) ||
          (spec.keep !== undefined && typeof spec.keep !== 'boolean') ||
          !Array.isArray(spec.argv) || !spec.argv.length || spec.argv.some(arg => typeof arg !== 'string' || arg.includes('\0')) ||
          !spec.argv[0] || ['cwd', 'name'].some(key => spec[key] !== undefined &&
            (typeof spec[key] !== 'string' || !spec[key] || spec[key].includes('\0')))) throw new BridgeError('invalid_arguments');
      if (parent !== undefined && !CORE_ID.test(parent)) throw new BridgeError('invalid_arguments');
      // Core re-parses launch flags even after "--" for named templates. A task
      // must not be able to override the resolved machine, parent or lifetime.
      if (spec.argv.slice(1).some(arg => /^--(?:on|parent|no-parent|no-notify|outlive-parent|rm|keep|label)(?:=|$)/.test(arg))) {
        throw new BridgeError('invalid_arguments', 'Use the bridge machine, child and keep options, not embedded Core routing flags.');
      }
      const args = ['run', '--bg', ...(parent ? ['--parent', parent, '--no-notify'] : ['--no-parent'])];
      if (spec.keep) args.push('--keep');
      for (const [key, value] of Object.entries(labels)) args.push('--label', `${key}=${value}`);
      if (selected.id !== 'local') args.push('--on', selected.id);
      for (const key of ['name', 'cwd']) if (spec[key] !== undefined) args.push(`--${key}`, spec[key]);
      args.push('--', ...spec.argv);
      const result = await call(args, signal);
      if (result.code !== 'ok') return { ...result, stdout: '' };
      const data = json(result);
      const pane = summary(data, [selected]);
      requireData(pane.machine_id === selected.id);
      if (data.first_message !== undefined) {
        const first = data.first_message;
        requireData(object(first) && typeof first.sent === 'boolean' &&
          (first.started == null || typeof first.started === 'boolean') &&
          (first.turn == null || turnValid(first.turn)));
        pane.first_message = { sent: first.sent, started: first.started ?? null, turn: first.turn ?? null };
      }
      return output({ ...result, pane_id: pane.pane_id, ...(pane.first_message?.sent === false
        ? { next: 'The program was created, but its template task was not delivered. Inspect this pane before sending input.' } : {}) }, pane);
    });
  }
  return { directory, execute, spawn, machine, pane, call, catalogue, invalidateCatalogue, summary };
}
