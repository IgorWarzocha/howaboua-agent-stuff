import { isAbsolute } from 'node:path';
import { BridgeError } from './errors.mjs';
import { LOCAL_MACHINE, corePane, machineCatalogue, selectMachine } from './core-routing.mjs';

export const VERBS = ['machines', 'health', 'templates', 'history', 'attention', 'children', 'child',
  'interrupt', 'guarded-send', 'steer', 'keep', 'pin', 'unread', 'put'];

export const GUIDE = `Core:
machines | health [name-or-ID] (including offline) | templates (local)
history (retained exits) | attention (blocked or error) | children <parent>
child <parent> [--name NAME] [--cwd DIR] [--keep] -- <program> [arguments...] (ends with parent)
guarded-send <target> idle|working <text> | steer <target> <text> (working only)
interrupt <target> (stop key, not kill) | keep <target> [--off] (recover after loss)
pin <target> [--off] | unread <target> (mark last turn unread for everyone)
put <target> <absolute-file-path> (copy local file beside terminal)`;

function valid(value) {
  if (!value) throw new BridgeError('bridge_error');
}

function check(value, next) {
  if (!value) throw new BridgeError('invalid_arguments', next);
}

function output(value, pane) {
  const stdout = JSON.stringify(value);
  if (Buffer.byteLength(stdout) > 131072) throw new BridgeError('truncated');
  return { code: 'ok', exit_code: 0, stdout, stderr: '', ...(pane ? { pane_id: pane.pane_id } : {}) };
}

// Core's full records include launch commands and machine connection details.
// Never return raw or partially truncated JSON, even on a failed mutation.
async function request(backend, args, signal) {
  const result = await backend.call(args, signal);
  if (result.code !== 'ok') throw new BridgeError(result.code, result.next);
  const data = JSON.parse(result.stdout);
  valid(data && typeof data === 'object' && !Array.isArray(data));
  return data;
}

async function machines(backend, selector, signal, machine) {
  const data = await request(backend, ['machine', 'ls'], signal);
  valid(Array.isArray(data.machines));
  const remote = machineCatalogue(data.machines).map((item, i) => {
    const row = data.machines[i];
    return { ...item,
      ...(typeof row.version === 'string' ? { version: row.version } : {}),
      ...(Number.isSafeInteger(row.since_ms) ? { since_ms: row.since_ms } : {}),
      ...(typeof row.keeps_running_after_logout === 'boolean'
        ? { keeps_running_after_logout: row.keeps_running_after_logout } : {}) };
  });
  const choice = selector ?? machine?.id;
  const selected = choice === undefined ? undefined : selectMachine(remote, choice);
  check(!machine || selected.id === machine.id, 'Choose one machine.');
  return output({ machines: selected ? [selected] : [LOCAL_MACHINE, ...remote] });
}

async function templates(backend, signal) {
  const data = await request(backend, ['templates'], signal);
  valid(Array.isArray(data.templates));
  return output({ templates: data.templates.map(({ name, description, error }) => {
    valid(typeof name === 'string' && typeof description === 'string');
    return { name, description, available: error == null };
  }) });
}

async function inventory(backend, verb, signal, machine, parent) {
  const args = ['ls'];
  if (verb !== 'attention') args.push('--all');
  if (machine && machine.id !== 'local') args.push('--on', machine.id);
  const data = await request(backend, args, signal);
  valid(Array.isArray(data.terminals));
  const catalogue = machine ? [machine] : data.machines?.length ? await backend.catalogue(signal) : [];
  const panes = [];
  for (const row of data.terminals) {
    valid(typeof row?.address === 'string');
    if (machine?.id === 'local' && row.address.includes('/')) continue;
    const pane = backend.summary(row, catalogue);
    valid(!machine || machine.id === pane.machine_id);
    if (verb === 'attention' && !['blocked', 'error'].includes(pane.agent_status)) continue;
    if (verb === 'history' && pane.state !== 'finished') continue;
    // A parent on a third machine need not be in this Core's catalogue.
    if (parent && ![parent.address, parent.machine_id === 'local' ? parent.local_id :
      parent.machine_name + '/' + parent.local_id].includes(row.parent)) continue;
    valid([row.exit_code, row.signal].every(value => value == null || Number.isSafeInteger(value)));
    valid(row.reason == null || typeof row.reason === 'string');
    panes.push({ pane_id: pane.pane_id, name: pane.name, agent: pane.agent, status: pane.agent_status,
      state: pane.state, turn: pane.completion_seq, cwd: pane.cwd,
      ...(pane.state === 'finished' ? { exit_code: row.exit_code ?? null, signal: row.signal ?? null,
        reason: row.reason ?? null } : {}) });
  }
  return output({ ...(parent ? { parent: parent.pane_id } : {}), panes });
}

export async function guardedSend(backend, pane, expected, text, signal) {
  check(['idle', 'working'].includes(expected) && text?.trim(), 'Use guarded-send <target> idle|working <text>.');
  const result = await backend.call(['send', pane.address, '--if', expected, '--', text], signal);
  if (result.code === 'target_busy') {
    const message = 'Core rejected the status guard.';
    return { ...result, stdout: '', stderr: message, message,
      next: 'No input was sent. Inspect get before choosing another action.' };
  }
  if (result.code !== 'ok') return { ...result, stdout: '' };
  const { status, turn, started } = JSON.parse(result.stdout);
  valid(status === expected && Number.isSafeInteger(turn) && turn >= 0 &&
    (started === null || typeof started === 'boolean'));
  return { ...output({ pane_id: pane.pane_id, status, turn, started }, pane), state: status };
}

async function inspect(backend, pane, signal) {
  const result = await backend.execute('get', pane, [], signal);
  if (result.code !== 'ok') throw new BridgeError(result.code, result.next);
  return JSON.parse(result.stdout);
}

async function changeTerminal(backend, pane, verb, options, signal) {
  if (verb === 'interrupt') {
    check(!options.length);
    const { key, outcome } = await request(backend, ['interrupt', pane.address], signal);
    valid(typeof key === 'string' && ['stopped', 'exited', 'still_working', 'unknown'].includes(outcome));
    return output({ pane_id: pane.pane_id, key, outcome }, pane);
  }
  check(!options.length || (verb !== 'unread' && options.length === 1 && options[0] === '--off'));
  const enabled = !options.length;
  let args;
  if (verb === 'keep') args = ['keep', pane.address, ...options];
  else if (verb === 'pin') args = ['label', pane.address, enabled ? 'herdr.pinned=1' : 'herdr.pinned='];
  else {
    check(verb === 'unread');
    const { completion_seq: turn } = await inspect(backend, pane, signal);
    check(turn > 0, 'No turn has ended yet. Nothing was marked unread.');
    args = ['label', pane.address, 'herdr.seen=' + (turn - 1)];
  }
  const record = await request(backend, args, signal);
  const owner = { id: pane.machine_id, name: pane.machine_name };
  valid(corePane(record.address, [owner]).pane_id === pane.pane_id);
  if (verb === 'keep') valid(record.keep === enabled);
  else if (verb === 'pin') valid(record.labels && Boolean(record.labels['herdr.pinned']) === enabled);
  else valid('herdr.seen=' + record.labels?.['herdr.seen'] === args[2]);
  return output({ pane_id: pane.pane_id, [verb === 'pin' ? 'pinned' : verb]: enabled }, pane);
}

export function createControls({ coreBackend, targetPane, spawnSpec }) {
  async function execute([verb, target, ...options], signal, machine) {
    if (!coreBackend) throw new BridgeError('runtime_unavailable', 'This control requires Herdr Core.');
    check(VERBS.includes(verb));
    if (verb === 'machines' || verb === 'health') {
      check(!options.length && (verb === 'health' || target === undefined));
      return machines(coreBackend, target, signal, machine);
    }
    if (['templates', 'history', 'attention'].includes(verb)) {
      check(target === undefined);
      if (verb === 'templates') {
        check(!machine || machine.id === 'local', 'Templates are listed on the bridge host only.');
        return templates(coreBackend, signal);
      }
      return inventory(coreBackend, verb, signal, machine);
    }
    const { pane, runtime, result } = await targetPane(target, signal, machine);
    if (result) return result;
    check(runtime === 'core', 'Choose a Core target from list.');
    const owner = { id: pane.machine_id, name: pane.machine_name };
    if (verb === 'children') {
      check(!options.length);
      return inventory(coreBackend, verb, signal, machine ?? (owner.id === 'local' ? undefined : owner), pane);
    }
    if (verb === 'child') {
      const spec = spawnSpec(['spawn', ...options], pane.machine_id !== 'local');
      // Core also resolves retained, finished IDs as explicit parents.
      if ((await inspect(coreBackend, pane, signal)).state !== 'live') {
        throw new BridgeError('target_finished', 'Choose a live parent from list. No child was started.');
      }
      return coreBackend.spawn(spec, signal, owner, pane.local_id);
    }
    if (verb === 'put') {
      check(options.length === 1 && typeof options[0] === 'string' && isAbsolute(options[0]) && !options[0].includes('\0'),
        'Use put <target> <absolute-file-path>.');
      const result = await request(coreBackend, ['put', pane.address, '--', options[0]], signal);
      valid(typeof result.path === 'string' && result.path && Number.isSafeInteger(result.bytes) && result.bytes >= 0);
      return output({ pane_id: pane.pane_id, path: result.path, bytes: result.bytes }, pane);
    }
    if (verb === 'steer' || verb === 'guarded-send') {
      check(options.length === (verb === 'steer' ? 1 : 2));
      return guardedSend(coreBackend, pane, verb === 'steer' ? 'working' : options[0], options.at(-1), signal);
    }
    return changeTerminal(coreBackend, pane, verb, options, signal);
  }
  return { execute };
}
