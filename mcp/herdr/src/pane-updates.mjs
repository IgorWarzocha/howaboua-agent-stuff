import { InMemoryServerEventBus } from '@modelcontextprotocol/server';
import { directoryText, PANES_URI } from './directory.mjs';
import { createStream } from './watch-stream.mjs';

// One bounded Core observer per bridge, not per client or pane. Uses hc events
// when available (with a slow backstop) and falls back to polling for stubs.
export function createPaneUpdates({ runner, intervalMs = 2000, backstopMs = 30000 }) {
  const events = new InMemoryServerEventBus();
  const hasEvents = typeof runner.core?.events === 'function';
  let users = 0, generation = 0, controller, timer, debounce, pending, latest, observedAt = 0, closed = false;
  let dirty = false, sampling = false;

  const stream = hasEvents ? createStream(runner.core, () => {
    if (users === 0 || closed) return;
    if (sampling) { dirty = true; return; }
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      debounce = undefined;
      if (users > 0 && !closed && controller) pending = sample(generation, controller.signal);
    }, 200).unref();
  }) : undefined;

  function stop() {
    generation++;
    clearTimeout(timer);
    clearTimeout(debounce);
    timer = debounce = undefined;
    stream?.stop();
    controller?.abort();
    controller = undefined;
    pending = undefined;
    latest = undefined;
    observedAt = 0;
    dirty = sampling = false;
  }

  async function sample(epoch, signal) {
    sampling = true;
    dirty = false;
    clearTimeout(timer);
    timer = undefined;
    try {
      const text = directoryText(await runner.directory(signal));
      if (epoch !== generation || signal.aborted) return;
      const changed = latest !== undefined && text !== latest;
      latest = text;
      observedAt = Date.now();
      if (changed) events.publish({ kind: 'resource_updated', uri: PANES_URI });
    } finally {
      if (epoch === generation) sampling = false;
    }
    if (epoch !== generation || signal.aborted) return;
    if (dirty) {
      debounce = setTimeout(() => {
        debounce = undefined;
        if (epoch === generation && !signal.aborted) pending = sample(epoch, signal);
      }, 200).unref();
    } else {
      const waitMs = hasEvents ? backstopMs : intervalMs;
      timer = setTimeout(() => { pending = sample(epoch, signal); }, waitMs);
      timer.unref();
    }
  }

  const bus = {
    publish(event) { events.publish(event); },
    subscribe(listener) {
      if (closed) throw new Error('Pane observer closed');
      const unsubscribe = events.subscribe(listener);
      if (++users === 1) {
        controller = new AbortController();
        const epoch = ++generation;
        stream?.start();
        pending = sample(epoch, controller.signal);
      }
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        unsubscribe();
        if (--users === 0) stop();
      };
    },
  };

  return {
    bus,
    async read(signal) {
      signal?.throwIfAborted();
      const freshMs = hasEvents ? backstopMs : intervalMs * 2;
      if (users > 0 && latest !== undefined && !dirty && !debounce && Date.now() - observedAt <= freshMs) return latest;
      if (users > 0 && pending) {
        // A separate first read could finish older than the observer's baseline,
        // leaving the client stale with no change notification. Share that read.
        const epoch = generation;
        let abort;
        const cancelled = new Promise((_, reject) => {
          abort = () => reject(signal.reason);
          signal?.addEventListener('abort', abort, { once: true });
        });
        try { await Promise.race([pending, cancelled]); }
        finally { signal?.removeEventListener('abort', abort); }
        if (epoch === generation && latest !== undefined) return latest;
      }
      return directoryText(await runner.directory(signal));
    },
    close() { closed = true; stop(); },
  };
}
