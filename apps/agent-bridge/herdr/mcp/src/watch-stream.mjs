// hc sends a snapshot, JSON-RPC notifications and occasional replacement
// snapshots ("missed"). Treat them as invalidations. Never use an alias in an
// event as a permanent machine identity, or persist its document/label data.
const IGNORED_EVENTS = new Set(['doc', 'title', 'size', 'foreground']);

export function createStream(core, wake) {
  let session, retry, backoff = 1000;
  function start() {
    if (!core?.events || session || retry) return;
    const current = new AbortController();
    session = current;
    function lost() {
      if (session !== current) return;
      session = undefined;
      current.abort();
      retry = setTimeout(() => { retry = undefined; start(); }, backoff).unref();
      backoff = Math.min(60000, backoff * 2);
      wake({ full: true, invalidateCatalogue: true });
    }
    try {
      const child = core.events(current.signal);
      child.on('error', lost).once('close', lost);
      let line = '', overflow = false;
      child.stdout.on('error', lost).setEncoding('utf8').on('data', chunk => {
        if (session !== current) return;
        const parts = chunk.split('\n');
        for (const [index, part] of parts.entries()) {
          if (line.length + part.length > 131072) overflow = true;
          if (!overflow) line += part;
          if (index === parts.length - 1) break;
          if (overflow) wake({ full: true });
          else {
            try {
              const { method, params } = JSON.parse(line);
              if (method === 'heartbeat') backoff = 1000;
              else if (method === 'event') {
                const type = params?.type;
                if (!IGNORED_EVENTS.has(type)) {
                  const isMachine = Boolean(params?.machine) || (typeof type === 'string' && type.startsWith('machine'));
                  if (isMachine || typeof params?.terminal !== 'string' || !params.terminal) {
                    wake({ full: true, invalidateCatalogue: isMachine });
                  } else {
                    wake({ terminal: params.terminal, type });
                  }
                }
              } else {
                // snapshot, missed, or unknown notifications trigger a full reconciliation.
                wake({ full: true, invalidateCatalogue: true });
              }
            } catch { wake({ full: true }); }
          }
          line = '';
          overflow = false;
        }
      });
    } catch { lost(); }
  }
  function stop() {
    clearTimeout(retry);
    retry = undefined;
    const old = session;
    session = undefined;
    old?.abort();
    backoff = 1000;
  }
  return { start, stop, status: () => session ? 'streaming' : retry ? 'reconnecting' : 'off' };
}
