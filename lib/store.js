// SQLite storage (Node's built-in node:sqlite — no install needed).
//
// Every collection (tasks, items, dailyLogs, …) is its own table with one row per record:
//   id TEXT PRIMARY KEY, seq INTEGER (display order), data TEXT (the record as JSON), updated_at TEXT
// Single values (project settings, counters, weather cache) live in the `meta` table.
//
// Writes are transactional and only touch rows that actually changed. Display order is kept with
// gapped sequence numbers, so adding a record to the front of a list (the activity log, the site
// diary) writes that one row instead of renumbering every row after it. What we believe is on disk
// is only updated once a transaction has committed, so a failed save can't leave it out of step.

import { DatabaseSync } from 'node:sqlite';

const NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
const STEP = 1024; // gap between sequence numbers after a renumber

export function openStore(file) {
  const sql = new DatabaseSync(file);
  sql.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  sql.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const saved = new Map(); // table -> Map(id -> { seq, data }) as last committed
  const savedMeta = new Map(); // key -> JSON as last committed
  const tables = new Set(sql.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name != 'meta'").all().map((r) => r.name));

  const ensureTable = (name) => {
    if (!NAME.test(name)) throw new Error(`Bad collection name: ${name}`);
    if (tables.has(name)) return;
    sql.exec(`CREATE TABLE IF NOT EXISTS "${name}" (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    sql.exec(`CREATE INDEX IF NOT EXISTS "${name}_seq" ON "${name}" (seq)`);
    tables.add(name);
  };

  /** The database as one object, or null when it is empty (has no `required` meta value yet). */
  function load({ required = 'project' } = {}) {
    saved.clear();
    savedMeta.clear();
    const metaRows = sql.prepare('SELECT key, value FROM meta').all();
    const meta = {};
    for (const r of metaRows) {
      meta[r.key] = JSON.parse(r.value);
      savedMeta.set(r.key, r.value);
    }
    if (!meta[required]) return null;
    const db = { ...meta };
    for (const name of tables) {
      const rows = sql.prepare(`SELECT id, seq, data FROM "${name}" ORDER BY seq, id`).all();
      const m = new Map();
      db[name] = rows.map((r) => {
        m.set(r.id, { seq: Number(r.seq), data: r.data });
        return JSON.parse(r.data);
      });
      saved.set(name, m);
    }
    return db;
  }

  /**
   * Sequence numbers for a list in its current order. Records already on disk keep their number
   * while their relative order is unchanged; new ones get a number between their neighbours.
   * Falls back to renumbering everything when the order changed or there's no room.
   */
  function sequence(docs, prev) {
    const known = docs.map((d) => prev?.get(String(d.id))?.seq ?? null);
    let last = -Infinity;
    let inOrder = true;
    for (const s of known) {
      if (s == null) continue;
      if (s <= last) {
        inOrder = false;
        break;
      }
      last = s;
    }
    const renumber = () => docs.map((_, i) => i * STEP);
    if (!inOrder) return renumber();
    const out = known.slice();
    let i = 0;
    while (i < out.length) {
      if (out[i] != null) {
        i++;
        continue;
      }
      let j = i;
      while (j < out.length && out[j] == null) j++;
      const lo = i > 0 ? out[i - 1] : null;
      const hi = j < out.length ? out[j] : null;
      const k = j - i;
      for (let n = 1; n <= k; n++) {
        if (lo == null && hi == null) out[i + n - 1] = (n - 1) * STEP;
        else if (lo == null) out[i + n - 1] = hi - (k - n + 1) * STEP;
        else if (hi == null) out[i + n - 1] = lo + n * STEP;
        else {
          if (hi - lo - 1 < k) return renumber();
          out[i + n - 1] = lo + Math.floor(((hi - lo) * n) / (k + 1));
        }
      }
      i = j;
    }
    return out;
  }

  function save(db) {
    const now = new Date().toISOString();
    const metaDone = [];
    const rowsDone = []; // [table, id, entry|null]
    sql.exec('BEGIN');
    try {
      const upMeta = sql.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      for (const [key, value] of Object.entries(db)) {
        if (Array.isArray(value)) continue;
        const json = JSON.stringify(value ?? null);
        if (savedMeta.get(key) === json) continue;
        upMeta.run(key, json);
        metaDone.push([key, json]);
      }
      for (const [name, docs] of Object.entries(db)) {
        if (!Array.isArray(docs)) continue;
        ensureTable(name);
        const prev = saved.get(name) || new Map();
        const up = sql.prepare(`INSERT INTO "${name}" (id, seq, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET seq = excluded.seq, data = excluded.data, updated_at = excluded.updated_at`);
        const seqs = sequence(docs, prev);
        const live = new Set();
        docs.forEach((doc, i) => {
          const id = String(doc.id);
          live.add(id);
          const data = JSON.stringify(doc);
          const was = prev.get(id);
          if (was && was.seq === seqs[i] && was.data === data) return;
          up.run(id, seqs[i], data, now);
          rowsDone.push([name, id, { seq: seqs[i], data }]);
        });
        const del = sql.prepare(`DELETE FROM "${name}" WHERE id = ?`);
        for (const id of prev.keys()) {
          if (live.has(id)) continue;
          del.run(id);
          rowsDone.push([name, id, null]);
        }
      }
      // Collections that disappeared entirely.
      const emptied = [];
      for (const name of tables) {
        if (Array.isArray(db[name])) continue;
        sql.exec(`DELETE FROM "${name}"`);
        emptied.push(name);
      }
      sql.exec('COMMIT');
      for (const [key, json] of metaDone) savedMeta.set(key, json);
      for (const [name, id, entry] of rowsDone) {
        if (!saved.has(name)) saved.set(name, new Map());
        if (entry) saved.get(name).set(id, entry);
        else saved.get(name).delete(id);
      }
      for (const name of emptied) saved.delete(name);
      return rowsDone.length + metaDone.length;
    } catch (e) {
      try {
        sql.exec('ROLLBACK');
      } catch {
        /* already rolled back */
      }
      throw e;
    }
  }

  /** Copy the whole database to another file (a consistent snapshot, safe while running). */
  function backup(toFile) {
    sql.exec(`VACUUM INTO '${String(toFile).replace(/'/g, "''")}'`);
  }

  return { load, save, backup, close: () => sql.close() };
}
