import { CORE_ADDRESS, selectMachine } from './core-routing.mjs';
import { BridgeError, exceptionResult } from './errors.mjs';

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

function validate(body, allowed) {
  check(body && typeof body === 'object' && !Array.isArray(body));
  const limits = { target: 128, task: 16000, machine: 256, workspace: 4096, request: 80, id: 36 };
  for (const [key, value] of Object.entries(body)) {
    check(allowed.includes(key));
    if (key === 'offset') check(Number.isSafeInteger(value) && value >= 0);
    else check(typeof value === 'string' && value.trim() && !value.includes('\0') && value.length <= limits[key]);
  }
  if (body.request !== undefined) check(/^[a-zA-Z0-9_-]+$/.test(body.request));
}

async function targets(runner, body, signal) {
  validate(body, ['machine', 'workspace']);
  const result = await runner.directory(signal);
  if (result.code !== 'ok') throw new BridgeError(result.code);
  const { panes, machines } = JSON.parse(result.stdout);
  const machine = body.machine && selectMachine(machines, body.machine);
  return {
    machines: machine ? [machine] : machines,
    // Without a status report Core may use argv[0] as the agent name.
    targets: panes.filter(pane => pane.agent.trim() && pane.state === 'live' &&
      pane.agent_status.trim() && pane.agent_status !== 'unknown' &&
      (!machine || pane.machine_id === machine.id) && (!body.workspace || pane.cwd === body.workspace))
      .map(pane => ({ target: pane.pane_id, machine: pane.machine_name, machine_id: pane.machine_id,
        workspace: pane.cwd, status: pane.agent_status, runtime: pane.agent,
        capabilities: ['delegate', 'file_result'] })),
  };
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
  route('targets', read, (body, signal) => targets(runner, body, signal));
  route('delegate', delegate, (body, signal) => {
    validate(body, ['request', 'target', 'task', 'machine', 'workspace']);
    check(body.request && body.task && body.target?.startsWith('core:') && CORE_ADDRESS.test(body.target.slice(5)));
    return jobs.delegateOwned(body, signal);
  });
  route('result', read, (body, signal) => {
    validate(body, ['id', 'offset', 'request']);
    check(/^job-[a-f0-9]{32}$/.test(body.id));
    return jobs.resultOwned(body, signal);
  });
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
