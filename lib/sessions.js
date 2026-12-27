// Sign-in sessions, kept in data/sessions.db so they survive a server restart.
//
// Two kinds share one table:
//   web — the browser's HttpOnly cookie, 7 days.
//   app — the Android app's bearer token, 30 days, extended while it's used.
// Only a SHA-256 hash of each token is stored, so a copy of the database can't be used to sign in.

import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';

const TTL = { web: 7 * 24 * 3600 * 1000, app: 30 * 24 * 3600 * 1000 };
const TOUCH_EVERY = 3600 * 1000; // write "last used" at most hourly

const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('base64url');

export function openSessions(file) {
  const sql = new DatabaseSync(file);
  sql.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, project_id TEXT,
      device TEXT, created INTEGER NOT NULL, expires INTEGER NOT NULL, last_used INTEGER NOT NULL)`);
  const q = {
    get: sql.prepare('SELECT user_id, kind, project_id, expires, last_used FROM sessions WHERE id = ?'),
    add: sql.prepare('INSERT INTO sessions (id, user_id, kind, device, created, expires, last_used) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    del: sql.prepare('DELETE FROM sessions WHERE id = ?'),
    touch: sql.prepare('UPDATE sessions SET last_used = ?, expires = ? WHERE id = ?'),
    project: sql.prepare('UPDATE sessions SET project_id = ? WHERE id = ?'),
    endUser: sql.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?'),
    keepUsers: sql.prepare('DELETE FROM sessions WHERE user_id NOT IN (SELECT value FROM json_each(?))'),
    expired: sql.prepare('DELETE FROM sessions WHERE expires < ?'),
    list: sql.prepare('SELECT id, kind, device, created, last_used FROM sessions WHERE user_id = ? ORDER BY last_used DESC'),
  };
  q.expired.run(Date.now());

  return {
    ttl: (kind) => TTL[kind],
    /** A new session; returns the token (shown once, never stored). */
    create(userId, kind = 'web', device = '') {
      const token = crypto.randomBytes(32).toString('base64url');
      const now = Date.now();
      q.add.run(hash(token), userId, kind, String(device || '').slice(0, 80), now, now + TTL[kind], now);
      return token;
    },
    /** { userId, kind, projectId } for a live token, or null. App sessions slide forward while used. */
    get(token) {
      if (!token) return null;
      const id = hash(token);
      const s = q.get.get(id);
      if (!s) return null;
      const now = Date.now();
      if (s.expires < now) {
        q.del.run(id);
        return null;
      }
      if (now - s.last_used > TOUCH_EVERY) q.touch.run(now, s.kind === 'app' ? now + TTL.app : s.expires, id);
      return { userId: s.user_id, kind: s.kind, projectId: s.project_id };
    },
    setProject(token, projectId) {
      if (token) q.project.run(projectId, hash(token));
    },
    delete(token) {
      if (token) q.del.run(hash(token));
    },
    /** End every session of a person, except the one making the request. */
    endFor(userId, exceptToken = null) {
      q.endUser.run(userId, exceptToken ? hash(exceptToken) : '');
    },
    /** End sessions of anyone not in the list (deactivated, deleted, password removed). */
    keepOnly(userIds) {
      q.keepUsers.run(JSON.stringify(userIds));
    },
    listFor(userId) {
      return q.list.all(userId);
    },
  };
}
