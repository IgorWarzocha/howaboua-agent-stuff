import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { BridgeError } from './errors.mjs';

const settled = new Set(['completed', 'failed', 'stopped']);
export const tracking = job => !settled.has(job.state);
const outcomes = { completed: 'completed', failed: 'failed', blocked: 'blocked', uncertain: 'blocked' };

export function openJobs(ctx) {
  const db = new DatabaseSync(join(ctx.cfg.herdrState, 'jobs.sqlite'));
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY, request TEXT NOT NULL, fingerprint TEXT NOT NULL,
      pane TEXT NOT NULL, active INTEGER NOT NULL, pending INTEGER NOT NULL,
      data TEXT NOT NULL, owner TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS requests ON jobs(request);
    CREATE UNIQUE INDEX IF NOT EXISTS reservations ON jobs(pane) WHERE active=1;
    CREATE INDEX IF NOT EXISTS tracking ON jobs(active,pending);
    CREATE INDEX IF NOT EXISTS jobs_pane_active ON jobs(pane, active) WHERE active IN (1, 2);
    CREATE TABLE IF NOT EXISTS agent_results (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  `);
  const cols = new Set(db.prepare('PRAGMA table_info(jobs)').all().map(row => row.name));
  if (!cols.has('owner') || !cols.has('state')) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const lockedCols = new Set(db.prepare('PRAGMA table_info(jobs)').all().map(row => row.name));
      let migrated = false;
      if (!lockedCols.has('owner')) {
        db.exec("ALTER TABLE jobs ADD COLUMN owner TEXT NOT NULL DEFAULT ''");
        migrated = true;
      }
      if (!lockedCols.has('state')) {
        db.exec("ALTER TABLE jobs ADD COLUMN state TEXT NOT NULL DEFAULT ''");
        migrated = true;
      }
      if (migrated) {
        db.exec(`UPDATE jobs SET
          owner = COALESCE(json_extract(data, '$.owner'), ''),
          state = COALESCE(json_extract(data, '$.state'), '')`);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS jobs_owner_state_pane ON jobs(owner, state, pane);
    CREATE INDEX IF NOT EXISTS jobs_owner_active ON jobs(owner, active);
  `);

  const getStmt = db.prepare('SELECT data FROM jobs WHERE id=?');
  const existingStmt = db.prepare('SELECT data,fingerprint FROM jobs WHERE request=? ORDER BY rowid');
  const paneActiveStmt = db.prepare('SELECT id FROM jobs WHERE pane=? AND active IN (1, 2) LIMIT 1');
  const insertJobStmt = db.prepare(
    'INSERT INTO jobs(id, request, fingerprint, pane, active, pending, data, owner, state) VALUES(?,?,?,?,?,0,?,?,?)',
  );
  const updateJobStmt = db.prepare(
    'UPDATE jobs SET data=?, active=?, pending=?, owner=?, state=? WHERE id=? AND (?=0 OR active=2)',
  );
  const insertResultStmt = db.prepare('INSERT INTO agent_results VALUES (?,?)');
  const answerStmt = db.prepare('SELECT data FROM agent_results WHERE id=?');
  const listStmt = db.prepare('SELECT data FROM jobs ORDER BY rowid DESC LIMIT 51 OFFSET ?');
  const byRequestStmt = db.prepare('SELECT data FROM jobs WHERE request=? ORDER BY rowid');
  const allStmt = db.prepare('SELECT data FROM jobs ORDER BY rowid DESC');
  const queueDepthsStmt = db.prepare('SELECT pane, count(*) AS n FROM jobs WHERE active IN (1, 2) GROUP BY pane');
  const pendingStmt = db.prepare('SELECT data FROM jobs WHERE active=1 OR pending=1');
  const headsStmt = db.prepare(`SELECT data FROM jobs WHERE rowid IN (
    SELECT MIN(rowid) FROM jobs WHERE active IN (1, 2) GROUP BY pane
  ) AND active=2`);
  const activeStmt = db.prepare('SELECT 1 FROM jobs WHERE active IN (1, 2) OR pending=1 LIMIT 1');

  const parse = row => row && JSON.parse(row.data);
  const get = id => parse(getStmt.get(id));
  function existing(key, fingerprint) {
    const rows = existingStmt.all(key);
    if (!rows.length) return;
    if (rows[0].fingerprint !== fingerprint) throw new BridgeError('invalid_arguments',
      'That request key belongs to a different batch. Inspect jobs before using another key.');
    return rows.map(parse);
  }
  // Resolve the whole batch first, then reserve all panes and record the
  // idempotency key in one transaction before any irreversible input.
  // active=1 owns the unique reservation. active=2 waits in insertion
  // order and blocks new reservations, including standalone delegates.
  function reserve(jobs, fingerprint, prompts) {
    if (new Set(jobs.map(job => job.pane_id)).size !== jobs.length) {
      throw new BridgeError('target_busy', 'Use distinct panes within one batch.');
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const replay = existing(jobs[0].request, fingerprint);
      if (!replay) {
        for (let i = 0; i < jobs.length; i++) {
          const job = jobs[i];
          if (paneActiveStmt.get(job.pane_id)) {
            job.state = 'queued';
          }
          if (job.state === 'queued') {
            const task = Array.isArray(prompts) ? prompts[i] : prompts;
            if (task !== undefined) job.task = task;
          }
          insertJobStmt.run(
            job.id, job.request, fingerprint, job.pane_id,
            job.state === 'queued' ? 2 : 1, JSON.stringify(job),
            job.owner ?? '', job.state ?? '',
          );
        }
      }
      db.exec('COMMIT');
      return replay;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function write(job, queued = false) {
    const active = job.state === 'queued' ? 2 : Number(tracking(job));
    return updateJobStmt.run(
      JSON.stringify(job), active, Number(Boolean(job.event)),
      job.owner ?? '', job.state ?? '', job.id, Number(queued),
    ).changes;
  }
  function publish(job) {
    if (!job.event) return;
    ctx.watches.notify(job.event, job);
    delete job.event;
    write(job);
  }
  function setWatching(job, enabled) {
    job.watching = enabled;
    write(job);
    if (!enabled) ctx.watches.mutePending(job.id);
  }
  function save(job, state, reason, answer) {
    const queued = job.state === 'queued';
    if (state !== 'queued') delete job.task;
    const changed = job.state !== state;
    let outcome = outcomes[state] !== outcomes[job.state] ? outcomes[state] : undefined;
    if (job.owner === 'gateway') {
      // A coordinator can mute or resume while a dispatch or scan is awaiting Core.
      const previous = get(job.id);
      job.watching = previous.watching;
      if (!outcome && job.cursor?.userMessage && !previous.cursor?.userMessage) outcome = 'user_message';
    }
    if (outcome) {
      job.event = { id: job.id, outcome, key: randomUUID() };
    }
    Object.assign(job, { state, reason });
    if (changed || outcome) job.updated_at = new Date().toISOString();
    if (state === 'completed' && job.owner === 'gateway' && job.result_mode !== 'status' && !job.capture_reason) {
      // A wake may arrive before the delegate response. The immutable answer,
      // its receipt and the pending transition must survive a crash together.
      if (typeof answer !== 'string' || !answer.trim()) throw new BridgeError('reply_unavailable');
      db.exec('BEGIN IMMEDIATE');
      try {
        insertResultStmt.run(job.id, JSON.stringify(answer));
        write(job);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    } else if (!write(job, queued)) return;
    publish(job);
    return job;
  }
  function listOwned({ owner = 'gateway', state, target, request, offset = 0 } = {}) {
    const clauses = ['owner=?'];
    const params = [owner];
    if (request !== undefined) {
      clauses.push('request=?');
      params.push(request);
    }
    if (target !== undefined) {
      clauses.push('pane=?');
      params.push(target);
    }
    if (state !== undefined && state !== 'all') {
      if (state === 'active') {
        clauses.push("state NOT IN ('completed','failed','stopped')");
      } else {
        clauses.push('state=?');
        params.push(state);
      }
    }
    const order = request !== undefined ? 'ORDER BY rowid' : 'ORDER BY rowid DESC';
    const sql = `SELECT data FROM jobs WHERE ${clauses.join(' AND ')} ${order} LIMIT 51 OFFSET ?`;
    params.push(offset);
    return db.prepare(sql).all(...params).map(parse);
  }
  return {
    get, existing, reserve, save, publish, setWatching, listOwned,
    answer: id => parse(answerStmt.get(id)),
    list: offset => listStmt.all(offset).map(parse),
    byRequest: request => byRequestStmt.all(request).map(parse),
    all: () => allStmt.all().map(parse),
    queueDepths: () => new Map(
      queueDepthsStmt.all().map(row => [row.pane, row.n]),
    ),
    pending: () => pendingStmt.all().map(parse),
    heads: () => headsStmt.all().map(parse),
    active: () => !!activeStmt.get(),
    close: () => db.close(),
  };
}
