import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

// A watch cursor and its activity must survive (or roll back) together.
// A job may also replay its notification after a crash, with the same key.
export function openWatches(cfg) {
  const relay = Boolean(cfg.eventsURL && cfg.eventsToken);
  const db = new DatabaseSync(join(cfg.herdrState, 'watches.sqlite'));
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS watches(id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS activity(
      seq INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT UNIQUE NOT NULL,
      id TEXT NOT NULL, outcome TEXT NOT NULL, at TEXT NOT NULL, delivery TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS outbox ON activity(delivery, seq);
    CREATE INDEX IF NOT EXISTS activity_id_seq ON activity(id, seq DESC);
  `);
  const allStmt = db.prepare('SELECT data FROM watches');
  const saveWatchStmt = db.prepare('INSERT OR REPLACE INTO watches VALUES (?,?)');
  const recordStmt = db.prepare(`INSERT INTO activity(key,id,outcome,at,delivery) VALUES (?,?,?,?,?)
      ON CONFLICT(key) DO NOTHING`);
  const historyAllStmt = db.prepare(`SELECT seq,id,outcome,at,delivery FROM activity
      WHERE seq<? ORDER BY seq DESC LIMIT 50`);
  const historyByIdStmt = db.prepare(`SELECT seq,id,outcome,at,delivery FROM activity
      WHERE id=? AND seq<? ORDER BY seq DESC LIMIT 50`);
  const mutePendingStmt = db.prepare("UPDATE activity SET delivery='local' WHERE id=? AND delivery='pending'");
  const removeStmt = db.prepare('DELETE FROM watches WHERE id=?');
  const pendingStmt = db.prepare("SELECT count(*) AS n FROM activity WHERE delivery='pending'");
  const nextStmt = db.prepare("SELECT key,id,outcome FROM activity WHERE delivery='pending' ORDER BY seq LIMIT 1");
  const deliveredStmt = db.prepare("UPDATE activity SET delivery='delivered' WHERE key=?");

  const all = () => allStmt.all().map(row => JSON.parse(row.data));
  function save(watch, outcomes = []) {
    db.exec('BEGIN IMMEDIATE');
    try {
      saveWatchStmt.run(watch.id, JSON.stringify(watch));
      for (const outcome of outcomes) record({ id: watch.id, outcome, key: randomUUID() });
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function record({ id, key, outcome }, forward = true) {
    recordStmt.run(key, id, outcome, new Date().toISOString(), relay && forward ? 'pending' : 'local');
  }
  function history(id, before) {
    return id === null ? historyAllStmt.all(before) : historyByIdStmt.all(id, before);
  }
  return {
    relay, all, save, record, history,
    mutePending: id => mutePendingStmt.run(id),
    remove: id => removeStmt.run(id),
    pending: () => pendingStmt.get().n,
    next: () => nextStmt.get(),
    delivered: key => deliveredStmt.run(key),
    close: () => db.close(),
  };
}

export function createDelivery(cfg, store, signal) {
  let busy = false, timer, retry = 1000;
  async function drain() {
    if (!store.relay || busy || timer || signal.aborted) return;
    busy = true;
    try {
      while (!signal.aborted) {
        const item = store.next();
        if (!item) return;
        const { key, id, outcome } = item;
        const response = await fetch(cfg.eventsURL, {
          method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
          headers: { authorization: 'Bearer ' + cfg.eventsToken, 'content-type': 'application/json', 'idempotency-key': key },
          body: JSON.stringify({ id, outcome }),
        });
        await response.body?.cancel();
        if (signal.aborted) return;
        if (!response.ok) throw new Error('Relay did not accept the event');
        store.delivered(key);
        retry = 1000;
      }
    } catch {
      if (!signal.aborted) {
        timer = setTimeout(() => { timer = undefined; void drain(); }, retry).unref();
        retry = Math.min(60000, retry * 2);
      }
    } finally { busy = false; }
  }
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  return drain;
}
