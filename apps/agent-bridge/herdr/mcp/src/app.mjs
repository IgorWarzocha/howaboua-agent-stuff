import { BridgeError, commandResult } from './errors.mjs';
import { corePane, LOCAL_MACHINE, requireConnected } from './core-routing.mjs';
import { actionArgs, check, string } from './app-actions.mjs';
import { requireData, snapshot, stable } from './app-directory.mjs';

export const VERBS = ['app'];
export const GUIDE = `app status | app list | app ACTION '<JSON object>' (running Herdr App only; never starts it)
Use workspace (space), tab and pane IDs from app list; terminal means a core: pane_id. --machine scopes list and checks targets.
app space.new '{"name":"Review","tab":"Tests","folder":"/repo","argv":["pi"]}' (new workspace on selected machine, default local)
app tab.new '{"space":"SPACE","name":"Review","argv":["pi"],"task":"Review tests"}' (space ID or unique exact name)
Both accept folder, argv, task and focus (default false). Launch is not readiness. Use Core spawn for hidden work.
space.select/tab.select/tab.settle/tab.unsettle {id}; space/tab.rename {id,name} or .move {id,index}; pane.focus/zoom {pane}, pane.rename {pane,name}, pane.resize {pane,direction,px}, pane.swap {pane,target}, pane.split {pane,direction:right|down,focus:true,argv?}.
agent.focus/terminal.peek/terminal.park {terminal} (park removes a pane and disables keep); terminal.pin {terminal,pinned}.
layout.switch {name}, layout.show/hide/toggle {id}, layout.resize {id,px}, layout.select {stack,child}. Only change the visible window when requested.`;

function ok(value) {
  const stdout = JSON.stringify(value);
  if (Buffer.byteLength(stdout) > 131072) throw new BridgeError('truncated');
  return { code: 'ok', exit_code: 0, stdout, stderr: '' };
}

export function createApp({ appRunner, coreBackend, targetPane }) {
  async function call(args, signal, options) {
    if (!appRunner) throw new BridgeError('runtime_unavailable', 'Configure the optional Herdr App CLI and its running window.');
    let result;
    try { result = commandResult(await appRunner.run(args, signal, options)); }
    catch (error) {
      if (!['ENOENT', 'EACCES', 'ENOEXEC', 'EPERM'].includes(error?.code)) throw error;
      throw new BridgeError('runtime_unavailable', 'Check HERDR_MCP_APP_BINARY and the service PATH. Core does not need the App.');
    }
    if (result.code !== 'ok') throw new BridgeError(result.code,
      result.code === 'command_failed' ? 'Check the running Herdr App window and app list before retrying. No fallback was attempted.' : result.next);
    let data;
    try { data = JSON.parse(result.stdout); } catch { /* Reject below. */ }
    requireData(data && typeof data === 'object' && !Array.isArray(data) && !Object.hasOwn(data, 'error'));
    return data;
  }

  async function directory(signal) {
    const world = await call(['ls'], signal);
    requireData(Array.isArray(world.spaces));
    // A local space can contain a remote terminal or a remote child.
    const remote = world.spaces.some(row => row?.machine != null || row?.tabs?.some(tab =>
      tab.terminals?.some(term => term.terminal?.includes('/') || term.sub_agents?.some(id => id.includes('/')))));
    return snapshot(world, remote ? await coreBackend.catalogue(signal) : []);
  }

  async function list(signal) { return (await directory(signal)).world; }
  async function space(selector, signal, machine) { return (await directory(signal)).space(selector, machine); }

  async function change(action, args, signal, machine) {
    // The App itself allows 45 seconds for a launch, including folder fallback.
    const creating = ['space.new', 'tab.new', 'pane.split'].includes(action);
    const perform = () => call(['do', action, JSON.stringify(args)], signal, creating ? { timeoutMs: 50000 } : undefined);
    if (action.startsWith('layout.')) {
      check(!machine, 'Layouts belong to the whole window. Omit --machine.');
      const result = await perform();
      // The App silently ignores a switch to a nonexistent layout.
      if (action === 'layout.switch') {
        const status = await call(['status'], signal);
        if (status.layout !== args.name) throw new BridgeError('command_failed', 'The requested layout is not active. Check app status.');
        return status;
      }
      return result;
    }

    if (args.terminal) {
      check(args.terminal.startsWith('core:'), 'Use a permanent core: pane_id for terminal.');
      const target = await targetPane(args.terminal, signal, machine);
      if (target.result) throw new BridgeError(target.result.code, target.result.next);
      const pane = target.pane;
      args.terminal = pane.machine_id === 'local' ? pane.local_id : pane.machine_name + '/' + pane.local_id;
    }

    let owner = machine ?? LOCAL_MACHINE;
    if (action === 'space.new') {
      args.machine = owner.id === 'local' ? '' : owner.name;
    } else if (args.space || args.id || args.pane) {
      const view = await directory(signal);
      const key = args.space ? 'space' : args.id ? 'id' : 'pane';
      const kind = key === 'id' ? action.split('.')[0] : key;
      const id = kind === 'space' ? view.space(args[key], machine).id : args[key];
      const node = view.node(kind, id, machine);
      owner = node.owner;
      args[key] = node.native;
      if (args.target) {
        const other = view.node('pane', args.target, owner);
        check(other.tab === node.tab && other.native !== node.native, 'Swap two different panes in one tab.');
        args.target = other.native;
      }
    }
    if (creating) requireConnected(owner);
    const result = await perform();
    if (!creating) return result;

    // Launch replies contain space+tab OR pane, never all three. Trust only
    // returned identities; do not infer placement from the active selection.
    const terminal = corePane(result.terminal, [owner]);
    requireData(terminal.machine_id === owner.id);
    const placement = action === 'pane.split' ? { pane: stable(result.pane, owner) } :
      { space: stable(result.space, owner), tab: stable(result.tab, owner) };
    requireData(action !== 'tab.new' || result.space === args.space);
    return { ...placement, terminal: result.terminal, pane_id: terminal.pane_id };
  }

  async function launch(spec, signal, machine) {
    const args = actionArgs('tab.new', JSON.stringify(spec));
    check(!args.focus);
    return change('tab.new', args, signal, machine);
  }

  async function execute(args, signal, machine) {
    const [, action, raw] = args;
    if (action === 'status') {
      check(args.length === 2 && !machine, 'Use app status without a machine selector for the whole window.');
      return ok(await call(['status'], signal));
    }
    if (action === 'list') {
      check(args.length === 2);
      const world = await list(signal);
      return ok(machine ? { spaces: world.spaces.filter(row => row.machine_id === machine.id) } : world);
    }
    check(args.length === 3 && string(action), 'Use app status, app list or app ACTION with one JSON object.');
    return ok(await change(action, actionArgs(action, raw), signal, machine));
  }

  return { execute, list, space, launch };
}
