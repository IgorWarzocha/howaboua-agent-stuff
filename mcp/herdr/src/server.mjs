import { createServer } from 'node:http';
import { lstat, mkdir, readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, posix, win32 } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRunner, DEFAULT_WAIT_MAX_MS } from './bridge.mjs';
import { createHandler } from './http.mjs';
import { gatewayCredentials } from './agent-gateway.mjs';
import { createRuntimes } from './runtimes.mjs';
import { createOAuth } from './oauth.mjs';

export function config(env = process.env, platform = process.platform) {
  const win = platform === 'win32';
  const { join, isAbsolute, basename } = win ? win32 : posix;
  const home = (win ? env.USERPROFILE ?? env.HOME : env.HOME) ?? homedir();
  const xdg = env.XDG_CONFIG_HOME ?? (win
    ? (env.APPDATA ?? (env.USERPROFILE ? join(home, 'AppData', 'Roaming') : join(home, '.config')))
    : join(home, '.config'));
  const waitMaxMs = Number(env.HERDR_MCP_WAIT_MAX ?? DEFAULT_WAIT_MAX_MS);
  if (!Number.isSafeInteger(waitMaxMs) || waitMaxMs < 1 || waitMaxMs > 2147481647) {
    throw new Error('HERDR_MCP_WAIT_MAX must be a positive integer in milliseconds, at most 2147481647');
  }
  const appSocket = env.HERDR_MCP_APP_SOCKET;
  if (appSocket !== undefined && (!isAbsolute(appSocket) || basename(appSocket) !== 'herdr-app.sock')) {
    throw new Error('HERDR_MCP_APP_SOCKET must name an absolute herdr-app.sock path');
  }
  const watchPollMs = Number(env.HERDR_MCP_WATCH_POLL_MS ?? 30000);
  if (!Number.isSafeInteger(watchPollMs) || watchPollMs < 1000 || watchPollMs > 2147483647) {
    throw new Error('HERDR_MCP_WATCH_POLL_MS must be an integer between 1000 and 2147483647');
  }
  const eventsURL = env.HERDR_MCP_EVENTS_URL, eventsToken = env.HERDR_EVENTS_TOKEN;
  if (eventsURL || eventsToken) {
    if (!/^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/ingest$/.test(eventsURL) ||
        Number(new URL(eventsURL).port) > 65535 || !/^[!-~]{32,}$/.test(eventsToken ?? '')) {
      throw new Error('Set both HERDR_MCP_EVENTS_URL (http://127.0.0.1:PORT/ingest) and a separate HERDR_EVENTS_TOKEN of at least 32 characters');
    }
  }
  const gateway = gatewayCredentials(env, eventsToken);
  const enabled = env.HERDR_MCP_ENABLED ?? '1';
  if (!['0', '1'].includes(enabled)) throw new Error('HERDR_MCP_ENABLED must be 0 or 1');
  if (enabled === '0' && !gateway) throw new Error('Gateway-only mode requires HERDR_MCP_READ_TOKEN and HERDR_MCP_DELEGATE_TOKEN');
  if (enabled === '1' && env.HERDR_MCP_TOKEN !== undefined) {
    const token = validateToken(env.HERDR_MCP_TOKEN);
    if ([gateway?.read, gateway?.delegate, eventsToken].includes(token)) {
      throw new Error('Use a separate MCP bearer token, not a gateway or notification key.');
    }
  }
  const coreSession = env.HERDR_MCP_CORE_SESSION ?? 'default';
  // Terminal IDs are scoped to one runtime session, not globally unique.
  const scope = createHash('sha256').update(JSON.stringify([coreSession, env.HERDR_MCP_CORE_SOCKET, xdg])).digest('hex').slice(0, 24);
  const stateRoot = env.HERDR_MCP_STATE_DIR ?? join(env.XDG_STATE_HOME ?? (win ? xdg : join(home, '.local', 'state')), 'herdr-mcp');
  if (!isAbsolute(stateRoot)) throw new Error('HERDR_MCP_STATE_DIR must be an absolute path');
  return {
    home,
    herdrState: join(stateRoot, scope), watchPollMs, eventsURL, eventsToken,
    gateway, mcpEnabled: enabled === '1',
    appBinary: env.HERDR_MCP_APP_BINARY ?? 'herdr-app', appSocket,
    tokenFile: env.HERDR_MCP_TOKEN_FILE ?? join(xdg, 'herdr-mcp', 'token'),
    coreBinary: env.HERDR_MCP_CORE_BINARY ?? 'hc',
    coreSocket: env.HERDR_MCP_CORE_SOCKET,
    coreSession,
    configHome: env.XDG_CONFIG_HOME,
    stateHome: env.XDG_STATE_HOME,
    runtimeDir: env.XDG_RUNTIME_DIR,
    host: env.HERDR_MCP_HOST ?? '127.0.0.1',
    port: Number(env.PORT ?? env.HERDR_MCP_PORT ?? 8792),
    path: env.PATH ?? (win ? (env.Path ?? '') : '/usr/local/bin:/usr/bin:/bin'),
    origins: (env.HERDR_MCP_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean),
    oauthResource: env.HERDR_MCP_PUBLIC_URL,
    oauthStateFile: env.HERDR_MCP_OAUTH_STATE_FILE ?? join(xdg, 'herdr-mcp', 'oauth.json'),
    oauthClientId: env.HERDR_MCP_OAUTH_CLIENT_ID ?? 'herdr-chatgpt',
    oauthRedirectUris: (env.HERDR_MCP_OAUTH_REDIRECT_URIS ?? 'https://chatgpt.com/connector_platform_oauth_redirect').split(',').map(s => s.trim()).filter(Boolean),
    protocolLog: env.HERDR_MCP_PROTOCOL_LOG === '1',
    waitMaxMs,
  };
}

export function localMcpUrl({ host, port }) {
  return `http://${host.includes(':') ? `[${host}]` : host}:${port}/mcp`;
}

export function checkCoreVersion(text) {
  const match = /^hc (\d+)\.(\d+)\.(\d+)(?:\s|$)/.exec(text.trim());
  if (!match || (Number(match[1]) === 0 && (Number(match[2]) < 1 ||
      (Number(match[2]) === 1 && Number(match[3]) < 23)))) {
    throw new Error('Current herdr-core is required (hc 0.1.23 or newer). Check HERDR_MCP_CORE_BINARY and PATH.');
  }
  return text.trim();
}

// Core is the only required executable. Probe App only on an App request.
export async function installedRuntimes(cfg, { service = false } = {}) {
  const budget = { active: 0 };
  const core = createRunner({ ...cfg, binary: cfg.coreBinary, runtime: 'core', budget });
  try {
    const version = await core.run(['--version'], undefined, { timeoutMs: 5000 });
    if (version.exit_code !== 0 || version.timed_out || version.truncated) {
      throw new Error('Cannot verify hc. Check HERDR_MCP_CORE_BINARY and PATH.');
    }
    checkCoreVersion(version.stdout);
    const appRunner = createRunner({ ...cfg, binary: cfg.appBinary, runtime: 'app', budget });
    return createRuntimes({ core, appRunner, cfg: service ? cfg : {} });
  } catch (error) {
    core.stop();
    if (error.code === 'ENOENT') throw new Error('Install herdr-core or set HERDR_MCP_CORE_BINARY.');
    throw error;
  }
}

export async function readToken(tokenFile, platform = process.platform, uid = process.getuid?.()) {
  const tokenStat = await stat(tokenFile);
  // POSIX only: Windows has no mode bits/uid; keep the token inside your user profile (NTFS ACLs).
  if (!tokenStat.isFile()) throw new Error('Token must be a regular file');
  if (platform !== 'win32' && (tokenStat.mode & 0o077 || tokenStat.uid !== uid)) throw new Error(`Token file ${tokenFile} must be owned by the service user with mode 0600 (chmod 600)`);
  return validateToken((await readFile(tokenFile, 'utf8')).trim());
}

function validateToken(token) {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('Token must be 64 hex chars; generate with: herdr-mcp token');
  return token;
}

export async function configuredToken(cfg) {
  if (!cfg.mcpEnabled) throw new Error('Full MCP is disabled');
  const direct = process.env.HERDR_MCP_TOKEN;
  return direct === undefined ? readToken(cfg.tokenFile) : validateToken(direct);
}

export async function main() {
  const cfg = config();
  const { host, port, origins, waitMaxMs } = cfg;
  if (cfg.coreSocket && !isAbsolute(cfg.coreSocket)) throw new Error('HERDR_MCP_CORE_SOCKET must be an absolute path');
  const token = cfg.mcpEnabled ? await configuredToken(cfg) : undefined;
  if (token && cfg.eventsToken === token) throw new Error('Use a separate notification key, not the MCP bearer token.');
  await mkdir(cfg.herdrState, { recursive: true, mode: 0o700 });
  const state = await lstat(cfg.herdrState);
  if (!state.isDirectory() || (process.platform !== 'win32' && (state.uid !== process.getuid() || state.mode & 0o077))) {
    throw new Error('Herdr MCP state must be a private directory owned by the service user');
  }
  const oauth = cfg.mcpEnabled && cfg.oauthResource ? await createOAuth({ resource: cfg.oauthResource, stateFile: cfg.oauthStateFile,
    clientId: cfg.oauthClientId, redirectUris: cfg.oauthRedirectUris }) : undefined;
  const runner = await installedRuntimes(cfg, { service: true });
  const handler = createHandler({ token, runner, origins, waitMaxMs, oauth, gateway: cfg.gateway, protocolLog: cfg.protocolLog });
  const http = createServer(handler);
  http.requestTimeout = 15000;
  http.headersTimeout = 10000;
  http.maxConnections = 64;
  http.listen(port, host, () => {
    runner.start();
    if (cfg.mcpEnabled) console.log(`herdr-mcp listening on ${localMcpUrl(cfg)} (${oauth ? 'OAuth or bearer' : 'bearer'} auth required)`);
    else console.log(`Herdr agent gateway listening on ${localMcpUrl(cfg)}/agents`);
  });
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
    http.close();
    void handler.close().finally(() => { runner.stop(); http.closeAllConnections(); });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
