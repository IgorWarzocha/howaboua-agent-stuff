import { BridgeError } from './errors.mjs';
import { selectMachine } from './core-routing.mjs';

function data(result) {
  if (result.code !== 'ok') throw new BridgeError(result.code, result.next);
  return JSON.parse(result.stdout);
}

function member(pane) {
  let state = pane.agent_status ?? pane.status;
  if (pane.state === 'finished') state = pane.exit_code === 0 ? 'done' : 'error';
  if (!['done', 'blocked', 'error', 'idle', 'working'].includes(state)) state = 'unknown';
  return { id: pane.pane_id, state, turn: pane.completion_seq ?? null };
}

function group(panes) {
  const members = panes.map(member).sort((a, b) => a.id.localeCompare(b.id));
  const state = ['error', 'blocked', 'working', 'done', 'idle'].find(s => members.some(m => m.state === s));
  return { state: state ?? 'unknown', members };
}

// Share inventory reads only within one reconciliation pass. Exact Core get
// also covers retained exits, which are absent from ordinary list snapshots.
export function targets(ctx, signal, { preferDirectory = false } = {}) {
  let machines, app, directory;
  function loadDirectory() {
    return (directory ??= ctx.coreBackend.directory(signal).then(result => {
      const inventory = data(result);
      return { machines: inventory.machines, panes: new Map(inventory.panes.map(p => [p.pane_id, p])) };
    }));
  }
  async function read(kind, target, machine, adding = false) {
    if (kind === 'terminal') {
      if (preferDirectory && !adding && !machine && target.startsWith('core:') && ctx.coreBackend?.directory) {
        const inventory = await loadDirectory();
        const live = inventory.panes.get(target);
        if (live && live.state === 'live') {
          const owner = inventory.machines.find(m => m.id === live.machine_id);
          if (owner && owner.state !== 'connected') {
            return { target: live.pane_id, state: 'disconnected' };
          }
          return { target: live.pane_id, ...group([live]) };
        }
      }
      const args = [...(machine ? ['--machine', machine.id] : []), 'get', target];
      const pane = data(await ctx.execute(args, signal));
      if (['holder_lost', 'server_stop', 'host_shutdown', 'stopped_by_restart'].includes(pane.reason)) {
        return { target: pane.pane_id, state: 'disconnected' };
      }
      return { target: pane.pane_id, ...group([pane]) };
    }
    if (machine && kind !== 'workspace') throw new BridgeError('invalid_arguments');
    if (kind === 'job') {
      const job = ctx.jobs.get(target);
      if (!job) throw new BridgeError('invalid_arguments', 'Choose a job ID from jobs.');
      return { target, state: job.state };
    }
    if (kind === 'machine') {
      const rows = await (machines ??= ctx.coreBackend.catalogue(signal, { fresh: adding }));
      const row = adding ? selectMachine(rows, target) : rows.find(r => r.id === target);
      if (row?.id === 'local') throw new BridgeError('invalid_arguments', 'Choose a remote machine from machines.');
      return { target: row?.id ?? target, state: row?.state === 'connected' ? 'connected' : 'disconnected' };
    }
    if (kind !== 'workspace') throw new BridgeError('invalid_arguments');
    const space = adding ? await ctx.app.space(target, signal, machine)
      : (await (app ??= ctx.app.list(signal))).spaces.find(row => row.id === target);
    if (!space) throw new BridgeError('pane_not_found');
    const panes = space.tabs.flatMap(tab => tab.terminals);
    // App merges error into blocked and derives done from unread state.
    // Prefer actual Core status and turn, never infer exit from a slow list.
    const inventory = await loadDirectory();
    const owner = inventory.machines.find(m => m.id === space.machine_id);
    if (owner && owner.state !== 'connected') return { target: space.id, state: 'disconnected' };
    return { target: space.id, ...group(panes.map(p => inventory.panes.get(p.pane_id) ?? p)) };
  }
  return read;
}

export function transitions(previous, next) {
  if (next.state === 'disconnected') return previous.state === next.state ? [] : ['disconnected'];
  const events = new Set();
  if (previous.state === 'disconnected') events.add('recovered');
  const before = new Map(previous.members?.map(m => [m.id, m]));
  for (const { id, state, turn } of next.members ?? []) {
    const prior = before.get(id);
    const advanced = prior?.turn != null && turn > prior.turn;
    if (prior?.state === state && !advanced) continue;
    if (state === 'error') events.add('failed');
    else if (state === 'blocked') events.add('blocked');
    else if (state === 'done' || (state === 'idle' && (advanced || (turn == null && prior?.state === 'working')))) {
      events.add('completed');
    }
  }
  return [...events];
}
