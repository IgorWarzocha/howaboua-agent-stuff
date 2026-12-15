import { randomUUID } from 'node:crypto';
import { isAbsolute, win32 } from 'node:path';
import { CORE_ADDRESS, LOCAL_MACHINE, selectMachine } from './core-routing.mjs';
import { BridgeError, exceptionResult } from './errors.mjs';

const GATEWAY_SPAWN_LABEL = 'herdr.spawned_by';
const JOB_STATES = new Set(['active', 'queued', 'completed', 'failed', 'stopped', 'all']);
const READ_SOURCES = new Set(['recent', 'visible']);

export function gatewayCredentials(env, eventsToken) {
  const read = env.HERDR_MCP_READ_TOKEN, delegate = env.HERDR_MCP_DELEGATE_TOKEN;
  if (read === undefined && delegate === undefined) return;
  if (![read, delegate].every(value => /^[!-~]{32,}$/.test(value ?? '')) ||
      read === delegate || read === eventsToken || delegate === eventsToken) {
    throw new Error('Set HERDR_MCP_READ_TOKEN and HERDR_MCP_DELEGATE_TOKEN to distinct keys of at least 32 printable ASCII characters, separate from notification authority.');
  }
  return { read, delegate };
}

function check(condition) {
  if (!condition) throw new BridgeError('invalid_arguments');
}

function coreTarget(value) {
  check(typeof value === 'string' && value.startsWith('core:') && CORE_ADDRESS.test(value.slice(5)));
  return value;
}

function validate(body, allowed) {
  check(body && typeof body === 'object' && !Array.isArray(body));
  const limits = {
    target: 128, task: 16000, machine: 256, workspace: 4096, topic: 4,
    request: 80, id: 36, state: 16, source: 16, program: 256, name: 32,
  };
  const booleans = new Set(['include_all', 'interrupt', 'keep', 'enabled']);
  for (const [key, value] of Object.entries(body)) {
    check(allowed.includes(key));
    if (key === 'offset') check(Number.isSafeInteger(value) && value >= 0);
    else if (key === 'lines') check(Number.isSafeInteger(value) && value >= 1 && value <= 200);
    else if (booleans.has(key)) check(typeof value === 'boolean');
    else if (key === 'args') {
      check(Array.isArray(value) && value.length <= 32 &&
        value.every(item => typeof item === 'string' && !item.includes('\0') && item.length <= 4096));
    } else check(typeof value === 'string' && value.trim() && !value.includes('\0') && value.length <= limits[key]);
  }
  if (body.request !== undefined) check(/^[a-zA-Z0-9_-]+$/.test(body.request));
  if (body.id !== undefined) check(/^job-[a-f0-9]{32}$/.test(body.id));
  if (body.target !== undefined) coreTarget(body.target);
  if (body.state !== undefined) check(JOB_STATES.has(body.state));
  if (body.source !== undefined) check(READ_SOURCES.has(body.source));
  if (body.name !== undefined) check(/^[a-z0-9_-]{1,32}$/.test(body.name));
}

async function targets(runner, jobs, body, signal) {
  validate(body, ['machine', 'workspace', 'include_all']);
  const result = await runner.directory(signal);
  if (result.code !== 'ok') throw new BridgeError(result.code);
  const { panes, machines } = JSON.parse(result.stdout);
  const machine = body.machine && selectMachine(machines, body.machine);
  const depths = jobs.queueDepths?.() ?? new Map();
  const includeAll = body.include_all === true;
  return {
    machines: machine ? [machine] : machines,
    // Without a status report Core may use argv[0] as the agent name.
    targets: panes.filter(pane => {
      if (pane.state !== 'live') return false;
      if (machine && pane.machine_id !== machine.id) return false;
      if (body.workspace && pane.cwd !== body.workspace) return false;
      const isAgent = Boolean(pane.agent.trim() && pane.agent_status.trim() && pane.agent_status !== 'unknown');
      return includeAll || isAgent;
    }).map(pane => {
      const isAgent = Boolean(pane.agent.trim() && pane.agent_status.trim() && pane.agent_status !== 'unknown');
      return {
        target: pane.pane_id,
        machine: pane.machine_name,
        machine_id: pane.machine_id,
        workspace: pane.cwd,
        status: pane.agent_status,
        runtime: pane.agent,
        ...(pane.name ? { name: pane.name } : {}),
        ...(pane.tab_label ? { where: pane.tab_label } : {}),
        ...(pane.workspace_id ? { workspace_id: pane.workspace_id } : {}),
        ...(pane.tab_id ? { tab_id: pane.tab_id } : {}),
        queue_depth: depths.get(pane.pane_id) ?? 0,
        capabilities: isAgent ? ['read', 'delegate'] : ['read'],
      };
    }),
  };
}

async function readTerminal(runner, body, signal) {
  validate(body, ['target', 'lines', 'source']);
  coreTarget(body.target);
  const lines = body.lines ?? 80;
  const source = body.source ?? 'recent';
  const pane = await runner.coreBackend.pane(body.target.slice(5), signal);
  const result = await runner.coreBackend.execute(
    'read',
    pane,
    ['--lines', String(lines), '--source', source === 'visible' ? 'visible' : 'recent-unwrapped'],
    signal,
  );
  if (result.code !== 'ok') throw new BridgeError(result.code, result.next);
  return {
    target: pane.pane_id,
    source,
    text: result.stdout,
    truncated: result.truncated === true,
  };
}

async function spawnAgent(runner, body, signal) {
  validate(body, ['program', 'args', 'workspace', 'machine', 'name', 'keep']);
  check(body.program && body.workspace);
  const args = body.args ?? [];
  check(!body.program.startsWith('-'));
  if (!args.length && /[\s;|&<>$`*?(){}~'"]/.test(body.program)) {
    throw new BridgeError('invalid_arguments');
  }
  const selected = body.machine ? await runner.coreBackend.machine(body.machine, signal) : LOCAL_MACHINE;
  const remote = selected.id !== 'local';
  check(isAbsolute(body.workspace) || (remote && win32.isAbsolute(body.workspace)));
  const spec = {
    argv: [body.program, ...args],
    cwd: body.workspace,
    ...(body.name !== undefined ? { name: body.name } : {}),
    ...(body.keep !== undefined ? { keep: body.keep } : {}),
  };
  const directory = await runner.coreBackend.directory(signal, selected);
  if (directory.code !== 'ok') throw new BridgeError(directory.code, directory.next);
  const spaces = new Set(JSON.parse(directory.stdout).panes
    .filter(pane => pane.state === 'live' && pane.cwd === spec.cwd && pane.workspace_id)
    .map(pane => pane.workspace_id));
  const workspaceId = spaces.size === 1 ? spaces.values().next().value : `sp${randomUUID().replaceAll('-', '')}`;
  const tabId = `tb${randomUUID().replaceAll('-', '')}`;
  const result = await runner.coreBackend.spawn(spec, signal, selected, undefined, {
    [GATEWAY_SPAWN_LABEL]: 'gateway', 'herdr.space': workspaceId, 'herdr.tab': tabId,
  });
  if (result.code !== 'ok') throw new BridgeError(result.code, result.next);
  const pane = JSON.parse(result.stdout);
  return {
    target: pane.pane_id,
    machine: pane.machine_name,
    machine_id: pane.machine_id,
    workspace: pane.cwd,
    workspace_id: workspaceId,
    tab_id: tabId,
    status: pane.agent_status,
    runtime: pane.agent,
    ...(pane.name ? { name: pane.name } : {}),
    spawned_by: 'gateway',
    ...(pane.first_message !== undefined ? { first_message: pane.first_message } : {}),
  };
}

async function closeAgent(runner, body, signal) {
  validate(body, ['target']);
  coreTarget(body.target);
  const pane = await runner.coreBackend.pane(body.target.slice(5), signal);
  const inspected = await runner.coreBackend.call(['get', pane.address], signal);
  if (inspected.code !== 'ok') throw new BridgeError(inspected.code, inspected.next);
  const record = JSON.parse(inspected.stdout);
  if (record?.labels?.[GATEWAY_SPAWN_LABEL] !== 'gateway') {
    throw new BridgeError('invalid_arguments');
  }
  if (record.state !== 'live') {
    return { target: pane.pane_id, closed: true, already_finished: true };
  }
  const closed = await runner.coreBackend.execute('close', pane, [], signal);
  if (closed.code !== 'ok') throw new BridgeError(closed.code, closed.next);
  return { target: pane.pane_id, closed: true };
}

export function gatewayRoutes(runner, credentials, token) {
  const routes = new Map();
  if (!credentials) return routes;
  const { read, delegate } = credentials;
  if (read === token || delegate === token) throw new Error('Use separate agent gateway keys, not the MCP bearer token.');
  const jobs = runner.operations.get('delegate');
  function route(name, key, run) {
    routes.set('/mcp/agents/' + name, { expected: Buffer.from('Bearer ' + key), run });
  }
  route('skill', read, async (body, signal) => {
    validate(body, ['topic']);
    const result = await runner.readSkill(body.topic, signal);
    if (result.code !== 'ok') throw new BridgeError(result.code);
    return { text: result.stdout };
  });
  route('targets', read, (body, signal) => targets(runner, jobs, body, signal));
  route('read', read, (body, signal) => readTerminal(runner, body, signal));
  route('jobs', read, body => {
    validate(body, ['state', 'target', 'request', 'offset']);
    return jobs.listOwned(body);
  });
  route('result', read, (body, signal) => {
    validate(body, ['id', 'offset', 'request']);
    check(body.id !== undefined || body.request !== undefined);
    return jobs.resultOwned(body, signal);
  });
  route('conversation', read, (body, signal) => {
    validate(body, ['id', 'offset', 'request']);
    check(body.id !== undefined || body.request !== undefined);
    return jobs.conversationOwned(body, signal);
  });
  route('watch', delegate, body => {
    validate(body, ['id', 'request', 'enabled']);
    check((body.id !== undefined || body.request !== undefined) && body.enabled !== undefined);
    return jobs.watchOwned(body);
  });
  route('delegate', delegate, (body, signal) => {
    validate(body, ['request', 'target', 'task', 'machine', 'workspace']);
    check(body.request && body.task && body.target);
    return jobs.delegateOwned(body, signal);
  });
  route('cancel', delegate, (body, signal) => {
    validate(body, ['id', 'request', 'interrupt']);
    check(body.id !== undefined || body.request !== undefined);
    return jobs.cancelOwned(body, signal);
  });
  route('spawn', delegate, (body, signal) => spawnAgent(runner, body, signal));
  route('close', delegate, (body, signal) => closeAgent(runner, body, signal));
  return routes;
}

export async function serveGateway(route, body, res) {
  const controller = new AbortController();
  res.once('close', () => controller.abort());
  res.setHeader('Content-Type', 'application/json');
  try {
    const result = await route.run(body, controller.signal);
    res.end(JSON.stringify(result));
  } catch (error) {
    const { code } = exceptionResult(error);
    res.writeHead(code === 'bridge_error' ? 500 : 400).end(JSON.stringify({ error: code }));
  }
}
