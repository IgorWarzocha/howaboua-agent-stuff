import { BridgeError } from './errors.mjs';
import { corePane, LOCAL_MACHINE, selectMachine } from './core-routing.mjs';
import { string } from './app-actions.mjs';

export function requireData(valid) {
  if (!valid) throw new BridgeError('bridge_error', 'Inspect app status and app list before retrying. No action was retried.');
}

// App document IDs are prefixed with the current machine name, not its
// permanent ID. Only send native IDs from this snapshot back to the App.
export function stable(id, owner) {
  requireData(string(id));
  if (owner.id === 'local') {
    requireData(!id.includes('/'));
    return id;
  }
  const parts = id.split('/');
  requireData(parts.length === 2 && parts[0] === owner.name && string(parts[1]));
  return owner.id + '/' + parts[1];
}

export function snapshot(world, machines) {
  const nodes = new Map();
  function register(kind, native, owner, tab) {
    const id = stable(native, owner);
    requireData(!nodes.has(id));
    nodes.set(id, { kind, native, owner, tab });
    return id;
  }
  requireData(Array.isArray(world.spaces));
  for (const space of world.spaces) {
    requireData(space && Array.isArray(space.tabs) && (space.machine === null || string(space.machine)));
    const owner = space.machine === null ? LOCAL_MACHINE : selectMachine(machines, space.machine);
    requireData(space.machine === null || (owner !== LOCAL_MACHINE && owner.name === space.machine));
    space.machine_id = owner.id;
    space.id = register('space', space.id, owner);
    for (const tab of space.tabs) {
      requireData(tab && Array.isArray(tab.terminals));
      tab.id = register('tab', tab.id, owner);
      for (const term of tab.terminals) {
        requireData(term && Array.isArray(term.sub_agents));
        term.pane = register('pane', term.pane, owner, tab.id);
        term.pane_id = corePane(term.terminal, machines).pane_id;
        term.sub_agents = term.sub_agents.map(address => corePane(address, machines).pane_id);
      }
    }
  }

  function node(kind, id, machine) {
    const found = nodes.get(id);
    if (!found || found.kind !== kind) throw new BridgeError('pane_not_found', 'Choose a current ' + kind + ' ID from app list.');
    if (machine && machine.id !== found.owner.id) throw new BridgeError('invalid_arguments', 'The App target belongs to another machine.');
    return found;
  }

  function space(selector, machine) {
    const exact = world.spaces.find(row => row.id === selector);
    if (exact) {
      node('space', selector, machine);
      return exact;
    }
    // An expired workspace watch must not drift to a newly named space.
    const matches = /^(?:[a-f0-9]{32}\/)?sp[a-f0-9]{32}$/.test(selector) ? [] :
      world.spaces.filter(row => row.name === selector && (!machine || machine.id === row.machine_id));
    if (matches.length > 1) throw new BridgeError('ambiguous_target', 'Choose a workspace ID from app list.');
    if (!matches.length) throw new BridgeError('pane_not_found', 'Choose a workspace ID or exact name from app list.');
    return matches[0];
  }
  return { world, node, space };
}
