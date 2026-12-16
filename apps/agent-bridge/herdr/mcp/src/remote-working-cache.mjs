const REMOTE_WORKING_INSPECT_MS = 8000;

export function remoteWorkingCache() {
  const entries = new Map();
  return {
    recent(id) {
      const previous = entries.get(id);
      if (previous && Date.now() - previous.at < REMOTE_WORKING_INSPECT_MS) return previous;
    },
    note(job, turn, status) {
      if (job.machine_id === 'local') return;
      if (status !== 'working') {
        entries.delete(job.id);
        return;
      }
      entries.set(job.id, { at: Date.now(), turn });
      if (entries.size > 256) entries.delete(entries.keys().next().value);
    },
    delete(id) {
      entries.delete(id);
    },
  };
}
