// Construction PMS — zero-dependency Node server.
// Serves the single-page app from /public, a JSON REST API under /api, and uploaded
// drawings under /files. Data lives in the SQLite database data/pms.db.
//
//   npm start               start on http://localhost:3000
//   npm run reset           restore the sample project, then start
//   npm run logins          issue fresh passwords for everyone (written to data/logins.txt)
//   PORT=4000 HOST=0.0.0.0  change port / expose on your LAN

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { buildSampleDb, buildBlankDb, PERMISSIONS } from './lib/seed.js';
import { GSTIN_RE, GST_STATES, landedUnitCost, poTax } from './public/js/gst.js';
import { ledgerPosition, settledThrough } from './public/js/labour.js';
import { prepareBill, mbQty, PAN_RE, panIsIndividual, billingSettings } from './public/js/billing.js';
import { openStore } from './lib/store.js';
import { openSessions } from './lib/sessions.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { WEATHER_TYPES } from './public/js/weather.js';
import { wouldCycle, todayISO, addDays, topoOrder, computeSchedule } from './public/js/schedule.js';
import { integrityIssues, CHECKS } from './lib/integrity.js';
import { qcSettings, qcState, workdayAdder, QC_DEFAULTS, qcIndex, qcRelease } from './public/js/qc.js';
import { indentProgress } from './public/js/indents.js';
import { gateContext, taskGates, gateSettings, GATE_LABEL, GATE_DEFAULTS } from './public/js/gates.js';
import { accessOf, scopedData, inScope, ROLE_ACCESS_DEFAULTS, VIEW_IDS, SCOPES } from './public/js/access.js';
import { uploadRules, drawingProblems, DRAWING_TYPES } from './public/js/uploads.js';
import { costReport } from './public/js/cost.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const UPLOADS = path.join(DATA_DIR, 'uploads');
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
// Hosting: PUBLIC_URL=https://pms.example.in turns on HTTPS-only cookies, HSTS and redirects;
// TRUST_PROXY=1 when a reverse proxy (Caddy, nginx) on this machine terminates TLS in front of us.
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const HTTPS = PUBLIC_URL.startsWith('https://');
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
if (PUBLIC_URL && !HTTPS) console.warn('Warning: PUBLIC_URL is not https://. Passwords and data would cross the internet unencrypted.');
const MAX_UPLOAD = 50 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};
const UPLOAD_TYPES = {
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (msg) => new HttpError(400, msg);
const conflict = (msg) => new HttpError(409, msg);

// ---------------------------------------------------------------------------------------
// Storage

// Projects. People — users and roles — are shared by every project and live in data/main.db, with
// the list of projects. Everything else (schedule, stock, diary, money…) lives in one database per
// project: the first project keeps data/pms.db, later ones are data/projects/<id>.db.
//
// `db` is a view of the project the current request is for (AsyncLocalStorage carries the project id
// through every await), with `db.users` and `db.roles` coming from the shared database. Code below
// reads and writes `db` exactly as it did when there was one project.

const SHARED = new Set(['users', 'roles']);
const FIRST = 'p-1';
const MAIN_FILE = path.join(DATA_DIR, 'main.db');
const PROJECTS_DIR = path.join(DATA_DIR, 'projects');
const ctx = new AsyncLocalStorage();
const projects = new Map(); // id -> { id, file, store, data } (data never holds users or roles)
let main = null; // { store, data: { mainVersion, users, roles, projects } }

const curId = () => ctx.getStore()?.projectId || FIRST;
const cur = () => projects.get(curId());
/** Run fn with `db` pointing at project `id`. */
const inProject = (id, fn) => ctx.run({ projectId: id }, fn);

const db = new Proxy(
  {},
  {
    get: (_, k) => (SHARED.has(k) ? main.data[k] : cur()?.data?.[k]),
    set: (_, k, v) => {
      if (SHARED.has(k)) main.data[k] = v;
      else cur().data[k] = v;
      return true;
    },
    has: (_, k) => SHARED.has(k) || k in (cur()?.data || {}),
    deleteProperty: (_, k) => {
      if (SHARED.has(k)) delete main.data[k];
      else delete cur().data[k];
      return true;
    },
    ownKeys: () => [...new Set([...Object.keys(cur()?.data || {}), ...SHARED])],
    getOwnPropertyDescriptor: (_, k) => ({ value: SHARED.has(k) ? main.data[k] : cur()?.data?.[k], writable: true, enumerable: true, configurable: true }),
  },
);

/** Put a whole database object (a fresh sample, a blank project) into the current project. */
function setProjectData(obj, { people = false } = {}) {
  const data = {};
  for (const [k, v] of Object.entries(obj)) if (!SHARED.has(k)) data[k] = v;
  cur().data = data;
  if (people) for (const k of SHARED) if (obj[k]) main.data[k] = obj[k];
}

function writeSampleFiles(files) {
  fs.mkdirSync(UPLOADS, { recursive: true });
  for (const f of files) fs.writeFileSync(path.join(UPLOADS, f.name), f.content);
}

/** Uploaded files (drawings, photos) a project's records point at. */
function filesOf(data) {
  const out = new Set();
  for (const d of data?.drawings || []) for (const r of d.revisions || []) if (r.fileId) out.add(r.fileId);
  for (const p of data?.photos || []) if (p.file) out.add(p.file);
  return out;
}
/** Remove the current project's uploaded files that no other project uses. */
function clearUploads() {
  if (!fs.existsSync(UPLOADS)) return;
  const mine = filesOf(cur().data);
  const others = new Set();
  for (const p of projects.values()) if (p.id !== curId()) for (const f of filesOf(p.data)) others.add(f);
  for (const f of mine) if (!others.has(f)) fs.rmSync(path.join(UPLOADS, f), { force: true });
}

function resetDb(mode) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  clearUploads();
  if (mode === 'blank') {
    const keep = cur().data?.project ? { phases: db.phases, project: { ...db.project, budget: 0 } } : {};
    setProjectData(buildBlankDb(todayISO(), keep));
  } else {
    const { db: fresh, files } = buildSampleDb(todayISO());
    writeSampleFiles(files);
    if (!main.data.users?.length) setProjectData(fresh, { people: true });
    else {
      // People are shared: keep everyone, and add the sample's people who aren't there yet (without
      // passwords, so they can't sign in) so the sample's records show their names.
      for (const u of fresh.users) if (!main.data.users.some((x) => x.id === u.id)) main.data.users.push({ ...u, active: false });
      for (const r of fresh.roles) if (!main.data.roles.some((x) => x.id === r.id)) main.data.roles.push(r);
      setProjectData(fresh);
    }
  }
  syncProjectName();
  save();
}

/** Keep the shared project list's name in step with the project's own settings. */
function syncProjectName() {
  const entry = main.data.projects.find((p) => p.id === curId());
  if (entry && db.project?.name && entry.name !== db.project.name) entry.name = db.project.name;
}

function openProject(entry) {
  const file = path.join(DATA_DIR, entry.file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const store = openStore(file);
  const data = store.load() || null;
  const p = { id: entry.id, file, store, data: data ? stripShared(data) : null };
  projects.set(entry.id, p);
  return { p, raw: data };
}
const stripShared = (obj) => Object.fromEntries(Object.entries(obj).filter(([k]) => !SHARED.has(k)));

function loadDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const mainStore = openStore(MAIN_FILE);
  main = { store: mainStore, data: mainStore.load({ required: 'mainVersion' }) };
  let firstRaw = null;
  if (!main.data) {
    // First start with projects: the existing data/pms.db becomes project 1, and its people move to main.db.
    main.data = { mainVersion: 1, users: [], roles: [], projects: [] };
    main.data.projects.push({ id: FIRST, name: 'Project 1', file: 'pms.db', createdAt: new Date().toISOString(), archived: false });
    ({ raw: firstRaw } = openProject(main.data.projects[0]));
    // One-time migration from the earlier JSON file.
    if (!firstRaw && fs.existsSync(DB_FILE)) {
      try {
        firstRaw = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
        projects.get(FIRST).data = stripShared(firstRaw);
        fs.renameSync(DB_FILE, `${DB_FILE}.migrated`);
        console.log('Moved data/db.json into SQLite.');
      } catch {
        firstRaw = null;
      }
    }
    if (firstRaw) {
      inProject(FIRST, () => backupBefore('projects'));
      main.data.users = firstRaw.users || [];
      main.data.roles = firstRaw.roles || [];
      main.data.projects[0].name = firstRaw.project?.name || 'Project 1';
      console.log('Moved people (users and roles) to data/main.db so they can work across projects.');
    }
  } else {
    for (const entry of main.data.projects) openProject(entry);
  }
  for (const entry of main.data.projects) {
    inProject(entry.id, () => {
      if (!cur().data) cur().data = {};
      const fresh = !cur().data.dailyLogs;
      if ((process.argv.includes('--reset') && entry.id === FIRST) || fresh) {
        resetDb('sample');
        console.log(`Loaded the sample project into ${path.relative(ROOT, cur().file)}.`);
      }
      upgrade();
      syncProjectName();
      save();
    });
  }
  upgradeRoles();
  inProject(FIRST, () => {
    if (process.argv.includes('--new-logins')) issueLogins({ all: true });
    else if (!db.users.some((u) => u.passwordHash)) issueLogins({ all: false });
  });
  for (const entry of main.data.projects) {
    inProject(entry.id, () => {
      const issues = integrityIssues(db);
      if (issues.length) console.warn(`Data check found ${issues.length} problem(s) in ${entry.name} — see Admin → Data → Check data:\n  ${issues.slice(0, 10).map((i) => i.text).join('\n  ')}`);
    });
  }
}

/**
 * People-wide upgrade (main.db v2): every role gets a scope and a list of modules (public/js/access.js), so
 * storekeepers and procurement see material work, and site supervisors only what is assigned to them.
 */
function upgradeRoles() {
  const from = main.data.mainVersion || 1;
  if (from >= 3) return;
  if (from < 2) {
    for (const r of main.data.roles) {
      const def = ROLE_ACCESS_DEFAULTS[r.id] || { scope: 'all', views: null };
      r.scope ??= def.scope;
      if (r.views === undefined) r.views = def.views;
    }
    console.log('Roles now limit what each person sees (Admin → Roles & permissions → What each role sees).');
  }
  // v3: receiving deliveries is its own permission, so storekeepers can do goods receipts without raising
  // orders. Everyone who could receive before (the "purchasing" permission) keeps it.
  for (const r of main.data.roles) {
    const p = r.permissions || (r.permissions = []);
    if ((p.includes('purchasing') || r.id === 'storekeeper' || r.id === 'admin') && !p.includes('receive')) p.push('receive');
    if (r.id === 'storekeeper' && /^Inventory: stock counts, issuing/.test(r.description || '')) r.description = 'Inventory: stock counts, receiving deliveries, issuing and logging material movements.';
  }
  main.data.mainVersion = 3;
  main.store.save(main.data);
  console.log('Storekeepers can now receive deliveries (new "Receive deliveries" permission under Admin → Roles & permissions).');
}

/** Bring the current project's data up to date (each step runs once). */
function upgrade() {
  normalize();
  // v2: measurement book & RA bills — give the new permissions to the roles that would have them.
  if ((db.version || 1) < 2) {
    const grant = { admin: ['measure', 'billing'], project_manager: ['measure', 'billing'], civil_engineer: ['measure'], site_supervisor: ['measure'] };
    for (const r of db.roles || []) for (const p of grant[r.id] || []) if (!r.permissions.includes(p)) r.permissions.push(p);
    db.version = 2;
    save();
  }
  // v3: team management (task owners, work order supervisors, action items, notifications, PO approval).
  if (db.version < 3) {
    backupBefore('v3');
    for (const r of db.roles || []) if (['admin', 'project_manager'].includes(r.id) && !r.permissions.includes('manage')) r.permissions.push('manage');
    db.project.poApprovalLimit ??= 0;
    db.version = 3;
    save();
  }
  // v4: quality checks (inspection → repair → re-check). Unfinished tasks need QC from now on; finished
  // ones are left as they are. The new "qc" permission goes to the roles that inspect work.
  if (db.version < 4) {
    backupBefore('v4');
    for (const r of db.roles || []) if (['admin', 'project_manager', 'civil_engineer'].includes(r.id) && !r.permissions.includes('qc')) r.permissions.push('qc');
    db.project.qc ||= { ...QC_DEFAULTS };
    for (const t of db.tasks) if (t.qcRequired == null) t.qcRequired = t.status !== 'done';
    db.version = 4;
    save();
    console.log('Added quality checks: unfinished tasks now go to QC inspection when they are completed (Admin → Project → Quality checks).');
  }
  // v5: material indents (site requests → approval → purchase orders). The new "indent" permission
  // goes to the roles that request materials; a manager approves them unless switched off.
  if (db.version < 5) {
    backupBefore('v5');
    for (const r of db.roles || []) if (['admin', 'project_manager', 'civil_engineer', 'site_supervisor', 'storekeeper', 'procurement'].includes(r.id) && !r.permissions.includes('indent')) r.permissions.push('indent');
    db.project.indentApproval ??= true;
    db.version = 5;
    save();
    console.log('Added material indents (Materials → Indents).');
  }
  // v6: start gates. Tasks with drawings linked need them approved before they start; tasks with
  // materials need them on site; no task needs a work order unless switched on. Managers can override.
  if (db.version < 6) {
    backupBefore('v6');
    db.project.startGates ||= { ...GATE_DEFAULTS };
    const linked = new Set(db.drawings.flatMap((d) => d.taskIds || []));
    for (const t of db.tasks) t.gates ||= { drawing: linked.has(t.id), materials: true, workOrder: false };
    db.version = 6;
    save();
    console.log('Added start gates: tasks wait for approved drawings and materials on site (Admin → Project → Start gates).');
  }
  // v7: upload standards (drawing numbers, disciplines, sheets, floors; photo categories) and exact
  // completion times. Existing drawings and photos are kept as they are; the rules apply to new uploads.
  if (db.version < 7) {
    backupBefore('v7');
    db.project.uploadRules ||= uploadRules({});
    for (const d of db.drawings) {
      d.locationIds ||= [];
      d.sheetSize ??= '';
      d.scale ??= '';
      d.gridRef ??= '';
    }
    // Completion times: taken from the activity log where it recorded them.
    const when = new Map();
    for (const a of [...db.activity].reverse()) {
      if (a.ref?.type === 'tasks' && /^completed task /.test(a.text)) when.set(a.ref.id, { at: a.at, by: a.userId });
      if (a.ref?.type === 'workOrders' && /^completed work order /.test(a.text)) when.set(a.ref.id, { at: a.at, by: a.userId });
    }
    for (const t of db.tasks) if (t.status === 'done' && !t.doneAt && when.has(t.id)) Object.assign(t, { doneAt: when.get(t.id).at, doneBy: when.get(t.id).by });
    for (const w of db.workOrders) if (w.status === 'completed' && !w.doneAt && when.has(w.id)) Object.assign(w, { doneAt: when.get(w.id).at, doneBy: when.get(w.id).by });
    db.version = 7;
    save();
    console.log('Added upload standards (Admin → Project → Upload standards) and completion times for the oversight page.');
  }
}

/** Copy the database aside before an upgrade changes it (once per upgrade and day). */
function backupBefore(tag) {
  const p = cur();
  const file = path.join(DATA_DIR, `backup-before-${tag}${p.id === FIRST ? '' : `-${p.id}`}-${todayISO()}.db`);
  try {
    if (fs.existsSync(file)) console.log(`Keeping the existing backup ${path.relative(ROOT, file)} from before the upgrade.`);
    else {
      p.store.backup(file);
      console.log(`Backed up the database to ${path.relative(ROOT, file)} before upgrading it.`);
    }
  } catch (e) {
    console.warn(`Couldn't back up the database before upgrading (${e.message}).`);
  }
}

/** Collections added after a database was created start empty. */
function normalize() {
  for (const col of ['labourContractors', 'labourPayments', 'photos', 'subcontracts', 'measurements', 'raBills', 'actions', 'notifications', 'drawingComments', 'movements', 'activity', 'inspections', 'locations', 'templates', 'indents']) if (!Array.isArray(db[col])) db[col] = [];
  db.version ||= 1;
}

// Every successful save moves the revision on. Each project has its own, so a change in one project
// doesn't make screens open on another reload everything; a change to people or roles (shared by all
// projects) moves every project's. Open screens hear about it straight away over GET /api/events, and
// also check GET /api/ping now and then in case that stream is cut.
const BOOT = crypto.randomBytes(3).toString('hex');
let mainRev = 0;
const projectRevs = new Map(); // project id -> number of saves
const rev = (id = curId()) => `${BOOT}-${mainRev}-${projectRevs.get(id) || 0}`;

function save() {
  cur().store.save(cur().data);
  const peopleChanged = main.store.save(main.data) > 0;
  projectRevs.set(curId(), (projectRevs.get(curId()) || 0) + 1);
  if (peopleChanged) mainRev += 1;
  live.changed(peopleChanged ? null : curId());
}

// ---------------------------------------------------------------------------------------
// Live updates: each open screen keeps one GET /api/events stream (server-sent events). After every
// save the server sends that project's new revision and the person's unread count, and the screen
// fetches the new data at once, instead of finding out up to 15 seconds later.

const live = {
  clients: new Set(), // { res, userId, projectId, token, timer }
  MAX_PER_USER: 12,
  open(req, res, user, projectId) {
    const mine = [...this.clients].filter((c) => c.userId === user.id);
    if (mine.length >= this.MAX_PER_USER) this.drop(mine[0]); // oldest first: tabs left open on another device
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    req.socket.setTimeout(0);
    req.socket.setNoDelay(true);
    const c = { res, userId: user.id, projectId, token: tokenOf(req), timer: null };
    // A comment every 25 s keeps proxies and phone networks from closing a quiet connection, and finds dead ones.
    c.timer = setInterval(() => this.write(c, ': ping\n\n'), 25000);
    this.clients.add(c);
    const bye = () => this.drop(c);
    req.on('close', bye);
    res.on('error', bye);
    this.write(c, 'retry: 3000\n\n');
    this.send(c);
  },
  write(c, text) {
    try {
      c.res.write(text);
    } catch {
      this.drop(c);
    }
  },
  drop(c) {
    if (!this.clients.delete(c)) return;
    clearInterval(c.timer);
    try {
      c.res.end();
    } catch {
      /* already closed */
    }
  },
  /** Tell one screen the current revision of its project, and how many unread notifications it has. */
  send(c) {
    inProject(c.projectId, () => {
      const s = sessions.get(c.token);
      const user = s && db.users.find((u) => u.id === c.userId && u.active !== false && u.passwordHash);
      if (!user || !canOpen(user, c.projectId) || !cur()) {
        this.write(c, 'event: signin\ndata: {}\n\n');
        return this.drop(c);
      }
      const unread = (db.notifications || []).filter((n) => n.userId === c.userId && !n.read).length;
      this.write(c, `event: rev\ndata: ${JSON.stringify({ rev: rev(), unread })}\n\n`);
    });
  },
  /** After a save: tell the screens on that project (or on every project, when people or roles changed). */
  changed(projectId) {
    if (!this.clients.size) return;
    // Sent once the request that saved has answered, so the person who made the change has the new data first.
    setImmediate(() => {
      for (const c of [...this.clients]) if (!projectId || c.projectId === projectId) this.send(c);
    });
  },
};

/**
 * A request that failed part-way may have changed records in memory before it threw. Put memory back
 * to what is on disk, so nothing half-done is kept or later saved by someone else's request.
 */
function rollback() {
  try {
    const fresh = cur().store.load();
    if (fresh) {
      cur().data = stripShared(fresh);
      normalize();
    }
    const people = main.store.load({ required: 'mainVersion' });
    if (people) main.data = people;
  } catch (e) {
    console.error('Could not reload the database after a failed request:', e);
  }
}

/** Give every person without a password (or everyone, with all) a random one; list them in data/logins.txt. */
function issueLogins({ all }) {
  const lines = [];
  for (const u of db.users) {
    if (u.active === false || !u.email) continue;
    if (u.passwordHash && !all) continue;
    const password = `${crypto.randomBytes(6).toString('base64url')}-${crypto.randomBytes(6).toString('base64url')}`;
    u.passwordHash = hashPassword(password);
    const role = db.roles.find((r) => r.id === u.roleId);
    lines.push({ u, role, password });
  }
  if (!lines.length) return;
  save();
  const file = path.join(DATA_DIR, 'logins.txt');
  const text = [
    `Site PMS — sign-in details (generated ${new Date().toLocaleString()})`,
    'Keep this file private. Each person should change their password after first sign-in',
    '(lock icon, top right). Delete this file once everyone has their details.',
    '',
    ...lines.map(({ u, role, password }) => [`${role?.name || u.roleId} — ${u.name}`, `  Manages:  ${role?.description || ''}`, `  Email:    ${u.email}`, `  Password: ${password}`, ''].join('\n')),
  ].join('\n');
  fs.writeFileSync(file, text, { mode: 0o600 });
  console.log(`Created sign-in details for ${lines.length} people in data/logins.txt`);
}

// ---------------------------------------------------------------------------------------
// Validation helpers

const str = (v, max = 500) => (v == null ? '' : String(v).trim().slice(0, max));
function reqStr(v, label, max = 200) {
  const s = str(v, max);
  if (!s) throw bad(`${label} is required.`);
  return s;
}
function num(v, label, min = 0, max = 1e12) {
  const n = Number(v);
  if (v === '' || v == null || !Number.isFinite(n)) throw bad(`${label} must be a number.`);
  if (n < min || n > max) throw bad(`${label} must be between ${min} and ${max}.`);
  return Math.round(n * 1000) / 1000;
}
const optNum = (v, label, min, max) => (v === '' || v == null ? 0 : num(v, label, min, max));
function int(v, label, min = 0, max = 1e9) {
  return Math.round(num(v, label, min, max));
}
/** "HH:MM" (24 h) or null. */
function time(v, label) {
  if (v == null || v === '') return null;
  const s = String(v).slice(0, 5);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw bad(`${label} must be a time like 09:30.`);
  return s;
}
function date(v, label, required = false) {
  if (v == null || v === '') {
    if (required) throw bad(`${label} is required.`);
    return null;
  }
  const s = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw bad(`${label} must be a valid date.`);
  return s;
}
function oneOf(v, list, label) {
  if (!list.includes(v)) throw bad(`${label} must be one of: ${list.join(', ')}.`);
  return v;
}
function ref(col, id, label, required = true) {
  if (!id) {
    if (required) throw bad(`${label} is required.`);
    return null;
  }
  if (!db[col].some((d) => d.id === id)) throw bad(`${label} not found.`);
  return id;
}
function refs(col, ids, label) {
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter(Boolean))].map((id) => ref(col, id, label));
}
const find = (col, id) => db[col].find((d) => d.id === id);
function mustFind(col, id) {
  const d = find(col, id);
  if (!d) throw new HttpError(404, 'Not found.');
  return d;
}
const newId = (prefix) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`;

function nextNo(col, prefix, pad) {
  db.counters ||= {};
  let n = db.counters[col] || 0;
  let candidate;
  do {
    n += 1;
    candidate = `${prefix}${String(n).padStart(pad, '0')}`;
  } while (db[col].some((d) => d.no === candidate));
  db.counters[col] = n;
  return candidate;
}

// ---------------------------------------------------------------------------------------
// Users, permissions, activity

// ---------------------------------------------------------------------------------------
// Authentication: scrypt password hashes, random session tokens in an HttpOnly cookie.

// When hosted, the cookie is only sent over HTTPS (__Host- prefix: Secure, no Domain, Path=/).
const COOKIE = HTTPS ? '__Host-pms_session' : 'pms_session';
const COOKIE_FLAGS = `HttpOnly; SameSite=Lax; Path=/${HTTPS ? '; Secure' : ''}`;
const sessions = openSessions(path.join(DATA_DIR, 'sessions.db'));
const failures = new Map(); // `${ip}|${email}` -> { count, until }
setInterval(() => {
  const now = Date.now();
  for (const [k, f] of failures) if (f.until < now - 3600_000) failures.delete(k);
}, 600_000).unref();

/** The caller's address: the socket's, or the first X-Forwarded-For hop when we sit behind our own proxy. */
function clientIp(req) {
  if (TRUST_PROXY) {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (fwd) return fwd;
  }
  return req.socket.remoteAddress;
}
/** The session token: the Android app sends `Authorization: Bearer …`, the browser sends the cookie. */
function bearerToken(req) {
  const m = /^Bearer\s+([\w-]{20,100})$/i.exec(String(req.headers.authorization || ''));
  return m ? m[1] : null;
}
const tokenOf = (req) => bearerToken(req) || parseCookies(req)[COOKIE] || null;

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function verifyPassword(password, stored) {
  const [scheme, saltHex, hashHex] = String(stored || '').split('$');
  const salt = scheme === 'scrypt' && saltHex ? Buffer.from(saltHex, 'hex') : crypto.randomBytes(16);
  const expected = hashHex ? Buffer.from(hashHex, 'hex') : Buffer.alloc(64);
  const actual = crypto.scryptSync(String(password), salt, 64); // always runs, so timing doesn't reveal unknown emails
  return scheme === 'scrypt' && expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}
function checkNewPassword(pw) {
  const s = String(pw ?? '');
  if (s.length < 8) throw bad('Passwords must be at least 8 characters.');
  if (s.length > 200) throw bad('That password is too long.');
  return s;
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function sessionUser(req) {
  const token = tokenOf(req);
  const s = sessions.get(token);
  if (!s) return null;
  // A cookie token sent as a bearer (or the reverse) is refused: each kind only works the way it was issued.
  if ((s.kind === 'app') !== !!bearerToken(req)) return null;
  const user = db.users.find((u) => u.id === s.userId && u.active !== false && u.passwordHash);
  if (!user) {
    sessions.delete(token);
    return null;
  }
  return user;
}
function startSession(res, user) {
  const token = sessions.create(user.id, 'web');
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; ${COOKIE_FLAGS}; Max-Age=${sessions.ttl('web') / 1000}`);
}
function endSessionsFor(userId, exceptToken = null) {
  sessions.endFor(userId, exceptToken);
}

function currentUser(req) {
  const user = sessionUser(req);
  if (!user) throw new HttpError(401, 'Your session has ended. Please sign in again.');
  return user;
}
const publicUser = (u) => {
  const { passwordHash, ...rest } = u;
  return { ...rest, hasPassword: !!passwordHash };
};
/** What a signed-in person receives: password hashes removed, and only their own notifications. */
const publicDb = (viewer, { everything = false } = {}) => ({
  ...(everything ? db : scopedData(cur().data, viewer, accessFor(viewer), { manage: can(viewer, 'manage') })),
  roles: db.roles.map((r) => ({ ...r, ...roleAccess(r) })),
  // In this project: roleId is the role a person has here; baseRoleId is their usual one.
  users: db.users.map((u) => ({ ...publicUser(u), baseRoleId: u.roleId, roleId: projectRoleId(u) || u.roleId, noAccess: !projectRoleId(u) })),
  currentProject: curId(),
  projectList: main.data.projects.filter((p) => canOpen(viewer, p.id)).map((p) => ({ id: p.id, name: p.name, archived: !!p.archived })),
  allProjects: viewer && projectRoleId(viewer) === 'admin' ? main.data.projects.map((p) => ({ id: p.id, name: p.name, archived: !!p.archived })) : undefined,
  notifications: everything ? db.notifications : db.notifications.filter((n) => n.userId === viewer?.id),
});
const needsSetup = () => !db.users.some((u) => u.passwordHash && u.active !== false && u.roleId === 'admin');

async function handleAuth(req, res, url) {
  const route = `${req.method} ${url.pathname}`;
  if (route === 'GET /api/auth/status') {
    const user = sessionUser(req);
    const admins = db.users.filter((u) => u.roleId === 'admin' && u.active !== false).map((u) => ({ id: u.id, name: u.name, email: u.email }));
    return json(res, 200, { user: user ? publicUser(user) : null, setupNeeded: needsSetup(), admins: needsSetup() ? admins : undefined, project: db.project.name });
  }
  checkCsrf(req);
  const body = await readJson(req);
  if (route === 'POST /api/auth/setup') {
    if (!needsSetup()) throw conflict('Setup is already done. Sign in instead.');
    const admin = db.users.find((u) => u.id === body.userId && u.roleId === 'admin' && u.active !== false);
    if (!admin) throw bad('Choose the administrator account to set up.');
    const email = reqStr(body.email, 'Email', 120).toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw bad('Enter a valid email address.');
    if (db.users.some((u) => u.id !== admin.id && (u.email || '').toLowerCase() === email)) throw conflict('Another person already uses that email.');
    admin.email = email;
    admin.passwordHash = hashPassword(checkNewPassword(body.password));
    log(admin, 'set up administrator sign-in');
    save();
    startSession(res, admin);
    return json(res, 200, { ok: true, user: publicUser(admin) });
  }
  if (route === 'POST /api/auth/login' || route === 'POST /api/auth/token') {
    const email = str(body.email, 120).toLowerCase();
    const key = `${clientIp(req)}|${email}`;
    const f = failures.get(key);
    if (f && f.until > Date.now()) throw new HttpError(429, `Too many attempts. Try again in ${Math.ceil((f.until - Date.now()) / 1000)} seconds.`);
    const user = db.users.find((u) => (u.email || '').toLowerCase() === email && email);
    const ok = verifyPassword(body.password, user?.passwordHash);
    if (!ok || !user || user.active === false) {
      const count = (f?.count || 0) + 1;
      failures.set(key, { count, until: count >= 5 ? Date.now() + 60_000 * Math.min(15, count - 4) : 0 });
      throw new HttpError(401, 'Email or password is incorrect.');
    }
    failures.delete(key);
    if (route === 'POST /api/auth/token') {
      // The Android app: a bearer token it keeps encrypted on the phone. Never set as a cookie.
      const token = sessions.create(user.id, 'app', str(body.device, 80));
      log(user, `signed in on the app${body.device ? ` (${str(body.device, 80)})` : ''}`);
      return json(res, 200, { ok: true, token, expiresInDays: sessions.ttl('app') / 86400_000, user: publicUser(user) });
    }
    startSession(res, user);
    return json(res, 200, { ok: true, user: publicUser(user) });
  }
  if (route === 'POST /api/auth/logout') {
    sessions.delete(tokenOf(req));
    res.setHeader('Set-Cookie', `${COOKIE}=; ${COOKIE_FLAGS}; Max-Age=0`);
    return json(res, 200, { ok: true });
  }
  if (route === 'POST /api/auth/password') {
    const user = currentUser(req);
    if (!verifyPassword(body.current, user.passwordHash)) throw bad('Your current password is incorrect.');
    user.passwordHash = hashPassword(checkNewPassword(body.next));
    endSessionsFor(user.id, tokenOf(req));
    log(user, 'changed their password');
    save();
    return json(res, 200, { ok: true });
  }
  throw new HttpError(404, 'Unknown auth route.');
}

/** Block cross-site requests: mutations must come from our own scripts. */
function checkCsrf(req) {
  // A bearer token is never sent automatically by a browser, so a request carrying one can't be cross-site forgery.
  if (bearerToken(req)) return;
  if (req.headers['x-requested-with'] !== 'pms') throw new HttpError(403, 'Request blocked (missing app header).');
  const origin = req.headers.origin;
  if (!origin) return;
  let host = null;
  try {
    host = new URL(origin).host;
  } catch {
    /* "null" (sandboxed pages, file://) or junk: treat as cross-site */
  }
  if (host !== req.headers.host) throw new HttpError(403, 'Request blocked (cross-site).');
}

function setUserPassword(req, { id }, body) {
  const admin = currentUser(req);
  requireGlobalAdmin(admin);
  const user = mustFind('users', id);
  if (!user.email) throw bad(`Give ${user.name} an email address first — it's what they sign in with.`);
  user.passwordHash = hashPassword(checkNewPassword(body.password));
  endSessionsFor(user.id, user.id === admin.id ? tokenOf(req) : null);
  log(admin, `set a new password for ${user.name}`);
  save();
  return { db };
}
/**
 * A person's role in a project: administrators are administrators everywhere; anyone else has their
 * usual role unless the project sets another for them (user.projectRoles[projectId]), or 'none'.
 */
function projectRoleId(user, projectId = curId()) {
  if (!user) return null;
  if (user.roleId === 'admin') return 'admin';
  const r = user.projectRoles?.[projectId];
  if (r === 'none') return null;
  return r || user.roleId;
}
const roleOf = (user) => db.roles.find((r) => r.id === projectRoleId(user));
/** People and roles are shared by every project, so only administrators of the whole system change them. */
function requireGlobalAdmin(user) {
  if (user?.roleId !== 'admin') throw new HttpError(403, 'Only an administrator (for all projects) can change people and roles.');
}
const canOpen = (user, projectId) => !!projectRoleId(user, projectId) && !!main.data.projects.find((p) => p.id === projectId);
const can = (user, perm) => !!roleOf(user)?.permissions.includes(perm);
/** What a person sees (public/js/access.js). Administrators and managers see everything. */
const accessFor = (user) => accessOf(roleOf(user), { full: !user || can(user, 'admin') || can(user, 'manage') });
const roleAccess = (r) => {
  const a = accessOf(r);
  return { scope: a.scope, views: a.views ? [...a.views] : null };
};
/** Scoped roles (site supervisors, stores, procurement) can only change the tasks and work orders they can see. */
function requireInScope(user, col, doc) {
  if (inScope(cur().data, user, accessFor(user), col, doc)) return;
  const what = col === 'tasks' ? `task ${doc.no || ''}` : col === 'workOrders' ? (doc.no ? `work order ${doc.no}` : 'work orders on that task') : 'that record';
  throw new HttpError(403, `${what.trim()} isn't assigned to you, so you can't change it. Ask a manager to assign it to you.`);
}
function requirePerm(user, perm) {
  if (can(user, perm)) return;
  const label = PERMISSIONS.find((p) => p.key === perm)?.label.toLowerCase() || perm;
  throw new HttpError(403, `${user.name} (${roleOf(user)?.name || 'no role'}) isn't allowed to ${label}. An administrator can change this under Admin → Roles.`);
}

/** "20 Nov" / "20 Nov, 5:30 pm" for notification text, in the project's date style. */
function dateText(iso, hm) {
  if (!iso) return '';
  const currency = db.project?.currency || 'INR';
  const locale = db.project?.locale || (currency === 'INR' ? 'en-IN' : 'en-GB');
  const d = new Date(`${iso}T${hm || '00:00'}:00`);
  try {
    const day = d.toLocaleDateString(locale, { day: 'numeric', month: 'short', ...(iso.slice(0, 4) !== todayISO().slice(0, 4) ? { year: 'numeric' } : {}) });
    return hm ? `${day}, ${d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' }).toLowerCase()}` : day;
  } catch {
    return hm ? `${iso} ${hm}` : iso;
  }
}

// Money in activity-log and notification text, in the project's currency and number style
// (lakh/crore grouping when the currency is INR and no style is set).
function moneyText(n) {
  const currency = db.project?.currency || 'INR';
  const locale = db.project?.locale || (currency === 'INR' ? 'en-IN' : 'en');
  try {
    const v = Number(n) || 0;
    return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 }).format(v);
  } catch {
    return `${currency} ${Number(n) || 0}`;
  }
}

function log(user, text, refObj = null) {
  db.activity.unshift({ id: newId('ac'), at: new Date().toISOString(), userId: user.id, text, ref: refObj });
  if (db.activity.length > 5000) db.activity.length = 5000;
}

// ---------------------------------------------------------------------------------------
// Notifications: each event goes to the people who need to act on it or are responsible for it.
// Everyone sees only their own (publicDb filters them); the person who did it isn't told.

const NOTIFY_KEEP = 300; // per person, newest kept
const activeUser = (id) => db.users.find((u) => u.id === id && u.active !== false);
const usersWithPerm = (perm) => db.users.filter((u) => u.active !== false && can(u, perm)).map((u) => u.id);
const nameOf = (id) => db.users.find((u) => u.id === id)?.name || 'someone';

function notify(userIds, actor, text, refObj = null) {
  const to = [...new Set([userIds].flat(3).filter(Boolean))].filter((id) => id !== actor?.id && activeUser(id));
  if (!to.length) return 0;
  const at = new Date().toISOString();
  for (const userId of to) db.notifications.unshift({ id: newId('nt'), userId, at, byUserId: actor?.id || null, text, ref: refObj, read: false });
  for (const uid of to) {
    let kept = 0;
    db.notifications = db.notifications.filter((n) => n.userId !== uid || ++kept <= NOTIFY_KEEP);
  }
  return to.length;
}

const ownerOf = (taskId) => find('tasks', taskId)?.ownerId || null;

/** A person a record is assigned to: must be on the team and active (a deactivated one may stay put). */
function personRef(id, prevId, label) {
  if (!id) return null;
  const u = db.users.find((x) => x.id === id);
  if (!u) throw bad(`${label} not found.`);
  if (u.active === false && id !== prevId) throw bad(`${u.name} is deactivated, so can't be made ${label.toLowerCase()}.`);
  return id;
}

/**
 * Stop a stale form from overwriting someone else's change. The form sends `_orig`: the values of
 * the fields it edits as they were when it was opened. If someone has since changed one of those
 * fields to something other than what this form submits, refuse instead of silently undoing it.
 */
function assertFresh(label, prev, body) {
  const orig = body?._orig;
  if (!orig || typeof orig !== 'object') return;
  const norm = (v) => (v == null || v === '' ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  const clash = Object.keys(orig).filter((k) => k in body && norm(prev[k]) !== norm(orig[k]) && norm(prev[k]) !== norm(body[k]));
  if (!clash.length) return;
  const who = prev.updatedBy ? nameOf(prev.updatedBy) : 'someone else';
  throw conflict(`${label} was changed by ${who} while you had it open (${clash.map((k) => k.replace(/Id$|Ids$/, '').replace(/([A-Z])/g, ' $1').toLowerCase()).join(', ')}). Close this form and open it again to see the latest, then make your change.`);
}
const stamp = (doc, user) => Object.assign(doc, { updatedAt: new Date().toISOString(), updatedBy: user.id });
/** Record the exact time (and who) a task or work order started and finished. */
function markTimes(col, prev, doc, user) {
  const now = new Date().toISOString();
  const started = col === 'tasks' ? ['in_progress', 'done'] : ['in_progress', 'completed'];
  const done = col === 'tasks' ? 'done' : 'completed';
  if (started.includes(doc.status) && !doc.startedAt) Object.assign(doc, { startedAt: now, ...(col === 'tasks' ? { startedBy: user.id } : {}) });
  if (doc.status === done && prev?.status !== done) Object.assign(doc, { doneAt: now, doneBy: user.id });
  if (doc.status !== done) Object.assign(doc, { doneAt: null, doneBy: null });
  if (doc.status === 'not_started' || doc.status === 'open') Object.assign(doc, { startedAt: null, ...(col === 'tasks' ? { startedBy: null } : {}) });
}

/** Notify purchasing when stock falls to or below its reorder level. `before`: itemId -> onHand. */
function watchStock(before, user) {
  const low = [];
  for (const [id, was] of before) {
    const it = find('items', id);
    if (!it || !(it.reorderLevel > 0)) continue;
    if (was > it.reorderLevel && it.onHand <= it.reorderLevel) low.push(it);
  }
  if (low.length) notify(usersWithPerm('purchasing'), user, `took ${low.map((it) => `${it.name} to ${it.onHand} ${it.unit}`).join(', ')} — at or below the reorder level`, { type: 'items', id: low[0].id });
}
const stockSnapshot = (ids) => new Map([...new Set(ids)].map((id) => [id, find('items', id)?.onHand ?? 0]));

// Purchase order approval: orders above the project's limit (incl. GST) need someone with "manage".
const approvalLimit = () => Number(db.project.poApprovalLimit) || 0;
const poTotalOf = (po) => poTax(po, find('vendors', po.vendorId), db.project).total;
const needsApproval = (po) => approvalLimit() > 0 && poTotalOf(po) > approvalLimit() + 0.005;
const poEvent = (po, user, action, note = '') => (po.approvals ||= []).push({ at: new Date().toISOString(), by: user.id, action, note });
/** People who receive deliveries at the store but don't order (storekeepers): told when an order is placed, so they expect it. */
const storeReceivers = () => db.users.filter((u) => u.active !== false && can(u, 'receive') && !can(u, 'purchasing')).map((u) => u.id);
const itemsText = (po) => po.lines.map((l) => `${l.qty} ${find('items', l.itemId)?.unit || ''} ${find('items', l.itemId)?.name || ''}`.replace(/\s+/g, ' ').trim()).join(', ');
const poRequester = (po) => [...(po.approvals || [])].reverse().find((e) => e.action === 'submitted')?.by || po.createdBy;

// ---------------------------------------------------------------------------------------
// Domain rules

const TASK_STATUSES = ['not_started', 'in_progress', 'on_hold', 'done'];
const WO_STATUSES = ['open', 'in_progress', 'completed', 'cancelled'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const WORKER_STATUSES = ['active', 'on_leave', 'inactive'];
const DISCIPLINES = ['Architectural', 'Structural', 'MEP', 'Civil', 'Landscape', 'Other'];

const taskLabel = (t) => `${t.no} ${t.name}`;

// ---------------------------------------------------------------------------------------
// Quality checks: see public/js/qc.js for the steps and their planned dates.

const inspectionsOf = (taskId) => db.inspections.filter((r) => r.taskId === taskId);
const qcOf = (task) => qcState(task, inspectionsOf(task.id), qcSettings(db.project), workdayAdder(db.project), todayISO());
/** Finished, but QC hasn't passed yet, and the project makes later tasks wait for it. */
const qcHolds = (task) => task.status === 'done' && !!task.qcRequired && qcSettings(db.project).hold && !qcOf(task).cleared;

/** Prerequisites a task is still waiting on: unfinished, or finished but held in QC. */
function blockersOf(task) {
  return (task.prerequisites || []).map((id) => find('tasks', id)).filter((p) => p && (p.status !== 'done' || qcHolds(p)));
}
const blockerLabel = (b) => `${taskLabel(b)}${b.status === 'done' ? ' (QC not passed yet)' : ''}`;

const flag = (v, d) => (v == null || v === '' ? d : v === true || v === 'true' || v === 'on');

/**
 * Starting a task whose gates (approved drawing, materials on site, work order) aren't met: refused,
 * unless the project only warns, or a manager gives a reason. Returns the override record, or null.
 */
function assertGates(task, user, reason) {
  const g = taskGates(task, gateContext(db, todayISO()));
  if (!g.blocking.length) return null;
  const what = g.gates.filter((x) => g.blocking.includes(x.key)).map((x) => `${GATE_LABEL[x.key].toLowerCase()} (${x.text})`).join('; ');
  const note = str(reason, 500);
  if (!note) throw conflict(`${task.no} can't start yet — it still needs: ${what}.${can(user, 'manage') ? ' You can start it anyway if you give a reason.' : ' A manager can start it anyway if it has to go ahead.'}`);
  if (!can(user, 'manage')) throw new HttpError(403, `Only a manager can start ${task.no} before it has: ${what}.`);
  return { at: new Date().toISOString(), by: user.id, note, gates: g.blocking };
}
function recordOverride(task, ov, user) {
  if (!ov) return;
  task.gateOverride = ov;
  const ref = { type: 'tasks', id: task.id };
  log(user, `started ${task.no} without ${ov.gates.map((k) => GATE_LABEL[k].toLowerCase()).join(', ')}: ${ov.note}`, ref);
  notify([task.ownerId, ...usersWithPerm('manage')], user, `started ${taskLabel(task)} without ${ov.gates.map((k) => GATE_LABEL[k].toLowerCase()).join(', ')}: ${ov.note}`, ref);
}

function cleanTask(m, prev) {
  const t = {
    id: m.id,
    no: m.no,
    name: reqStr(m.name, 'Task name'),
    phaseId: ref('phases', m.phaseId, 'Phase'),
    duration: int(m.duration, 'Duration (days)', 0, 3650),
    prerequisites: refs('tasks', m.prerequisites, 'Prerequisite').filter((id) => id !== m.id),
    status: oneOf(m.status || 'not_started', TASK_STATUSES, 'Status'),
    progress: int(m.progress ?? 0, 'Progress', 0, 100),
    budget: optNum(m.budget, 'Budget', 0),
    materials: [],
    materialsIssued: prev ? prev.materialsIssued : false,
    actualStart: date(m.actualStart, 'Actual start'),
    actualEnd: date(m.actualEnd, 'Actual finish'),
    notes: str(m.notes, 4000),
    weather: oneOf(m.weather || '', ['', ...Object.keys(WEATHER_TYPES)], 'Weather sensitivity'),
    ownerId: personRef(m.ownerId, prev?.ownerId, 'Owner'),
    qcRequired: m.qcRequired == null ? (prev ? !!prev.qcRequired : qcSettings(db.project).newTasks) : m.qcRequired === true || m.qcRequired === 'true' || m.qcRequired === 'on',
    // Where the work happens (tower / floor), and working days to wait after the prerequisites finish (curing…).
    locationId: ref('locations', m.locationId, 'Location', false),
    lag: m.lag === '' || m.lag == null ? 0 : int(m.lag, 'Wait after prerequisites (working days)', 0, 365),
    // Set when the task was made from an activity template: the template and the activity's name.
    templateId: m.templateId && find('templates', m.templateId) ? m.templateId : null,
    activity: str(m.activity, 200),
    // Start gates (see public/js/gates.js): what has to be ready before work starts.
    gates: {
      drawing: flag(m.gates?.drawing, prev ? !!prev.gates?.drawing : false),
      materials: flag(m.gates?.materials, prev ? prev.gates?.materials !== false : true),
      workOrder: flag(m.gates?.workOrder, prev ? !!prev.gates?.workOrder : false),
    },
    gateOverride: prev?.gateOverride || null,
    // The day a task was added once the project had started: its planned dates can't be earlier.
    addedOn: prev ? prev.addedOn || null : todayISO() > db.project.startDate ? todayISO() : null,
    // Exact times for the oversight page (set by markTimes when the status changes).
    startedAt: prev?.startedAt || null,
    startedBy: prev?.startedBy || null,
    doneAt: prev?.doneAt || null,
    doneBy: prev?.doneBy || null,
    createdBy: prev ? prev.createdBy || null : m.createdBy || null,
    copiedFrom: prev ? prev.copiedFrom || null : m.copiedFrom || null,
  };
  const mats = new Map();
  for (const l of Array.isArray(m.materials) ? m.materials : []) {
    if (!l || !l.itemId) continue;
    const qty = num(l.qty, 'Material quantity', 0);
    if (qty <= 0) continue;
    ref('items', l.itemId, 'Material');
    mats.set(l.itemId, (mats.get(l.itemId) || 0) + qty);
  }
  t.materials = [...mats].map(([itemId, qty]) => ({ itemId, qty }));

  if (wouldCycle(db.tasks, t.id, t.prerequisites)) {
    throw bad('Those prerequisites would create a loop (a task would end up waiting on itself). Remove one of them.');
  }

  const today = todayISO();
  if (t.status === 'in_progress' || t.status === 'done') {
    const blockers = blockersOf(t);
    if (blockers.length) {
      const inQc = blockers.every((b) => b.status === 'done');
      throw conflict(`${t.no} can't start yet — it is waiting on ${blockers.map(blockerLabel).join(', ')}. ${inQc ? `${blockers.length > 1 ? 'They need' : 'It needs'} to pass QC first.` : `Finish ${blockers.length > 1 ? 'those tasks' : 'that task'} first.`}`);
    }
  }
  const qcRecords = prev ? inspectionsOf(prev.id) : [];
  if (qcRecords.length && !t.qcRequired) throw conflict(`${t.no} already has QC records, so QC can't be switched off for it.`);
  if (qcRecords.length && prev.status === 'done' && t.status !== 'done') {
    throw conflict(`${t.no} has been through QC, so it can't be reopened. If the work isn't right, record a failed QC check and the repair instead.`);
  }
  if (prev && prev.status === 'done' && t.status !== 'done') {
    const started = db.tasks.filter((x) => x.prerequisites.includes(t.id) && (x.status === 'in_progress' || x.status === 'done'));
    if (started.length) throw conflict(`${t.no} can't be reopened: ${started.map((x) => x.no).join(', ')} already started on the assumption it was finished.`);
  }
  if (t.status === 'in_progress') {
    t.actualStart ||= today;
    t.actualEnd = null;
  } else if (t.status === 'done') {
    t.progress = 100;
    t.actualStart ||= today;
    t.actualEnd ||= today;
  } else if (t.status === 'not_started') {
    t.actualStart = null;
    t.actualEnd = null;
    t.progress = 0;
  } else {
    t.actualEnd = null;
  }
  if (t.actualStart && t.actualEnd && t.actualEnd < t.actualStart) throw bad('Actual finish is before actual start.');
  return t;
}

function cleanWorkOrder(m, prev) {
  const w = {
    id: m.id,
    no: m.no,
    title: reqStr(m.title, 'Title'),
    taskId: ref('tasks', m.taskId, 'Task'),
    assigneeIds: refs('workers', m.assigneeIds, 'Assignee'),
    startDate: date(m.startDate, 'Start date', true),
    dueDate: date(m.dueDate, 'Due date', true),
    status: oneOf(m.status || 'open', WO_STATUSES, 'Status'),
    priority: oneOf(m.priority || 'normal', PRIORITIES, 'Priority'),
    instructions: str(m.instructions, 4000),
    completedAt: m.completedAt || null,
    createdBy: m.createdBy || null,
    supervisorId: personRef(m.supervisorId, prev?.supervisorId, 'Supervisor'),
    startedAt: prev?.startedAt || null,
    doneAt: prev?.doneAt || null,
    doneBy: prev?.doneBy || null,
  };
  if (w.dueDate < w.startDate) throw bad('Due date is before the start date.');
  const task = find('tasks', w.taskId);
  // Starting it, or moving a running work order onto another task, needs that task's prerequisites done.
  if (w.status === 'in_progress' && (!prev || prev.status !== 'in_progress' || prev.taskId !== w.taskId)) {
    const blockers = blockersOf(task);
    if (blockers.length) throw conflict(`Can't start ${w.no || 'this work order'}: its task ${task.no} is waiting on ${blockers.map(blockerLabel).join(', ')}.`);
  }
  if (w.status === 'completed') w.completedAt ||= todayISO();
  else w.completedAt = null;
  return w;
}

function cleanWorker(m) {
  return {
    id: m.id,
    no: m.no,
    name: reqStr(m.name, 'Name'),
    trade: reqStr(m.trade, 'Trade'),
    crew: str(m.crew, 100),
    dailyRate: optNum(m.dailyRate, 'Daily rate', 0),
    phone: str(m.phone, 50),
    status: oneOf(m.status || 'active', WORKER_STATUSES, 'Status'),
  };
}

function cleanItem(m, prev) {
  return {
    id: m.id,
    no: m.no,
    name: reqStr(m.name, 'Item name'),
    category: str(m.category, 100) || 'General',
    unit: reqStr(m.unit, 'Unit', 30),
    unitCost: optNum(m.unitCost, 'Unit cost', 0),
    hsn: str(m.hsn, 10).replace(/\s+/g, ''),
    gstRate: m.gstRate === '' || m.gstRate == null ? (prev?.gstRate ?? 18) : num(m.gstRate, 'GST rate', 0, 100),
    // Allowed wastage for the consumption check (blank = don't check this material).
    wastagePct: m.wastagePct === '' || m.wastagePct == null ? null : num(m.wastagePct, 'Allowed wastage %', 0, 100),
    reorderLevel: optNum(m.reorderLevel, 'Reorder level', 0),
    onHand: prev ? prev.onHand : optNum(m.onHand, 'Opening stock', 0),
    location: str(m.location, 100),
  };
}

function cleanVendor(m) {
  const catalog = new Map();
  for (const l of Array.isArray(m.catalog) ? m.catalog : []) {
    if (!l || !l.itemId) continue;
    ref('items', l.itemId, 'Catalog item');
    const item = find('items', l.itemId);
    const line = { itemId: l.itemId, price: optNum(l.price, 'Price', 0), leadTimeDays: Math.round(optNum(l.leadTimeDays, 'Lead time', 0, 365)) };
    // Optional vendor unit, e.g. sand stocked in cum but sold by the brass. `price` stays per stock unit.
    const packUnit = str(l.packUnit, 30);
    if (packUnit && packUnit !== item.unit) {
      const packSize = num(l.packSize, `How many ${item.unit} are in one ${packUnit} of ${item.name}`, 0);
      if (!(packSize > 0)) throw bad(`How many ${item.unit} are in one ${packUnit} of ${item.name}? Enter a number above 0.`);
      const packPrice = l.packPrice === '' || l.packPrice == null ? Math.round(line.price * packSize * 100) / 100 : num(l.packPrice, 'Price', 0);
      Object.assign(line, { packUnit, packSize, packPrice, price: Math.round((packPrice / packSize) * 100) / 100 });
    }
    catalog.set(l.itemId, line);
  }
  return {
    id: m.id,
    no: m.no,
    name: reqStr(m.name, 'Vendor name'),
    category: str(m.category, 100),
    contactName: str(m.contactName, 100),
    phone: str(m.phone, 50),
    email: str(m.email, 120),
    address: str(m.address, 300),
    rating: optNum(m.rating, 'Rating', 0, 5),
    paymentTerms: str(m.paymentTerms, 100),
    gstin: cleanGstin(m.gstin),
    catalog: [...catalog.values()],
  };
}

function cleanGstin(v) {
  const g = str(v, 20).toUpperCase().replace(/\s+/g, '');
  if (g && !GSTIN_RE.test(g)) throw bad('GSTIN must be 15 characters, like 27ABCDE1234F1Z5 (state code, PAN, entity number, Z, check character).');
  if (g && !GST_STATES.some(([c]) => c === g.slice(0, 2))) throw bad(`GSTIN starts with ${g.slice(0, 2)}, which isn't a GST state code.`);
  return g;
}

function cleanPO(m, prev) {
  if (prev && prev.status !== 'draft') throw conflict(`${prev.no} has been sent to the vendor and can no longer be edited. Cancel it and raise a new one if needed.`);
  const lines = new Map();
  for (const l of Array.isArray(m.lines) ? m.lines : []) {
    if (!l || !l.itemId) continue;
    ref('items', l.itemId, 'Item');
    const qty = num(l.qty, 'Quantity', 0);
    if (qty <= 0) continue;
    const prior = lines.get(l.itemId);
    // GST rate is copied from the item when the order is drafted (or kept from the draft line).
    const gstRate = l.gstRate === '' || l.gstRate == null ? (find('items', l.itemId).gstRate ?? 0) : num(l.gstRate, 'GST rate', 0, 100);
    lines.set(l.itemId, { itemId: l.itemId, qty: (prior?.qty || 0) + qty, unitPrice: optNum(l.unitPrice, 'Unit price', 0), gstRate, receivedQty: 0 });
  }
  if (!lines.size) throw bad('Add at least one line with a quantity.');
  // New orders: 'draft', 'ordered' (place now) or 'pending_approval'. Over the approval limit, placing
  // needs someone with "manage"; anyone else's order is sent for approval instead (see createDoc).
  const status = prev ? 'draft' : oneOf(m.status || 'draft', ['draft', 'ordered', 'pending_approval'], 'Status');
  const po = {
    id: m.id,
    no: m.no,
    vendorId: ref('vendors', m.vendorId, 'Vendor'),
    orderDate: date(m.orderDate, 'Order date') || todayISO(),
    expectedDate: date(m.expectedDate, 'Expected delivery'),
    receivedDate: null,
    status,
    taskId: ref('tasks', m.taskId, 'Task', false),
    notes: str(m.notes, 2000),
    lines: [...lines.values()],
    createdBy: m.createdBy || null,
    approvals: prev?.approvals || [],
    indentId: ref('indents', m.indentId, 'Indent', false),
  };
  if (po.indentId && po.indentId !== prev?.indentId) {
    const ind = find('indents', po.indentId);
    if (ind.status !== 'approved') throw conflict(`${ind.no} is ${ind.status === 'submitted' ? 'waiting for approval' : ind.status}, so it can't be ordered.`);
  }
  if (po.indentId) {
    const ind = find('indents', po.indentId);
    const off = po.lines.filter((l) => !ind.lines.some((x) => x.itemId === l.itemId)).map((l) => find('items', l.itemId)?.name);
    if (off.length) throw bad(`${off.join(', ')} ${off.length > 1 ? "aren't" : "isn't"} on ${ind.no}. Order ${off.length > 1 ? 'them' : 'it'} on a separate PO.`);
  }
  if (!po.expectedDate) po.expectedDate = addDays(po.orderDate, vendorLeadTime(po));
  if (po.expectedDate < po.orderDate) throw bad('Expected delivery is before the order date.');
  return po;
}

function vendorLeadTime(po) {
  const vendor = find('vendors', po.vendorId);
  const times = po.lines.map((l) => vendor?.catalog.find((c) => c.itemId === l.itemId)?.leadTimeDays || 7);
  return Math.max(1, ...times);
}

function cleanDrawing(m, prev) {
  const no = reqStr(m.no, 'Drawing number', 40).toUpperCase().replace(/\s+/g, '');
  if (db.drawings.some((d) => d.no === no && d.id !== m.id)) throw conflict(`Drawing ${no} already exists — upload a new revision to it instead.`);
  const rules = uploadRules(db.project).drawings;
  const names = rules.disciplines.map((x) => x.name);
  const opt = (v, list, label) => {
    const s = str(v, 20);
    if (!s || list.includes(s) || s === prev?.[label.key]) return s;
    throw bad(`${label.name} must be one of: ${list.join(', ')} (Admin → Project → Upload standards).`);
  };
  return {
    id: m.id,
    no,
    title: reqStr(m.title, 'Title'),
    // Disciplines come from the project's upload standards; a drawing keeps one that has since been removed.
    discipline: m.discipline && m.discipline === prev?.discipline ? m.discipline : oneOf(m.discipline || names[0], names, 'Discipline'),
    level: str(m.level, 80),
    // Site references: the floors / blocks it covers, and the grid lines on the sheet.
    locationIds: refs('locations', m.locationIds, 'Floor / block'),
    gridRef: str(m.gridRef, 60),
    sheetSize: opt(m.sheetSize, rules.sheetSizes, { key: 'sheetSize', name: 'Sheet size' }),
    scale: opt(m.scale, rules.scales, { key: 'scale', name: 'Scale' }),
    consultant: str(m.consultant, 120),
    description: str(m.description, 2000),
    taskIds: refs('tasks', m.taskIds, 'Linked task'),
    revisions: Array.isArray(m.revisions) ? m.revisions : [],
  };
}
/** The project's drawing standards (format of the number, floors, tasks, sheet). The number is only checked when it is new or changed. */
function assertDrawingRules(doc, prev) {
  const rules = uploadRules(db.project);
  const problems = drawingProblems(doc, rules).filter((p) => !prev || prev.no !== doc.no || !p.startsWith('Drawing number'));
  if (problems.length) throw bad(`${problems.join(' ')} (Upload standards are set under Admin → Project.)`);
}

function cleanProjectRoles(v) {
  const out = {};
  for (const [pid, r] of Object.entries(v && typeof v === 'object' ? v : {})) {
    if (!main.data.projects.some((p) => p.id === pid) || !r || r === 'default') continue;
    out[pid] = r === 'none' ? 'none' : ref('roles', r, 'Project role');
  }
  return out;
}
function cleanUser(m, prev) {
  const u = {
    id: m.id,
    name: reqStr(m.name, 'Name'),
    title: str(m.title, 120),
    email: str(m.email, 120).toLowerCase(),
    roleId: ref('roles', m.roleId, 'Role'),
    active: m.active !== false && m.active !== 'false',
    // Per project: another role, or 'none' for no access. Projects not listed use roleId.
    projectRoles: cleanProjectRoles(m.projectRoles),
  };
  if (u.email && !/^\S+@\S+\.\S+$/.test(u.email)) throw bad('Enter a valid email address.');
  if (u.email && db.users.some((x) => x.id !== m.id && (x.email || '').toLowerCase() === u.email)) throw conflict('Another person already uses that email.');
  if (prev && prev.roleId === 'admin' && (u.roleId !== 'admin' || !u.active)) assertAnotherAdmin(prev.id);
  // Password hashes are never taken from request bodies — only kept from the stored record.
  if (prev?.passwordHash) u.passwordHash = prev.passwordHash;
  return u;
}

function assertAnotherAdmin(exceptId) {
  const admins = db.users.filter((u) => u.roleId === 'admin' && u.active !== false && u.id !== exceptId);
  if (!admins.length) throw conflict('This is the last active administrator. Make someone else an administrator first.');
}

// Labour contractors (thekedars): supply people by category at a day rate per head.
function cleanContractor(m) {
  const rates = new Map();
  for (const r of Array.isArray(m.rates) ? m.rates : []) {
    const category = str(r?.category, 60);
    if (!category) continue;
    if (rates.has(category.toLowerCase())) throw bad(`${category} is listed twice.`);
    rates.set(category.toLowerCase(), { category, rate: num(r.rate, `Day rate for ${category}`, 0) });
  }
  if (!rates.size) throw bad('Add at least one category with its day rate, e.g. Mason ₹1,000.');
  return {
    id: m.id,
    no: m.no,
    name: reqStr(m.name, 'Contractor name'),
    contactName: str(m.contactName, 100),
    phone: str(m.phone, 50),
    trade: str(m.trade, 100),
    status: oneOf(m.status || 'active', ['active', 'inactive'], 'Status'),
    rates: [...rates.values()],
  };
}

// Labour payments: advances (kharchi) are created through the normal API; settlements only through
// POST /api/labourContractors/:id/settle, which works the amounts out itself.
const PAY_METHODS = ['cash', 'upi', 'bank'];
function cleanLabourPayment(m, prev) {
  if (prev?.type === 'settlement' || m.type === 'settlement') throw conflict('Settlements are worked out by the app — use Settle on the contractor.');
  if (prev?.settlementId) throw conflict(`${prev.no} was already deducted in a settlement, so it can't be changed.`);
  const d = date(m.date, 'Date', true);
  if (d > todayISO()) throw bad("An advance can't be dated in the future.");
  return {
    id: m.id,
    no: m.no,
    contractorId: ref('labourContractors', m.contractorId, 'Labour contractor'),
    type: 'advance',
    date: d,
    amount: num(m.amount, 'Amount', 1),
    method: oneOf(m.method || 'cash', PAY_METHODS, 'Paid by'),
    reference: str(m.reference, 100),
    note: str(m.note, 500),
    settlementId: null,
    createdBy: prev?.createdBy || m.createdBy || null,
  };
}

function settleContractor(req, { id }, body) {
  const user = currentUser(req);
  requirePerm(user, 'workforce');
  const lc = mustFind('labourContractors', id);
  const to = date(body.to, 'Settle up to', true);
  if (to > todayISO()) throw bad("You can't settle days that haven't happened yet.");
  const pos = ledgerPosition(db.dailyLogs, db.labourPayments, lc.id, to);
  if (pos.through && to <= pos.through) throw conflict(`${lc.name} is already settled up to ${pos.through}.`);
  if (!pos.earned && !pos.advanceTotal) throw bad(`Nothing to settle for ${lc.name} up to ${to}: no headcount or advances.`);
  const firstLog = db.dailyLogs.filter((l) => (l.headcount || []).some((h) => h.contractorId === lc.id)).reduce((a, l) => (!a || l.date < a ? l.date : a), '');
  const settlement = {
    id: newId('lp'),
    no: nextNo('labourPayments', 'LP-', 4),
    contractorId: lc.id,
    type: 'settlement',
    date: todayISO(),
    periodFrom: pos.from || firstLog || to,
    periodTo: to,
    earned: pos.earned,
    mandays: pos.mandays,
    advancesDeducted: pos.advanceTotal,
    amount: Math.max(0, pos.net),
    method: oneOf(body.method || 'cash', PAY_METHODS, 'Paid by'),
    reference: str(body.reference, 100),
    note: str(body.note, 500),
    createdBy: user.id,
  };
  db.labourPayments.push(settlement);
  for (const a of pos.advances) a.settlementId = settlement.id;
  if (pos.net < 0) {
    // Advances were more than the earnings: the rest is still owed by the contractor, so it carries forward.
    db.labourPayments.push({ id: newId('lp'), no: nextNo('labourPayments', 'LP-', 4), contractorId: lc.id, type: 'advance', date: to, amount: -pos.net, method: 'carry', reference: settlement.no, note: `Carried forward from ${settlement.no} (advances exceeded earnings)`, settlementId: null, createdBy: user.id });
  }
  log(user, `settled ${lc.name} up to ${to}: earned ${moneyText(pos.earned)}, advances ${moneyText(pos.advanceTotal)}, paid ${moneyText(settlement.amount)}`, { type: 'labourContractors', id: lc.id });
  notify(usersWithPerm('manage'), user, `settled ${lc.name} up to ${to}: paid ${moneyText(settlement.amount)} after ${moneyText(pos.advanceTotal)} in advances`, { type: 'labourContractors', id: lc.id });
  save();
  return { db, created: settlement.id };
}

/** Throws if a diary change would alter headcount a settlement has already paid for. */
function assertHeadcountUnsettled(date, before, after) {
  const key = (rows, c) => JSON.stringify((rows || []).filter((h) => h.contractorId === c).map((h) => [h.category, h.count, h.rate, h.taskId || '']).sort());
  const ids = new Set([...(before || []), ...(after || [])].map((h) => h.contractorId));
  for (const c of ids) {
    const through = settledThrough(db.labourPayments, c);
    if (through && date <= through && key(before, c) !== key(after, c)) {
      throw conflict(`${find('labourContractors', c)?.name || 'This contractor'} is settled up to ${through}, so headcount on ${date} can't change. Adjust it in the next settlement instead.`);
    }
  }
}

// Subcontracts: a subcontractor, their BOQ (code, description, unit, rate, contract qty) and terms.
function cleanSubcontract(m, prev) {
  const boq = new Map();
  for (const b of Array.isArray(m.boq) ? m.boq : []) {
    const code = str(b?.code, 20);
    if (!code) continue;
    if (boq.has(code)) throw bad(`BOQ item ${code} is listed twice.`);
    boq.set(code, { code, description: reqStr(b.description, `Description of ${code}`, 300), unit: reqStr(b.unit, `Unit of ${code}`, 20), rate: num(b.rate, `Rate of ${code}`, 0), qty: num(b.qty, `Contract quantity of ${code}`, 0) });
  }
  if (!boq.size) throw bad('Add at least one BOQ item (code, description, unit, rate, quantity).');
  for (const old of prev?.boq || []) {
    if (!boq.has(old.code) && db.measurements.some((x) => x.subcontractId === prev.id && x.boqCode === old.code)) throw conflict(`BOQ item ${old.code} has measurements, so it can't be removed.`);
  }
  const pan = str(m.pan, 10).toUpperCase();
  if (pan && !PAN_RE.test(pan)) throw bad('PAN must be 10 characters, like ABCPK1234L.');
  const set = billingSettings(db.project);
  return {
    id: m.id,
    no: m.no,
    name: reqStr(m.name, 'Subcontractor name'),
    scope: str(m.scope, 300),
    contactName: str(m.contactName, 100),
    phone: str(m.phone, 50),
    pan,
    entityType: pan ? (panIsIndividual(pan) ? 'individual' : 'other') : oneOf(m.entityType || 'other', ['individual', 'other'], 'Contractor type'),
    gstin: cleanGstin(m.gstin),
    gstPct: optNum(m.gstPct, 'GST on works %', 0, 40),
    retentionPct: m.retentionPct === '' || m.retentionPct == null ? set.retentionPct : num(m.retentionPct, 'Retention %', 0, 50),
    advance: optNum(m.advance, 'Mobilisation advance', 0),
    advanceRecoveryPct: m.advanceRecoveryPct === '' || m.advanceRecoveryPct == null ? set.advanceRecoveryPct : num(m.advanceRecoveryPct, 'Advance recovery %', 0, 100),
    status: oneOf(m.status || 'active', ['active', 'closed'], 'Status'),
    boq: [...boq.values()],
  };
}

// Measurement book: one line per measurement (nos × L × B × D), against a subcontract BOQ item.
function cleanMeasurement(m, prev) {
  if (prev?.raBillId) throw conflict('This measurement is in an RA bill, so it can\'t be changed.');
  const sc = mustFind('subcontracts', ref('subcontracts', m.subcontractId, 'Subcontract'));
  const b = sc.boq.find((x) => x.code === m.boqCode);
  if (!b) throw bad(`${sc.no} has no BOQ item ${m.boqCode}.`);
  const d = date(m.date, 'Date', true);
  if (d > todayISO()) throw bad("A measurement can't be dated in the future.");
  const dim = (v, label) => (v === '' || v == null ? '' : num(v, label, 0, 1e7));
  const line = { nos: dim(m.nos, 'Nos'), length: dim(m.length, 'Length'), breadth: dim(m.breadth, 'Breadth'), depth: dim(m.depth, 'Depth / height'), deduct: m.deduct === true || m.deduct === 'true' };
  const qty = mbQty(line);
  if (!qty) throw bad('Enter at least one dimension (nos, length, breadth or depth).');
  return {
    id: m.id,
    subcontractId: sc.id,
    boqCode: b.code,
    date: d,
    location: reqStr(m.location, 'Location (e.g. 2nd floor, grid A–C)', 200),
    ...line,
    qty,
    note: str(m.note, 300),
    measuredBy: prev?.measuredBy || m.measuredBy || null,
    raBillId: null,
  };
}

function prepareRaBill(req, { id }, body) {
  const user = currentUser(req);
  requirePerm(user, 'billing');
  const sc = mustFind('subcontracts', id);
  const upTo = date(body.upTo, 'Measurements up to', true);
  if (upTo > todayISO()) throw bad("A bill can't include future dates.");
  const other = (Array.isArray(body.other) ? body.other : []).filter((o) => o && (o.label || o.amount)).map((o) => ({ label: reqStr(o.label, 'Deduction description', 100), amount: num(o.amount, `Amount for ${o.label}`, 0) }));
  const calc = prepareBill(sc, db.measurements, db.raBills, db.project, upTo, other);
  if (!calc.measurementIds.length) throw bad(`No unbilled measurements for ${sc.no} up to ${upTo}.`);
  const n = db.raBills.filter((b) => b.subcontractId === sc.id).length + 1;
  const bill = { id: newId('ra'), no: `${sc.no}/RA-${String(n).padStart(2, '0')}`, seq: n, subcontractId: sc.id, date: todayISO(), ...calc, status: 'certified', certifiedBy: user.id, paidDate: null, paidRef: '', note: str(body.note, 500) };
  db.raBills.push(bill);
  for (const mid of calc.measurementIds) find('measurements', mid).raBillId = bill.id;
  log(user, `certified ${bill.no} for ${sc.name}: gross ${moneyText(calc.gross)}, net ${moneyText(calc.net)}`, { type: 'subcontracts', id: sc.id });
  notify(usersWithPerm('manage'), user, `certified ${bill.no} for ${sc.name} — net payable ${moneyText(calc.net)}`, { type: 'subcontracts', id: sc.id });
  save();
  return { db, created: bill.id };
}

function raBillAction(req, { id }, body) {
  const user = currentUser(req);
  requirePerm(user, 'billing');
  const bill = mustFind('raBills', id);
  if (body.action === 'paid') {
    if (bill.status === 'paid') throw conflict(`${bill.no} is already marked paid.`);
    bill.status = 'paid';
    bill.paidDate = date(body.paidDate, 'Paid on', true);
    bill.paidRef = str(body.paidRef, 100);
    log(user, `marked ${bill.no} paid (${bill.paidRef || 'no reference'})`, { type: 'subcontracts', id: bill.subcontractId });
    notify(bill.certifiedBy, user, `marked ${bill.no} paid (${bill.paidRef || 'no reference'})`, { type: 'subcontracts', id: bill.subcontractId });
  } else if (body.action === 'cancel') {
    // Only the latest unpaid bill can be cancelled: its measurements go back to unbilled.
    const latest = db.raBills.filter((b) => b.subcontractId === bill.subcontractId).reduce((a, b) => (b.seq > a.seq ? b : a));
    if (latest.id !== bill.id) throw conflict(`Only the latest bill (${latest.no}) can be cancelled.`);
    if (bill.status === 'paid') throw conflict(`${bill.no} has been paid and stays on record.`);
    for (const m of db.measurements) if (m.raBillId === bill.id) m.raBillId = null;
    db.raBills = db.raBills.filter((b) => b.id !== bill.id);
    log(user, `cancelled ${bill.no}; its measurements are unbilled again`, { type: 'subcontracts', id: bill.subcontractId });
  } else throw bad('Unknown action.');
  save();
  return { db };
}

function cleanPhase(m) {
  return {
    id: m.id,
    code: reqStr(m.code, 'Code', 10).toUpperCase(),
    name: reqStr(m.name, 'Name', 100),
    order: m.order != null && m.order !== '' ? int(m.order, 'Order', 0, 1000) : db.phases.length + 1,
  };
}

// Locations: where work happens — a block (tower, wing, villa) and a floor or unit within it.
function cleanLocation(m) {
  return {
    id: m.id,
    block: str(m.block, 100),
    name: reqStr(m.name, 'Floor / unit', 100),
    order: m.order != null && m.order !== '' ? num(m.order, 'Order', 0, 100000) : (Math.max(0, ...db.locations.map((l) => l.order || 0)) + 1),
  };
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const locationLabel = (l) => (l ? [l.block, l.name].filter(Boolean).join(' · ') : '');

// Activity templates: the activities repeated on every floor, numbered 1…n. Each can wait on earlier
// activities on the same floor ("after") and on activities of the floor before it ("afterPrev").
function cleanTemplate(m) {
  const steps = Array.isArray(m.steps) ? m.steps : [];
  if (!steps.length) throw bad('Add at least one activity.');
  if (steps.length > 150) throw bad('A template can have up to 150 activities.');
  const nums = (v, label, max) => {
    const list = Array.isArray(v) ? v : String(v ?? '').split(/[\s,;]+/).filter(Boolean);
    return [...new Set(list.map((x) => int(x, label, 1, max)))].sort((a, b) => a - b);
  };
  return {
    id: m.id,
    no: m.no,
    name: reqStr(m.name, 'Template name', 120),
    notes: str(m.notes, 1000),
    steps: steps.map((st, i) => {
      const label = `Activity ${i + 1}`;
      const after = nums(st.after, `${label}: "after" must list earlier activity numbers`, steps.length);
      if (after.some((n) => n >= i + 1)) throw bad(`${label} can only wait on activities listed before it (1–${i}).`);
      return {
        name: reqStr(st.name, `${label} name`, 150),
        phaseId: ref('phases', st.phaseId, `${label} phase`),
        duration: int(st.duration, `${label} duration`, 0, 3650),
        lag: st.lag === '' || st.lag == null ? 0 : int(st.lag, `${label} wait`, 0, 365),
        after,
        afterPrev: nums(st.afterPrev, `${label}: "after the floor below" must list activity numbers`, steps.length),
        qcRequired: st.qcRequired == null ? qcSettings(db.project).newTasks : st.qcRequired === true || st.qcRequired === 'true' || st.qcRequired === 'on',
        weather: oneOf(st.weather || '', ['', ...Object.keys(WEATHER_TYPES)], `${label} weather sensitivity`),
      };
    }),
  };
}

const COLLECTIONS = {
  locations: { perm: 'schedule', idp: 'loc', clean: cleanLocation, noun: 'location' },
  templates: { perm: 'schedule', prefix: 'TPL-', pad: 2, idp: 'tpl', clean: cleanTemplate, noun: 'activity template' },
  tasks: { perm: 'schedule', prefix: 'T-', pad: 3, idp: 't', clean: cleanTask, noun: 'task' },
  workOrders: { perm: 'workorders', prefix: 'WO-', pad: 3, idp: 'wo', clean: cleanWorkOrder, noun: 'work order' },
  workers: { perm: 'workforce', prefix: 'W-', pad: 3, idp: 'w', clean: cleanWorker, noun: 'worker' },
  labourContractors: { perm: 'workforce', prefix: 'LC-', pad: 3, idp: 'lc', clean: cleanContractor, noun: 'labour contractor' },
  subcontracts: { perm: 'billing', prefix: 'SC-', pad: 3, idp: 'sc', clean: cleanSubcontract, noun: 'subcontract' },
  measurements: { perm: 'measure', idp: 'mb', clean: cleanMeasurement, noun: 'measurement' },
  labourPayments: { perm: 'workforce', prefix: 'LP-', pad: 4, idp: 'lp', clean: cleanLabourPayment, noun: 'labour payment' },
  items: { perm: 'inventory', prefix: 'MAT-', pad: 3, idp: 'it', clean: cleanItem, noun: 'item' },
  vendors: { perm: 'vendors', prefix: 'V-', pad: 3, idp: 'v', clean: cleanVendor, noun: 'vendor' },
  purchaseOrders: { perm: 'purchasing', prefix: 'PO-', pad: 4, idp: 'po', clean: cleanPO, noun: 'purchase order' },
  drawings: { perm: 'drawings', idp: 'dw', clean: cleanDrawing, noun: 'drawing' },
  users: { perm: 'admin', idp: 'u', clean: cleanUser, noun: 'user' },
  phases: { perm: 'admin', idp: 'ph', clean: cleanPhase, noun: 'phase' },
};

const describe = (col, d) => {
  if (col === 'users' || col === 'workers' || col === 'labourContractors') return d.name;
  if (col === 'phases') return `${d.code} ${d.name}`;
  if (col === 'locations') return locationLabel(d);
  if (col === 'measurements') return `a measurement of ${d.qty} for BOQ ${d.boqCode} (${d.location})`;
  const label = d.name || d.title || '';
  return [d.no, label && `“${label}”`].filter(Boolean).join(' ');
};

// Who still points at a document? Returns a human sentence or null.
function deleteBlocker(col, doc) {
  const list = (arr) => arr.slice(0, 5).join(', ') + (arr.length > 5 ? ` and ${arr.length - 5} more` : '');
  switch (col) {
    case 'tasks': {
      const deps = db.tasks.filter((t) => t.prerequisites.includes(doc.id));
      if (deps.length) return `${list(deps.map((t) => t.no))} ${deps.length === 1 ? 'depends' : 'depend'} on ${doc.no}. Remove it from ${deps.length === 1 ? 'its' : 'their'} prerequisites first.`;
      const wos = db.workOrders.filter((w) => w.taskId === doc.id);
      if (wos.length) return `${doc.no} has work orders (${list(wos.map((w) => w.no))}). Delete or move them first.`;
      if (doc.status !== 'not_started') return `${doc.no} has already started — set it back to "not started" before deleting.`;
      if (inspectionsOf(doc.id).length) return `${doc.no} has QC records; it stays for the record.`;
      if (db.dailyLogs.some((l) => l.attendance.some((a) => a.taskId === doc.id) || (l.headcount || []).some((h) => h.taskId === doc.id) || l.materials.some((m) => m.taskId === doc.id))) return `${doc.no} has hours or materials logged against it in the site diary; it stays for the record.`;
      if (doc.materialsIssued || db.movements.some((m) => m.ref?.type === 'tasks' && m.ref.id === doc.id)) return `Stock has been issued to ${doc.no}; it stays for the record.`;
      return null;
    }
    case 'items': {
      const pos = db.purchaseOrders.filter((p) => p.lines.some((l) => l.itemId === doc.id));
      if (pos.length) return `${doc.no} appears on purchase orders ${list(pos.map((p) => p.no))}.`;
      const tasks = db.tasks.filter((t) => t.materials.some((l) => l.itemId === doc.id));
      if (tasks.length) return `${doc.no} is a required material for ${list(tasks.map((t) => t.no))}.`;
      const inds = db.indents.filter((x) => x.lines.some((l) => l.itemId === doc.id));
      if (inds.length) return `${doc.no} is on indents ${list(inds.map((x) => x.no))}.`;
      if (db.dailyLogs.some((l) => l.materials.some((x) => x.itemId === doc.id))) return `${doc.no} has been logged in the site diary; it stays for the record.`;
      if (doc.onHand > 0) return `${doc.no} still has ${doc.onHand} ${doc.unit} in stock. Issue or adjust it to zero first.`;
      return null;
    }
    case 'vendors': {
      const pos = db.purchaseOrders.filter((p) => p.vendorId === doc.id);
      return pos.length ? `${doc.name} has purchase orders (${list(pos.map((p) => p.no))}).` : null;
    }
    case 'purchaseOrders':
      if (doc.status === 'pending_approval') return `${doc.no} is waiting for approval. Withdraw it first, then delete the draft.`;
      return doc.status === 'draft' ? null : `Only draft orders can be deleted. ${doc.no} is ${doc.status.replace('_', ' ')} — cancel it instead.`;
    case 'workers': {
      const wos = db.workOrders.filter((w) => w.assigneeIds.includes(doc.id) && (w.status === 'open' || w.status === 'in_progress'));
      if (wos.length) return `${doc.name} is assigned to open work orders (${list(wos.map((w) => w.no))}). Reassign them or mark the worker inactive.`;
      // Their diary hours are what labour cost is calculated from, so removing them would erase that cost.
      if (db.dailyLogs.some((l) => l.attendance.some((a) => a.workerId === doc.id))) return `${doc.name} has hours in the site diary, which labour costs are worked out from. Set their status to Inactive instead.`;
      return null;
    }
    case 'subcontracts':
      return db.measurements.some((x) => x.subcontractId === doc.id) ? `${doc.no} has measurements in the book. Close it instead.` : null;
    case 'measurements':
      return doc.raBillId ? 'This measurement is in an RA bill and stays on record.' : null;
    case 'labourPayments':
      if (doc.type === 'settlement') return `${doc.no} is a settlement and stays on record.`;
      return doc.settlementId ? `${doc.no} was deducted in a settlement and stays on record.` : null;
    case 'labourContractors':
      return db.dailyLogs.some((l) => (l.headcount || []).some((h) => h.contractorId === doc.id))
        ? `${doc.name} has headcount in the site diary, which labour costs are worked out from. Set them to Inactive instead.`
        : null;
    case 'workOrders':
      return doc.status === 'in_progress' ? `${doc.no} is in progress — complete or cancel it first.` : null;
    case 'locations': {
      const tasks = db.tasks.filter((t) => t.locationId === doc.id);
      return tasks.length ? `${locationLabel(doc)} has ${tasks.length} task(s): ${list(tasks.map((t) => t.no))}. Move or delete them first.` : null;
    }
    case 'phases': {
      const tasks = db.tasks.filter((t) => t.phaseId === doc.id);
      return tasks.length ? `${doc.name} still contains ${tasks.length} task(s).` : null;
    }
    case 'users': {
      const tasks = db.tasks.filter((t) => t.ownerId === doc.id && t.status !== 'done');
      const wos = db.workOrders.filter((w) => w.supervisorId === doc.id && ['open', 'in_progress'].includes(w.status));
      const acts = db.actions.filter((a) => a.assigneeId === doc.id && a.status === 'open');
      const what = [tasks.length && `owns ${list(tasks.map((t) => t.no))}`, wos.length && `supervises ${list(wos.map((w) => w.no))}`, acts.length && `has open action items ${list(acts.map((a) => a.no))}`].filter(Boolean);
      return what.length ? `${doc.name} ${what.join(', ')}. Hand them to someone else first (My work → Team), or deactivate ${doc.name} instead.` : null;
    }
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------------------
// Handlers

const CLIENT_ID_COLS = new Set(['measurements', 'labourPayments']);

function createDoc(req, { col }, body) {
  const cfg = COLLECTIONS[col];
  if (!cfg) throw new HttpError(404, 'Unknown collection.');
  const user = currentUser(req);
  requirePerm(user, cfg.perm);
  if (col === 'users') requireGlobalAdmin(user);
  // Records the app can make offline: a resend after a lost answer carries the same clientId and is stored once.
  const clientId = CLIENT_ID_COLS.has(col) && typeof body.clientId === 'string' && /^[\w-]{8,60}$/.test(body.clientId) ? body.clientId : null;
  const already = clientId && db[col].find((d) => d.clientId === clientId && (d.measuredBy ?? d.createdBy) === user.id);
  if (already) return { db, created: already.id };
  const draft = { ...body, id: newId(cfg.idp) };
  delete draft._orig;
  delete draft.clientId;
  if (cfg.prefix) draft.no = nextNo(col, cfg.prefix, cfg.pad); // a rejected record is rolled back, so it doesn't use up a number
  if (col === 'workOrders' || col === 'purchaseOrders' || col === 'labourPayments' || col === 'tasks') draft.createdBy = user.id;
  if (col === 'measurements') draft.measuredBy = user.id;
  if (col === 'workOrders') requireInScope(user, col, { taskId: body.taskId });
  if (col === 'drawings') draft.revisions = [];
  const doc = cfg.clean(draft, null);
  if (clientId) doc.clientId = clientId;
  stamp(doc, user);
  if (col === 'tasks' || col === 'workOrders') markTimes(col, null, doc, user);
  if (col === 'drawings') assertDrawingRules(doc, null);
  let verb = 'created';
  if (col === 'purchaseOrders' && doc.status !== 'draft') {
    if (needsApproval(doc) && !can(user, 'manage')) {
      doc.status = 'pending_approval';
      poEvent(doc, user, 'submitted', str(body.approvalNote, 500));
      verb = 'sent for approval';
    } else if (doc.status === 'pending_approval') {
      throw bad(approvalLimit() ? `${doc.no} is within the approval limit, so it can be placed straight away.` : 'Purchase order approval is switched off — place the order instead.');
    } else {
      if (needsApproval(doc)) poEvent(doc, user, 'approved', 'Placed by a manager');
      verb = 'placed';
    }
  }
  db[col].push(doc);
  if (col === 'items' && doc.onHand > 0) {
    db.movements.push({ id: newId('mv'), itemId: doc.id, date: todayISO(), qty: doc.onHand, type: 'opening', note: 'Opening stock', ref: null, userId: user.id });
  }
  if (col === 'workOrders' && doc.status === 'in_progress' && find('tasks', doc.taskId)?.status === 'not_started') recordOverride(find('tasks', doc.taskId), assertGates(find('tasks', doc.taskId), user, body.gateOverride), user);
  if (col === 'tasks' && doc.status !== 'not_started') recordOverride(doc, assertGates(doc, user, body.gateOverride), user);
  if (col === 'workOrders' && doc.status === 'in_progress') startTaskFromWorkOrder(doc, user);
  log(user, `${verb} ${cfg.noun} ${describe(col, doc)}`, { type: col, id: doc.id });
  afterChange(col, null, doc, user);
  save();
  return { db, created: doc.id };
}

function updateDoc(req, { col, id }, body) {
  const cfg = COLLECTIONS[col];
  if (!cfg) throw new HttpError(404, 'Unknown collection.');
  const user = currentUser(req);
  const prev = mustFind(col, id);
  requirePerm(user, cfg.perm);
  if (col === 'users') requireGlobalAdmin(user);
  requireInScope(user, col, prev);
  if (col === 'workOrders' && body.taskId && body.taskId !== prev.taskId) requireInScope(user, col, { taskId: body.taskId });
  assertFresh(describe(col, prev), prev, body);
  const changes = { ...body };
  delete changes._orig;
  // Numbers are generated, except drawing numbers, which people type and may correct.
  const merged = { ...prev, ...changes, id: prev.id, no: col === 'drawings' && changes.no != null ? changes.no : prev.no };
  const doc = cfg.clean(merged, prev);
  // Preserve fields the cleaner doesn't own.
  if (col === 'drawings') doc.revisions = prev.revisions;
  if (col === 'workOrders') doc.createdBy = prev.createdBy;
  if (col === 'purchaseOrders') doc.createdBy = prev.createdBy;
  stamp(doc, user);
  if (col === 'tasks' || col === 'workOrders') markTimes(col, prev, doc, user);
  if (col === 'drawings') assertDrawingRules(doc, prev);
  const idx = db[col].indexOf(prev);
  db[col][idx] = doc;
  if (col === 'tasks' && prev.status === 'not_started' && ['in_progress', 'done'].includes(doc.status)) recordOverride(doc, assertGates(doc, user, body.gateOverride), user);
  if (col === 'workOrders' && doc.status === 'in_progress' && find('tasks', doc.taskId)?.status === 'not_started' && (prev.status !== 'in_progress' || prev.taskId !== doc.taskId)) recordOverride(find('tasks', doc.taskId), assertGates(find('tasks', doc.taskId), user, body.gateOverride), user);

  let verb = 'updated';
  if (col === 'tasks' && prev.status !== doc.status) {
    verb = { in_progress: 'started', done: 'completed', on_hold: 'put on hold', not_started: 'reset' }[doc.status];
  } else if (col === 'tasks' && prev.progress !== doc.progress && Object.keys(changes).every((k) => k === 'progress')) {
    log(user, `updated ${doc.no} progress to ${doc.progress}%`, { type: col, id });
    afterChange(col, prev, doc, user);
    save();
    return { db };
  } else if (col === 'workOrders' && prev.status !== doc.status) {
    verb = { in_progress: 'started', completed: 'completed', cancelled: 'cancelled', open: 'reopened' }[doc.status];
    if (doc.status === 'in_progress') startTaskFromWorkOrder(doc, user);
  } else if (col === 'workOrders' && doc.status === 'in_progress' && prev.taskId !== doc.taskId) {
    startTaskFromWorkOrder(doc, user);
  }
  log(user, `${verb} ${cfg.noun} ${describe(col, doc)}`, { type: col, id });
  afterChange(col, prev, doc, user);
  save();
  return { db };
}

/** Tell the responsible people about a created or changed task, work order or purchase order. */
function afterChange(col, prev, doc, user) {
  const ref = { type: col, id: doc.id };
  if (col === 'tasks') {
    const t = doc;
    if (t.ownerId && t.ownerId !== prev?.ownerId) notify(t.ownerId, user, `made you owner of ${taskLabel(t)}`, ref);
    if (prev && prev.status !== t.status) {
      const verb = { in_progress: 'started', done: 'completed', on_hold: 'put on hold', not_started: 'reset' }[t.status];
      notify(t.ownerId, user, `${verb} your task ${taskLabel(t)}`, ref);
      if (t.status === 'done' && t.qcRequired) {
        const q = qcOf(t);
        notify(usersWithPerm('qc'), user, `completed ${taskLabel(t)} — QC inspection due ${q.next?.due || 'now'}`, ref);
      }
      if (t.status === 'done' && !qcHolds(t)) taskUnlocked(t, user);
      if (t.status === 'on_hold') notify(usersWithPerm('manage'), user, `put ${taskLabel(t)} on hold`, ref);
    }
  }
  if (col === 'workOrders') {
    const w = doc;
    const task = find('tasks', w.taskId);
    if (w.supervisorId && w.supervisorId !== prev?.supervisorId) notify(w.supervisorId, user, `made you supervisor of ${w.no} “${w.title}” (due ${w.dueDate})`, ref);
    if (!prev && !w.supervisorId) notify(task?.ownerId, user, `raised ${w.no} “${w.title}” on your task ${task?.no}`, ref);
    if (prev && prev.status !== w.status) {
      const verb = { in_progress: 'started', completed: 'completed', cancelled: 'cancelled', open: 'reopened' }[w.status];
      notify([w.supervisorId, task?.ownerId, w.createdBy], user, `${verb} ${w.no} “${w.title}”`, ref);
    } else if (prev && (prev.dueDate !== w.dueDate || prev.startDate !== w.startDate) && w.supervisorId === prev.supervisorId) {
      notify(w.supervisorId, user, `moved ${w.no} to ${w.startDate} – ${w.dueDate}`, ref);
    }
  }
  if (col === 'purchaseOrders' && !prev) {
    const vendor = find('vendors', doc.vendorId)?.name || 'vendor';
    if (doc.status === 'pending_approval') notify(usersWithPerm('manage'), user, `sent ${doc.no} (${vendor}) for your approval`, ref);
    if (doc.status === 'ordered' && doc.taskId) notify(ownerOf(doc.taskId), user, `placed ${doc.no} with ${vendor} for your task ${find('tasks', doc.taskId)?.no}, due ${doc.expectedDate}`, ref);
    if (doc.status === 'ordered') notify(storeReceivers(), user, `placed ${doc.no} with ${vendor}, due ${doc.expectedDate}: ${itemsText(doc)} — receive it when it arrives`, ref);
  }
}

/** A task finished (and passed QC, where that holds later work): owners of tasks whose prerequisites are now all clear can start. */
function taskUnlocked(task, user) {
  for (const next of db.tasks) {
    if (next.status !== 'not_started' || !next.prerequisites.includes(task.id)) continue;
    if (blockersOf(next).length) continue;
    notify(next.ownerId || usersWithPerm('manage'), user, `${task.qcRequired && qcSettings(db.project).hold ? 'passed QC on' : 'finished'} ${task.no}, so ${taskLabel(next)} is ready to start${next.ownerId ? '' : ' (it has no owner yet)'}`, { type: 'tasks', id: next.id });
  }
}

/** Starting a work order starts its task if it hasn't begun yet. */
function startTaskFromWorkOrder(wo, user) {
  const task = find('tasks', wo.taskId);
  if (task && task.status === 'not_started') {
    task.status = 'in_progress';
    task.actualStart = todayISO();
    Object.assign(task, { startedAt: new Date().toISOString(), startedBy: user.id });
    log(user, `started task ${task.no} (via ${wo.no})`, { type: 'tasks', id: task.id });
  }
}

function deleteDoc(req, { col, id }) {
  const cfg = COLLECTIONS[col];
  if (!cfg) throw new HttpError(404, 'Unknown collection.');
  const user = currentUser(req);
  requirePerm(user, cfg.perm);
  if (col === 'users') requireGlobalAdmin(user);
  const doc = mustFind(col, id);
  requireInScope(user, col, doc);
  if (col === 'users') {
    if (doc.id === user.id) throw conflict("You can't delete yourself.");
    if (doc.roleId === 'admin') assertAnotherAdmin(doc.id);
  }
  const blocker = deleteBlocker(col, doc);
  if (blocker) throw conflict(blocker);
  db[col] = db[col].filter((d) => d.id !== id);
  if (col === 'purchaseOrders') dropPhotosOf('purchaseOrders', id);
  if (col === 'tasks') dropPhotosOf('tasks', id);
  if (col === 'users') {
    db.notifications = db.notifications.filter((n) => n.userId !== id);
    for (const t of db.tasks) if (t.ownerId === id) t.ownerId = null;
    for (const w of db.workOrders) if (w.supervisorId === id) w.supervisorId = null;
    for (const a of db.actions) if (a.assigneeId === id && a.status !== 'open') a.assigneeId = null;
  }
  if (col === 'items') {
    for (const v of db.vendors) v.catalog = v.catalog.filter((c) => c.itemId !== id);
    db.movements = db.movements.filter((m) => m.itemId !== id);
  }
  if (col === 'tasks') {
    for (const d of db.drawings) d.taskIds = d.taskIds.filter((t) => t !== id);
    for (const p of db.purchaseOrders) if (p.taskId === id) p.taskId = null;
  }
  if (col === 'templates') for (const t of db.tasks) if (t.templateId === id) t.templateId = null;
  if (col === 'drawings') {
    for (const r of doc.revisions) removeUpload(r.fileId);
    db.drawingComments = db.drawingComments.filter((c) => c.drawingId !== id);
  }
  log(user, `deleted ${cfg.noun} ${describe(col, doc)}`);
  save();
  return { db };
}

function issueMaterials(req, { id }) {
  const user = currentUser(req);
  requirePerm(user, 'inventory');
  const task = mustFind('tasks', id);
  requireInScope(user, 'tasks', task);
  if (task.materialsIssued) throw conflict(`Materials for ${task.no} were already issued.`);
  if (!task.materials.length) throw bad(`${task.no} has no materials listed.`);
  if (task.status === 'done') throw conflict(`${task.no} is already complete.`);
  const blockers = blockersOf(task);
  if (blockers.length) throw conflict(`Hold the materials — ${task.no} is still waiting on ${blockers.map(taskLabel).join(', ')}.`);
  // Material already logged as used on this task in the site diary has left the store; issue only the rest
  // (the same "still needed" figure the inventory screens show).
  const usedInDiary = (itemId) => db.dailyLogs.reduce((a, l) => a + l.materials.reduce((b, x) => b + (x.taskId === task.id && x.itemId === itemId ? x.qty : 0), 0), 0);
  const lines = task.materials
    .map((m) => ({ item: find('items', m.itemId), qty: Math.max(0, Math.round((m.qty - usedInDiary(m.itemId)) * 1000) / 1000) }))
    .filter((l) => l.qty > 0);
  const short = lines.filter(({ item, qty }) => item.onHand < qty).map(({ item, qty }) => `${item.name}: need ${qty} ${item.unit}, have ${item.onHand}`);
  if (short.length) throw conflict(`Not enough stock to issue everything for ${task.no}. ${short.join('; ')}.`);
  const today = todayISO();
  const before = stockSnapshot(lines.map((l) => l.item.id));
  for (const { item, qty } of lines) {
    item.onHand = Math.round((item.onHand - qty) * 1000) / 1000;
    // usedSameDay: today's diary usage so far was already taken from stock; diary usage added later comes out of this issue.
    db.movements.push({ id: newId('mv'), itemId: item.id, date: today, usedSameDay: diaryUsedOn(today, task.id, item.id), qty: -qty, type: 'issue', note: `Issued to ${taskLabel(task)}`, ref: { type: 'tasks', id: task.id }, userId: user.id });
  }
  task.materialsIssued = true;
  log(user, `issued materials to ${taskLabel(task)}`, { type: 'tasks', id: task.id });
  notify(task.ownerId, user, `issued the materials for your task ${taskLabel(task)}`, { type: 'tasks', id: task.id });
  watchStock(before, user);
  save();
  return { db };
}

function adjustStock(req, { id }, body) {
  const user = currentUser(req);
  requirePerm(user, 'inventory');
  const item = mustFind('items', id);
  const direction = oneOf(body.direction, ['in', 'out'], 'Direction');
  const qty = num(body.qty, 'Quantity', 0);
  if (qty <= 0) throw bad('Quantity must be more than zero.');
  // A task only applies when stock goes out to it; adding stock is never an issue to a task.
  const taskId = direction === 'out' ? ref('tasks', body.taskId, 'Task', false) : null;
  const note = str(body.note, 300);
  if (direction === 'out' && qty > item.onHand) throw conflict(`Only ${item.onHand} ${item.unit} of ${item.name} in stock.`);
  const signed = direction === 'in' ? qty : -qty;
  const before = stockSnapshot([item.id]);
  item.onHand = Math.round((item.onHand + signed) * 1000) / 1000;
  const type = direction === 'out' && taskId ? 'issue' : 'adjustment';
  const task = taskId && find('tasks', taskId);
  db.movements.push({ id: newId('mv'), itemId: item.id, date: todayISO(), ...(task ? { usedSameDay: diaryUsedOn(todayISO(), task.id, item.id) } : {}), qty: signed, type, note: note || (task ? `Issued to ${taskLabel(task)}` : direction === 'in' ? 'Stock added' : 'Stock removed'), ref: task ? { type: 'tasks', id: task.id } : null, userId: user.id });
  log(user, `${direction === 'in' ? 'added' : 'removed'} ${qty} ${item.unit} ${direction === 'in' ? 'to' : 'from'} ${item.no} ${item.name}`, { type: 'items', id: item.id });
  watchStock(before, user);
  save();
  return { db };
}

// Purchase order status: draft → (pending_approval → approved →) ordered, or cancelled.
//   pending_approval  submit for approval (purchasing; only when above the limit)
//   approved          approve (manage)
//   draft             withdraw a request or an approval (purchasing), or reject one (manage, with a reason)
//   ordered           place with the vendor (purchasing; above the limit it must be approved, unless you can manage)
//   cancelled         cancel (purchasing; not once anything has been received)
function poStatus(req, { id }, body) {
  const user = currentUser(req);
  const po = mustFind('purchaseOrders', id);
  const status = oneOf(body.status, ['pending_approval', 'approved', 'draft', 'ordered', 'cancelled'], 'Status');
  const note = str(body.note, 500);
  const vendor = find('vendors', po.vendorId);
  const ref = { type: 'purchaseOrders', id };
  const label = `${po.no} (${vendor?.name || 'vendor'})`;
  const from = po.status;
  if (status === 'approved') {
    requirePerm(user, 'manage');
    if (from !== 'pending_approval') throw conflict(`${po.no} isn't waiting for approval (it is ${from.replace('_', ' ')}).`);
    po.status = 'approved';
    poEvent(po, user, 'approved', note);
    log(user, `approved ${label}${note ? `: ${note}` : ''}`, ref);
    notify([poRequester(po), po.createdBy], user, `approved ${label} — it can be placed with the vendor now`, ref);
  } else if (status === 'pending_approval') {
    requirePerm(user, 'purchasing');
    if (from !== 'draft') throw conflict(`${po.no} is ${from.replace('_', ' ')}, so it can't be sent for approval.`);
    if (!needsApproval(po)) throw bad(approvalLimit() ? `${po.no} is within the approval limit, so it can be placed straight away.` : 'Purchase order approval is switched off — place the order instead.');
    po.status = 'pending_approval';
    poEvent(po, user, 'submitted', note);
    log(user, `sent ${label} for approval`, ref);
    notify(usersWithPerm('manage'), user, `sent ${label} for your approval`, ref);
  } else if (status === 'draft') {
    if (!['pending_approval', 'approved'].includes(from)) throw conflict(`${po.no} is ${from.replace('_', ' ')}.`);
    const requester = poRequester(po);
    const rejecting = from === 'pending_approval' && can(user, 'manage') && user.id !== requester;
    if (rejecting) {
      if (!note) throw bad('Say why, so the requester knows what to change.');
      poEvent(po, user, 'rejected', note);
      log(user, `sent back ${label}: ${note}`, ref);
      notify([requester, po.createdBy], user, `sent back ${label} without approving it: ${note}`, ref);
    } else {
      requirePerm(user, 'purchasing');
      poEvent(po, user, 'withdrawn', note);
      log(user, `withdrew ${label} to draft`, ref);
      if (from === 'pending_approval') notify(usersWithPerm('manage'), user, `withdrew ${label} from approval`, ref);
    }
    po.status = 'draft';
  } else if (status === 'ordered') {
    requirePerm(user, 'purchasing');
    if (!['draft', 'approved'].includes(from)) throw conflict(from === 'pending_approval' ? `${po.no} is waiting for approval.` : `${po.no} is already ${from.replace('_', ' ')}.`);
    if (from === 'draft' && needsApproval(po)) {
      if (!can(user, 'manage')) throw conflict(`${po.no} comes to more than the approval limit, so a manager has to approve it first. Send it for approval.`);
      poEvent(po, user, 'approved', 'Placed by a manager');
    }
    po.status = 'ordered';
    if (po.orderDate < todayISO()) po.orderDate = todayISO();
    if (po.expectedDate < po.orderDate) po.expectedDate = addDays(po.orderDate, vendorLeadTime(po));
    poEvent(po, user, 'placed');
    log(user, `placed ${po.no} with ${vendor?.name || 'vendor'}`, ref);
    const task = po.taskId && find('tasks', po.taskId);
    const ind = po.indentId && find('indents', po.indentId);
    notify([task?.ownerId, po.createdBy, ind?.requestedBy], user, `placed ${label}${task ? ` for ${task.no}` : ''}${ind ? ` (indent ${ind.no})` : ''}, due ${po.expectedDate}`, ref);
    notify(storeReceivers(), user, `placed ${label}, due ${po.expectedDate}: ${itemsText(po)} — receive it when it arrives`, ref);
  } else {
    requirePerm(user, 'purchasing');
    if (po.lines.some((l) => l.receivedQty > 0)) throw conflict(`${po.no} has deliveries recorded and can't be cancelled.`);
    if (from === 'cancelled') throw conflict(`${po.no} is already cancelled.`);
    if (from === 'received') throw conflict(`${po.no} has been received.`);
    po.status = 'cancelled';
    poEvent(po, user, 'cancelled', note);
    log(user, `cancelled ${po.no}`, ref);
    const task = po.taskId && find('tasks', po.taskId);
    if (from !== 'draft') notify([task?.ownerId, po.createdBy], user, `cancelled ${label}`, ref);
    if (from === 'ordered') notify(storeReceivers(), user, `cancelled ${label} — don't expect this delivery`, ref);
  }
  stamp(po, user);
  save();
  return { db };
}

function poReceive(req, { id }, body) {
  const user = currentUser(req);
  requirePerm(user, 'receive');
  const po = mustFind('purchaseOrders', id);
  // The app resends a delivery if the answer was lost: the same clientId means it's already recorded.
  // Checked before the status, since the first copy may have completed the order.
  const clientId = typeof body.clientId === 'string' && /^[\w-]{8,60}$/.test(body.clientId) ? body.clientId : null;
  const already = clientId && (po.receipts || []).find((g) => g.clientId === clientId && g.receivedBy === user.id);
  if (already) return { db, created: already.id };
  if (!['ordered', 'partially_received'].includes(po.status)) throw conflict(`${po.no} is ${po.status.replace('_', ' ')} — only placed orders can be received.`);
  const lines = Array.isArray(body.lines) ? body.lines : [];
  let any = false;
  const plan = [];
  const rejects = [];
  for (const l of lines) {
    const line = po.lines.find((x) => x.itemId === l.itemId);
    if (!line) throw bad('Received item is not on this order.');
    const name = find('items', line.itemId)?.name;
    const qty = optNum(l.qty, 'Accepted quantity', 0);
    const rejected = optNum(l.rejected, `Rejected quantity for ${name}`, 0);
    if (rejected > 0) rejects.push({ itemId: line.itemId, qty: rejected, reason: str(l.reason, 200) });
    if (qty <= 0) continue;
    const remaining = Math.round((line.qty - line.receivedQty) * 1000) / 1000;
    if (qty > remaining + 1e-9) throw bad(`Only ${remaining} left to receive for ${name}.`);
    plan.push({ line, qty });
    any = true;
  }
  if (!any && !rejects.length) throw bad('Enter an accepted or rejected quantity for at least one line.');
  // Goods received note: what came, on which challan and vehicle. Rejected material doesn't enter stock.
  const challanNo = reqStr(body.challanNo, 'Challan / invoice number', 60);
  const vehicleNo = str(body.vehicleNo, 20).toUpperCase().replace(/[\s-]+/g, '');
  if (!vehicleNo) throw bad('Vehicle number is required (e.g. MH12AB1234). Write HAND for hand delivery.');
  if (vehicleNo !== 'HAND' && !/^(\d{2}BH\d{4}[A-Z]{1,2}|[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4})$/.test(vehicleNo)) throw bad(`${body.vehicleNo} doesn't look like an Indian vehicle number (e.g. MH12AB1234 or 22BH1234AB).`);
  db.counters ||= {};
  db.counters.grn = (db.counters.grn || 0) + 1;
  const grn = {
    id: newId('grn'),
    no: `GRN-${String(db.counters.grn).padStart(4, '0')}`,
    date: todayISO(),
    challanNo,
    challanDate: date(body.challanDate, 'Challan date'),
    vehicleNo,
    ewayBill: str(body.ewayBill, 20).replace(/\s+/g, ''),
    note: str(body.note, 500),
    receivedBy: user.id,
    lines: plan.map(({ line, qty }) => ({ itemId: line.itemId, qty })),
    rejected: rejects,
    ...(clientId ? { clientId } : {}),
  };
  po.receipts ||= [];
  po.receipts.push(grn);
  const rcvDate = todayISO();
  for (const { line, qty } of plan) {
    const item = find('items', line.itemId);
    const totalQty = item.onHand + qty;
    const landed = landedUnitCost(line, find('vendors', po.vendorId), db.project); // adds GST when it can't be claimed back
    if (totalQty > 0) item.unitCost = Math.round(((item.onHand * item.unitCost + qty * landed) / totalQty) * 100) / 100;
    item.onHand = Math.round(totalQty * 1000) / 1000;
    line.receivedQty = Math.round((line.receivedQty + qty) * 1000) / 1000;
    db.movements.push({ id: newId('mv'), itemId: item.id, date: rcvDate, qty, type: 'receipt', note: `Received against ${po.no} · ${grn.no}, challan ${challanNo}, ${vehicleNo}`, ref: { type: 'purchaseOrders', id: po.id }, userId: user.id });
  }
  const complete = po.lines.every((l) => l.receivedQty >= l.qty - 1e-9);
  if (plan.length) po.status = complete ? 'received' : 'partially_received';
  if (complete) po.receivedDate = rcvDate;
  log(user, `recorded ${grn.no} for ${po.no} (challan ${challanNo}, ${vehicleNo})${rejects.length ? ` with ${rejects.length} rejected line(s)` : ''}`, { type: 'purchaseOrders', id });
  const task = po.taskId && find('tasks', po.taskId);
  const what = plan.map(({ line, qty }) => `${qty} ${find('items', line.itemId)?.unit || ''} ${find('items', line.itemId)?.name || ''}`.trim()).join(', ');
  notify([po.createdBy, poRequester(po), task?.ownerId, po.indentId ? find('indents', po.indentId)?.requestedBy : null], user, `received ${po.no}${complete ? ' in full' : ' in part'}${what ? `: ${what}` : ''}${rejects.length ? ` — ${rejects.length} line(s) rejected` : ''}`, { type: 'purchaseOrders', id });
  stamp(po, user);
  save();
  return { db, created: grn.id };
}

const revLetter = (i) => (i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(64 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`);

async function uploadRevision(req, { id }) {
  requirePerm(currentUser(req), 'drawings');
  const before = mustFind('drawings', id);
  const rules = uploadRules(db.project).drawings;
  const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = UPLOAD_TYPES[mime];
  const allowed = rules.types.map((t) => DRAWING_TYPES[t]);
  if (!ext || !allowed.includes(mime)) throw bad(`Upload a ${rules.types.map((t) => t.toUpperCase()).join(', ')} file (the project's upload standards).`);
  if (rules.requireRevNote && before.revisions.length && !header(req, 'x-rev-note', 500)) throw bad('Say what changed in this revision (the project requires a revision note).');
  const problems = drawingProblems(before, uploadRules(db.project)).filter((p) => !p.startsWith('Drawing number'));
  if (problems.length) throw bad(`Complete the drawing's details first: ${problems.join(' ')}`);
  const buf = await readBody(req, rules.maxMb * 1024 * 1024);
  if (!buf.length) throw bad('The file is empty.');
  // Look records up again after the upload arrives: other requests may have saved meanwhile.
  const user = currentUser(req);
  const drawing = mustFind('drawings', id);
  const fileId = `${crypto.randomUUID()}${ext}`;
  fs.mkdirSync(UPLOADS, { recursive: true });
  fs.writeFileSync(path.join(UPLOADS, fileId), buf);
  let fileName = 'drawing' + ext;
  try {
    fileName = decodeURIComponent(String(req.headers['x-file-name'] || fileName)).slice(0, 200);
  } catch {
    /* keep default */
  }
  let note = '';
  try {
    note = str(decodeURIComponent(String(req.headers['x-rev-note'] || '')), 500);
  } catch {
    /* ignore */
  }
  for (const r of drawing.revisions) if (r.status !== 'superseded') r.status = 'superseded';
  const rev = {
    rev: revLetter(drawing.revisions.length),
    fileId,
    fileName,
    mime,
    size: buf.length,
    uploadedBy: user.id,
    uploadedAt: new Date().toISOString(),
    note: note || (drawing.revisions.length ? 'Revised' : 'First issue'),
    status: 'for_review',
    reviewedBy: null,
    reviewedAt: null,
    reviewNote: '',
  };
  drawing.revisions.push(rev);
  log(user, `uploaded ${drawing.no} rev ${rev.rev} “${drawing.title}” for review`, { type: 'drawings', id });
  notify(usersWithPerm('drawings_review'), user, `uploaded ${drawing.no} rev ${rev.rev} “${drawing.title}” for review`, { type: 'drawings', id });
  notify(drawing.taskIds.map(ownerOf).filter((u) => !can(activeUser(u) || {}, 'drawings_review')), user, `uploaded ${drawing.no} rev ${rev.rev} “${drawing.title}”, which affects your work — it isn't approved yet`, { type: 'drawings', id });
  save();
  return { db };
}

// Site photos attached to a diary entry or a purchase order (delivery: challan, truck, material).
// The browser shrinks them before upload; files sit in data/uploads as ph-<uuid>.jpg.
const PHOTO_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
// Task photos come from the phone Capture screen: anyone who works on site tasks can add them.
const PHOTO_REFS = { dailyLogs: ['sitelog'], purchaseOrders: ['purchasing', 'inventory'], inspections: ['qc', 'sitelog', 'schedule'], tasks: ['schedule', 'sitelog', 'qc', 'workorders'] };
const MAX_PHOTO = 15 * 1024 * 1024;
const header = (req, name, max = 300) => {
  try {
    return str(decodeURIComponent(String(req.headers[name] || '')), max);
  } catch {
    return '';
  }
};
const canPhoto = (user, refType) => PHOTO_REFS[refType].some((p) => can(user, p));

async function uploadPhoto(req) {
  const refType = header(req, 'x-ref-type', 40);
  if (!PHOTO_REFS[refType]) throw bad('Photos can be added to a task, a diary entry, a purchase order or a QC record.');
  const checks = () => {
    const user = currentUser(req);
    if (!canPhoto(user, refType)) throw new HttpError(403, `Your role isn't allowed to add photos to ${{ dailyLogs: 'the site diary', purchaseOrders: 'purchase orders', inspections: 'QC records', tasks: 'tasks' }[refType]}.`);
    const target = mustFind(refType, refId);
    if (refType === 'tasks') requireInScope(user, 'tasks', target);
    if (db.photos.filter((p) => p.refType === refType && p.refId === refId).length >= 40) throw conflict('That record already has 40 photos.');
    return { user, target };
  };
  const refId = header(req, 'x-ref-id', 80);
  checks();
  const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = PHOTO_TYPES[mime];
  if (!ext) throw bad('Upload a JPG, PNG or WebP photo.');
  // The project's photo standards: category from its list, caption and floor when required.
  const rules = uploadRules(db.project).photos;
  const caption = header(req, 'x-caption', 200);
  let category = header(req, 'x-category', 30);
  if (category && !rules.categories.includes(category)) throw bad(`Photo category must be one of: ${rules.categories.join(', ')}.`);
  if (!category) category = rules.categories.includes('Progress') ? 'Progress' : rules.categories[0];
  if (rules.requireCaption && !caption) throw bad('Add a caption saying what the photo shows (the project requires one).');
  const buf = await readBody(req, Math.min(MAX_PHOTO, rules.maxMb * 1024 * 1024));
  if (!buf.length) throw bad('The photo is empty.');
  const { user, target } = checks(); // again, now the upload has arrived: other requests may have saved meanwhile
  // The app sends each photo with its own id and resends it if the answer was lost: store it only once.
  const uploadId = header(req, 'x-upload-id', 60);
  if (uploadId && !/^[\w-]{8,60}$/.test(uploadId)) throw bad('Bad upload id.');
  const already = uploadId && db.photos.find((p) => p.uploadId === uploadId && p.uploadedBy === user.id);
  if (already) return { db, created: already.id };
  // Floor: given, else the task's (or the QC record's task's) floor.
  let locationId = header(req, 'x-location', 80) || null;
  if (locationId && !find('locations', locationId)) throw bad('That floor / block no longer exists.');
  if (!locationId && refType === 'tasks') locationId = target.locationId || null;
  if (!locationId && refType === 'inspections') locationId = find('tasks', target.taskId)?.locationId || null;
  if (rules.requireLocation && !locationId && refType !== 'purchaseOrders' && db.locations.length) throw bad('Choose the floor / block the photo was taken on (the project requires it).');
  const file = `ph-${crypto.randomUUID()}${ext}`;
  fs.mkdirSync(UPLOADS, { recursive: true });
  fs.writeFileSync(path.join(UPLOADS, file), buf);
  const lat = Number(header(req, 'x-lat', 20));
  const lon = Number(header(req, 'x-lon', 20));
  const takenAt = header(req, 'x-taken-at', 40);
  const photo = {
    id: newId('ph'),
    refType,
    refId,
    file,
    mime,
    size: buf.length,
    caption,
    category,
    locationId,
    takenAt: /^\d{4}-\d\d-\d\dT/.test(takenAt) ? takenAt : new Date().toISOString(),
    lat: header(req, 'x-lat', 20) && Number.isFinite(lat) && Math.abs(lat) <= 90 ? Math.round(lat * 1e5) / 1e5 : null,
    lon: header(req, 'x-lon', 20) && Number.isFinite(lon) && Math.abs(lon) <= 180 ? Math.round(lon * 1e5) / 1e5 : null,
    uploadedBy: user.id,
    at: new Date().toISOString(),
    ...(uploadId ? { uploadId } : {}),
  };
  db.photos.push(photo);
  const where = refType === 'dailyLogs' ? `the site diary for ${target.date}` : refType === 'inspections' ? `${target.no} (QC of ${find('tasks', target.taskId)?.no})` : target.no;
  log(user, `added a photo to ${where}`, refType === 'inspections' ? { type: 'tasks', id: target.taskId } : { type: refType, id: refId });
  save();
  return { db, created: photo.id };
}

function removePhotoFiles(list) {
  for (const p of list) {
    try {
      fs.unlinkSync(path.join(UPLOADS, p.file));
    } catch {
      /* already gone */
    }
  }
}

function deletePhoto(req, { id }) {
  const user = currentUser(req);
  const p = mustFind('photos', id);
  if (p.uploadedBy !== user.id && !canPhoto(user, p.refType)) throw new HttpError(403, "You can only delete photos you added.");
  db.photos = db.photos.filter((x) => x.id !== id);
  removePhotoFiles([p]);
  log(user, 'deleted a photo', p.refType === 'inspections' ? { type: 'tasks', id: find('inspections', p.refId)?.taskId } : { type: p.refType, id: p.refId });
  save();
  return { db };
}

/** Drop the photos of a record that has been deleted. */
function dropPhotosOf(refType, refId) {
  const gone = db.photos.filter((p) => p.refType === refType && p.refId === refId);
  if (!gone.length) return;
  db.photos = db.photos.filter((p) => !gone.includes(p));
  removePhotoFiles(gone);
}

// ---------------------------------------------------------------------------------------
// Material indents: a request for materials from site, approved by a manager (Admin → Project can
// switch that off), then turned into purchase orders by procurement. See public/js/indents.js.

const indentApproval = () => db.project.indentApproval !== false;
const indentEvent = (ind, user, action, note = '') => (ind.events ||= []).push({ at: new Date().toISOString(), by: user.id, action, note });

function cleanIndentBody(m) {
  const lines = new Map();
  for (const l of Array.isArray(m.lines) ? m.lines : []) {
    if (!l || !l.itemId) continue;
    ref('items', l.itemId, 'Item');
    const qty = num(l.qty, 'Quantity', 0);
    if (qty <= 0) continue;
    const prior = lines.get(l.itemId);
    lines.set(l.itemId, { itemId: l.itemId, qty: Math.round(((prior?.qty || 0) + qty) * 1000) / 1000, note: str([prior?.note, l.note].filter(Boolean).join('; '), 300) });
  }
  if (!lines.size) throw bad('Add at least one item with a quantity.');
  if (lines.size > 200) throw bad('An indent can have up to 200 items.');
  const out = {
    date: date(m.date, 'Date') || todayISO(),
    neededBy: date(m.neededBy, 'Needed by', true),
    purpose: str(m.purpose, 300),
    taskId: ref('tasks', m.taskId, 'Task', false),
    locationId: ref('locations', m.locationId, 'Location', false),
    notes: str(m.notes, 2000),
    lines: [...lines.values()],
  };
  if (out.neededBy < out.date) throw bad('Needed by is before the indent date.');
  return out;
}
const canRaise = (user) => can(user, 'indent');

function createIndent(req, params, body) {
  const user = currentUser(req);
  if (!canRaise(user)) throw new HttpError(403, "Your role isn't allowed to raise indents.");
  const ind = { id: newId('ind'), no: nextNo('indents', 'IND-', 4), ...cleanIndentBody(body), requestedBy: user.id, status: 'submitted', events: [] };
  indentEvent(ind, user, 'raised', str(body.note, 500));
  const ref = { type: 'indents', id: ind.id };
  if (!indentApproval()) {
    ind.status = 'approved';
    indentEvent(ind, user, 'approved', 'No approval needed (project setting)');
  }
  stamp(ind, user);
  db.indents.push(ind);
  const what = `${ind.no} (${plural(ind.lines.length, 'item')}, needed by ${ind.neededBy})`;
  log(user, `raised indent ${what}`, ref);
  if (ind.status === 'submitted') notify(usersWithPerm('manage'), user, `raised indent ${what} for your approval`, ref);
  else notify(usersWithPerm('purchasing'), user, `raised indent ${what} — ready to order`, ref);
  save();
  return { db, created: ind.id };
}

function updateIndent(req, { id }, body) {
  const user = currentUser(req);
  const prev = mustFind('indents', id);
  if (prev.requestedBy !== user.id && !can(user, 'manage')) throw new HttpError(403, `Only ${nameOf(prev.requestedBy)} (who raised it) or a manager can change ${prev.no}.`);
  if (!['submitted', 'rejected'].includes(prev.status) && !(prev.status === 'approved' && !indentProgress(prev, db.purchaseOrders).pos.length)) {
    throw conflict(`${prev.no} is ${prev.status} and can't be edited.`);
  }
  if (prev.status === 'approved' && indentProgress(prev, db.purchaseOrders).pos.length) throw conflict(`${prev.no} already has purchase orders and can't be edited.`);
  assertFresh(prev.no, prev, body);
  const ind = { ...prev, ...cleanIndentBody({ ...prev, ...body }) };
  // A changed indent goes back for approval (unless approval is off, or a manager changed it).
  if (prev.status !== 'submitted') {
    ind.status = indentApproval() && !can(user, 'manage') ? 'submitted' : 'approved';
    indentEvent(ind, user, ind.status === 'submitted' ? 'resubmitted' : 'approved', ind.status === 'approved' ? 'Changed and approved' : '');
  } else indentEvent(ind, user, 'edited');
  stamp(ind, user);
  db.indents[db.indents.indexOf(prev)] = ind;
  log(user, `changed indent ${ind.no}`, { type: 'indents', id });
  if (ind.status === 'submitted' && prev.status !== 'submitted') notify(usersWithPerm('manage'), user, `changed and resent indent ${ind.no} for your approval`, { type: 'indents', id });
  save();
  return { db };
}

// POST /api/indents/:id/status { status: approved | rejected | cancelled | closed, note }
function indentStatus(req, { id }, body) {
  const user = currentUser(req);
  const ind = mustFind('indents', id);
  const status = oneOf(body.status, ['approved', 'rejected', 'cancelled', 'closed'], 'Status');
  const note = str(body.note, 500);
  const ref = { type: 'indents', id };
  const prog = indentProgress(ind, db.purchaseOrders);
  if (status === 'approved' || status === 'rejected') {
    requirePerm(user, 'manage');
    if (ind.status !== 'submitted') throw conflict(`${ind.no} isn't waiting for approval (it is ${ind.status}).`);
    if (status === 'rejected' && !note) throw bad('Say why, so the person who raised it knows what to change.');
    ind.status = status;
    indentEvent(ind, user, status, note);
    log(user, `${status === 'approved' ? 'approved' : 'sent back'} indent ${ind.no}${note ? `: ${note}` : ''}`, ref);
    notify(ind.requestedBy, user, status === 'approved' ? `approved your indent ${ind.no}` : `sent back your indent ${ind.no}: ${note}`, ref);
    if (status === 'approved') notify(usersWithPerm('purchasing'), user, `approved indent ${ind.no} (${plural(ind.lines.length, 'item')}, needed by ${ind.neededBy}) — ready to order`, ref);
  } else if (status === 'cancelled') {
    if (ind.requestedBy !== user.id && !can(user, 'manage')) throw new HttpError(403, 'Only the person who raised it, or a manager, can cancel an indent.');
    if (['cancelled', 'closed'].includes(ind.status)) throw conflict(`${ind.no} is already ${ind.status}.`);
    if (prog.pos.length) throw conflict(`${ind.no} has purchase orders (${prog.pos.map((p) => p.no).join(', ')}). Cancel those first, or close the indent.`);
    ind.status = 'cancelled';
    indentEvent(ind, user, 'cancelled', note);
    log(user, `cancelled indent ${ind.no}`, ref);
    notify([ind.requestedBy, ...(prog.stage === 'submitted' ? [] : usersWithPerm('purchasing'))], user, `cancelled indent ${ind.no}`, ref);
  } else {
    if (!can(user, 'purchasing') && !can(user, 'manage')) throw new HttpError(403, 'Only procurement or a manager can close an indent.');
    if (ind.status !== 'approved') throw conflict(`${ind.no} is ${ind.status}, so it can't be closed.`);
    if (!note && prog.stage !== 'received') throw bad('Say why the rest is no longer needed.');
    ind.status = 'closed';
    indentEvent(ind, user, 'closed', note);
    log(user, `closed indent ${ind.no}${note ? `: ${note}` : ''}`, ref);
    notify(ind.requestedBy, user, `closed your indent ${ind.no}${note ? `: ${note}` : ''}`, ref);
  }
  stamp(ind, user);
  save();
  return { db };
}

// POST /api/indents/:id/order { orders: [{ vendorId, expectedDate, lines: [{ itemId, qty, unitPrice }] }] }
// Makes one draft purchase order per vendor; procurement places them as usual (approval limit applies).
function orderIndent(req, { id }, body) {
  const user = currentUser(req);
  requirePerm(user, 'purchasing');
  const ind = mustFind('indents', id);
  if (ind.status !== 'approved') throw conflict(`${ind.no} is ${ind.status === 'submitted' ? 'waiting for approval' : ind.status}, so it can't be ordered.`);
  const orders = Array.isArray(body.orders) ? body.orders.filter((o) => o && Array.isArray(o.lines) && o.lines.some((l) => Number(l.qty) > 0)) : [];
  if (!orders.length) throw bad('Choose a vendor and quantity for at least one item.');
  const vendors = orders.map((o) => o.vendorId);
  if (new Set(vendors).size !== vendors.length) throw bad('Put all the items for one vendor on one order.');
  const made = [];
  for (const o of orders) {
    const po = cleanPO({ id: newId('po'), no: nextNo('purchaseOrders', 'PO-', 4), vendorId: o.vendorId, orderDate: todayISO(), expectedDate: o.expectedDate, status: 'draft', taskId: ind.taskId, notes: str(o.notes, 2000) || `Against indent ${ind.no}${ind.purpose ? ` — ${ind.purpose}` : ''}`, lines: o.lines, createdBy: user.id, indentId: ind.id }, null);
    stamp(po, user);
    db.purchaseOrders.push(po);
    made.push(po);
  }
  indentEvent(ind, user, 'po_drafted', made.map((p) => p.no).join(', '));
  log(user, `drafted ${made.map((p) => p.no).join(', ')} from indent ${ind.no}`, { type: 'indents', id });
  notify(ind.requestedBy, user, `is ordering your indent ${ind.no}: drafted ${made.map((p) => `${p.no} (${find('vendors', p.vendorId)?.name || 'vendor'})`).join(', ')}`, { type: 'indents', id });
  save();
  return { db, created: made.map((p) => p.id) };
}

// ---------------------------------------------------------------------------------------
// Floors: POST /api/locations/bulk { block, names: [...] } adds several floors to a block at once.

function addLocations(req, params, body) {
  const user = currentUser(req);
  requirePerm(user, 'schedule');
  const block = str(body.block, 100);
  const names = (Array.isArray(body.names) ? body.names : []).map((n) => str(n, 100)).filter(Boolean);
  if (!names.length) throw bad('List at least one floor or unit.');
  if (names.length > 300) throw bad('Add up to 300 at a time.');
  const taken = new Set(db.locations.filter((l) => l.block.toLowerCase() === block.toLowerCase()).map((l) => l.name.toLowerCase()));
  const dup = names.filter((n, i) => taken.has(n.toLowerCase()) || names.findIndex((x) => x.toLowerCase() === n.toLowerCase()) !== i);
  if (dup.length) throw conflict(`${block || 'This block'} already has ${[...new Set(dup)].slice(0, 5).join(', ')}.`);
  for (const name of names) db.locations.push(cleanLocation({ id: newId('loc'), block, name }));
  log(user, `added ${names.length} location(s)${block ? ` to ${block}` : ''}: ${names.slice(0, 6).join(', ')}${names.length > 6 ? '…' : ''}`);
  save();
  return { db };
}

// Apply a template: POST /api/templates/:id/apply { locationIds: [in building order], after: [taskIds], chain }.
// Makes one task per activity per location. Activities wait on earlier activities on the same floor,
// and (with chain on) on the listed activities of the previous location in the list. Activities that
// would otherwise wait on nothing wait on `after` (e.g. the structure sign-off), if given.
function applyTemplate(req, { id }, body) {
  const user = currentUser(req);
  requirePerm(user, 'schedule');
  const tpl = mustFind('templates', id);
  const locs = refs('locations', body.locationIds, 'Location').map((lid) => find('locations', lid));
  if (!locs.length) throw bad('Choose at least one floor or unit.');
  if (locs.length * tpl.steps.length > 3000) throw bad(`That would make ${locs.length * tpl.steps.length} tasks. Apply it to fewer floors at a time.`);
  const after = refs('tasks', body.after, 'Start after');
  const chain = body.chain !== false && body.chain !== 'false';
  const already = locs.filter((l) => db.tasks.some((t) => t.templateId === tpl.id && t.locationId === l.id));
  if (already.length) throw conflict(`“${tpl.name}” is already on ${already.slice(0, 5).map(locationLabel).join(', ')}${already.length > 5 ? ` and ${already.length - 5} more` : ''}. Leave ${already.length > 1 ? 'those' : 'that'} out.`);
  // The floor below the first one chosen: if the template is already on it, chain onto it.
  let prevMap = null;
  if (chain && body.prevLocationId) {
    const prevTasks = db.tasks.filter((t) => t.templateId === tpl.id && t.locationId === body.prevLocationId);
    if (prevTasks.length) prevMap = Object.fromEntries(tpl.steps.map((st, i) => [i + 1, prevTasks.find((t) => t.activity === st.name)?.id]).filter(([, v]) => v));
  }
  const made = [];
  for (const loc of locs) {
    const map = {};
    tpl.steps.forEach((st, i) => {
      const pre = st.after.map((n) => map[n]);
      if (chain && prevMap) for (const n of st.afterPrev) if (prevMap[n]) pre.push(prevMap[n]);
      if (!pre.length) pre.push(...after);
      const t = cleanTask({ id: newId('t'), no: nextNo('tasks', 'T-', 3), name: `${st.name} — ${locationLabel(loc)}`, phaseId: st.phaseId, duration: st.duration, lag: st.lag, prerequisites: [...new Set(pre)], qcRequired: st.qcRequired, weather: st.weather, locationId: loc.id, templateId: tpl.id, activity: st.name }, null);
      stamp(t, user);
      db.tasks.push(t);
      map[i + 1] = t.id;
      made.push(t);
    });
    prevMap = map;
  }
  log(user, `applied template ${tpl.no} “${tpl.name}” to ${plural(locs.length, 'location')}: ${made.length} tasks (${made[0].no}–${made.at(-1).no})`, { type: 'tasks', id: made[0].id });
  save();
  return { db, created: made.map((t) => t.id) };
}

// ---------------------------------------------------------------------------------------
// Duplicate tasks: POST /api/tasks/duplicate
//   { taskIds, locationIds, prereqs: 'floor' | 'same' | 'none', chain, materials, owner: 'same' | 'none', gates }
// Copies the chosen tasks onto each chosen floor (or once in place when no floor is given). Links between
// the copied tasks are kept within each floor. 'floor' points other prerequisites on the source floor at
// the same activity on the new floor (kept as they are when that floor has none); 'same' keeps them as
// they are; 'none' drops them. With chain on, each copy also waits for the same task on the floor before.

/** A task's name without its floor: "Slab — Tower A · 3rd floor" → "Slab" (its own floor first, then any floor's name). */
const baseName = (t) => {
  const own = t.locationId && find('locations', t.locationId);
  for (const loc of [own, ...db.locations].filter(Boolean)) {
    for (const suffix of [` — ${locationLabel(loc)}`, ` - ${locationLabel(loc)}`, ` — ${loc.name}`, ` - ${loc.name}`]) if (t.name.endsWith(suffix)) return t.name.slice(0, -suffix.length);
  }
  return t.name;
};
const activityKey = (t) => (t.activity || baseName(t)).trim().toLowerCase();

function duplicateTasks(req, params, body) {
  const user = currentUser(req);
  requirePerm(user, 'schedule');
  const src = refs('tasks', body.taskIds, 'Task').map((id) => find('tasks', id));
  if (!src.length) throw bad('Choose at least one task to copy.');
  for (const t of src) requireInScope(user, 'tasks', t);
  const locs = refs('locations', body.locationIds, 'Floor').map((id) => find('locations', id));
  const mode = oneOf(body.prereqs || 'floor', ['floor', 'same', 'none'], 'Prerequisites');
  const chain = flag(body.chain, false);
  const withMaterials = flag(body.materials, true);
  const keepOwner = (body.owner || 'same') === 'same';
  const targets = locs.length ? locs : [null];
  if (src.length * targets.length > 3000) throw bad(`That would make ${src.length * targets.length} tasks. Copy to fewer floors at a time.`);
  // Copy in dependency order, so links between the copied tasks can be remapped.
  const order = topoOrder(db.tasks).order?.filter((id) => src.some((t) => t.id === id)) || src.map((t) => t.id);
  const ordered = order.map((id) => find('tasks', id));
  const made = [];
  const notes = [];
  let prevCopy = Object.fromEntries(src.map((t) => [t.id, t.id])); // for chain: the copy on the floor before
  for (const loc of targets) {
    const map = {};
    for (const t of ordered) {
      const pre = [];
      for (const p of t.prerequisites) {
        if (map[p]) pre.push(map[p]);
        else if (mode === 'same') pre.push(p);
        else if (mode === 'floor') {
          const pt = find('tasks', p);
          if (loc && pt?.locationId && pt.locationId === t.locationId) {
            const twin = db.tasks.find((x) => x.locationId === loc.id && activityKey(x) === activityKey(pt));
            if (twin) pre.push(twin.id);
            else notes.push(`${pt.no} has no match on ${locationLabel(loc)}`);
          } else pre.push(p);
        }
      }
      if (chain && prevCopy[t.id]) pre.push(prevCopy[t.id]);
      const name = loc ? `${baseName(t)} — ${locationLabel(loc)}` : `${t.name} (copy)`;
      const copy = cleanTask(
        {
          id: newId('t'),
          no: nextNo('tasks', 'T-', 3),
          name: name.slice(0, 200),
          phaseId: t.phaseId,
          duration: t.duration,
          lag: t.lag,
          budget: t.budget,
          prerequisites: [...new Set(pre)],
          qcRequired: t.qcRequired,
          weather: t.weather,
          notes: t.notes,
          ownerId: keepOwner && activeUser(t.ownerId) ? t.ownerId : null,
          locationId: loc ? loc.id : t.locationId,
          templateId: t.templateId,
          activity: t.activity || baseName(t),
          gates: t.gates,
          materials: withMaterials ? t.materials : [],
          createdBy: user.id,
          copiedFrom: t.id,
        },
        null,
      );
      stamp(copy, user);
      db.tasks.push(copy);
      map[t.id] = copy.id;
      made.push(copy);
    }
    prevCopy = map;
  }
  const where = locs.length ? `to ${plural(locs.length, 'floor')} (${locs.slice(0, 4).map(locationLabel).join(', ')}${locs.length > 4 ? '…' : ''})` : 'in place';
  log(user, `copied ${plural(src.length, 'task')} ${where}: ${made.length} new (${made[0].no}–${made.at(-1).no})`, { type: 'tasks', id: made[0].id });
  for (const c of made) if (c.ownerId) notify(c.ownerId, user, `made you owner of ${taskLabel(c)} (copied)`, { type: 'tasks', id: c.id });
  save();
  return { db, created: made.map((t) => t.id), notes: [...new Set(notes)].slice(0, 10) };
}

// Bulk edit: POST /api/tasks/bulk { taskIds, set: { ownerId, phaseId, locationId, duration, lag, qcRequired, weather }, delete }
// Every task is changed through the same checks as a single edit; if any fails nothing is changed.
const BULK_FIELDS = ['ownerId', 'phaseId', 'locationId', 'duration', 'lag', 'qcRequired', 'weather'];
function bulkTasks(req, params, body) {
  const user = currentUser(req);
  requirePerm(user, 'schedule');
  const list = refs('tasks', body.taskIds, 'Task').map((id) => find('tasks', id));
  if (!list.length) throw bad('Choose at least one task.');
  for (const t of list) requireInScope(user, 'tasks', t);
  if (body.delete === true) {
    const ids = new Set(list.map((t) => t.id));
    for (const t of list) {
      // Links among the tasks being deleted don't count.
      const outside = db.tasks.filter((x) => !ids.has(x.id) && x.prerequisites.includes(t.id));
      if (outside.length) throw conflict(`${outside.slice(0, 5).map((x) => x.no).join(', ')} ${outside.length === 1 ? 'depends' : 'depend'} on ${t.no}. Remove it from their prerequisites, or delete them too.`);
      const all = db.tasks;
      db.tasks = all.filter((x) => !ids.has(x.id) || x.id === t.id); // dependents being deleted too don't block
      const blocker = deleteBlocker('tasks', t);
      db.tasks = all;
      if (blocker) throw conflict(blocker);
    }
    db.tasks = db.tasks.filter((t) => !ids.has(t.id));
    for (const t of list) {
      dropPhotosOf('tasks', t.id);
      for (const d of db.drawings) d.taskIds = d.taskIds.filter((x) => x !== t.id);
      for (const p of db.purchaseOrders) if (p.taskId === t.id) p.taskId = null;
    }
    log(user, `deleted ${plural(list.length, 'task')}: ${list.slice(0, 8).map((t) => t.no).join(', ')}${list.length > 8 ? '…' : ''}`);
    save();
    return { db };
  }
  const set = Object.fromEntries(Object.entries(body.set || {}).filter(([k]) => BULK_FIELDS.includes(k)));
  if (!Object.keys(set).length) throw bad('Choose what to change.');
  for (const prev of list) {
    const doc = cleanTask({ ...prev, ...set, id: prev.id, no: prev.no }, prev);
    stamp(doc, user);
    db.tasks[db.tasks.indexOf(prev)] = doc;
    afterChange('tasks', prev, doc, user);
  }
  const label = { ownerId: 'owner', phaseId: 'phase', locationId: 'floor', duration: 'duration', lag: 'wait', qcRequired: 'QC', weather: 'weather sensitivity' };
  log(user, `changed ${Object.keys(set).map((k) => label[k]).join(', ')} on ${plural(list.length, 'task')}: ${list.slice(0, 8).map((t) => t.no).join(', ')}${list.length > 8 ? '…' : ''}`, { type: 'tasks', id: list[0].id });
  save();
  return { db };
}

// ---------------------------------------------------------------------------------------
// QC entries: POST /api/tasks/:id/qc { kind: 'inspection' | 'repair', result, notes, date }.
// Inspections need the "qc" permission; a repair can be logged by the site (sitelog), the planner
// (schedule) or QC. Entries can be queued offline on a phone, so the date is the day it happened.

function qcEntry(req, { id }, body) {
  const user = currentUser(req);
  const task = mustFind('tasks', id);
  requireInScope(user, 'tasks', task);
  // The app resends an entry if the answer was lost: the same clientId means it's already recorded.
  // Checked first, since the first copy may have moved the task on (e.g. passed it).
  const clientId = typeof body.clientId === 'string' && /^[\w-]{8,60}$/.test(body.clientId) ? body.clientId : null;
  const already = clientId && db.inspections.find((r) => r.clientId === clientId && r.by === user.id);
  if (already) return { db, created: already.id };
  const kind = oneOf(body.kind, ['inspection', 'repair'], 'Entry');
  if (kind === 'inspection') requirePerm(user, 'qc');
  else if (!['qc', 'sitelog', 'schedule'].some((p) => can(user, p))) throw new HttpError(403, "Your role isn't allowed to log repairs.");
  if (!task.qcRequired) throw conflict(`${task.no} doesn't need QC. Switch it on with Edit first.`);
  if (task.status !== 'done') throw conflict(`${task.no} isn't complete yet — QC starts once the work is marked complete.`);
  const q = qcOf(task);
  if (q.cleared) throw conflict(`${task.no} has already passed QC.`);
  if (kind === 'inspection' && q.next.kind === 'repair') throw conflict(`${task.no} failed its last QC check. Log the repair before it is checked again.`);
  if (kind === 'repair' && q.next.kind !== 'repair') throw conflict(`${task.no} is waiting for a QC ${q.next.kind === 'recheck' ? 're-check' : 'inspection'}, not a repair.`);
  const today = todayISO();
  const when = date(body.date, 'Date') || today;
  const last = q.steps.at(-1).actual;
  if (when > today) throw bad("The date can't be in the future.");
  if (when < last) throw bad(`The date can't be before ${last}, when the previous step happened.`);
  const result = kind === 'inspection' ? oneOf(body.result, ['pass', 'fail'], 'Result') : null;
  const notes = str(body.notes, 2000);
  if (result === 'fail' && notes.length < 3) throw bad('Say what needs to be fixed.');
  const rec = { id: newId('qc'), no: nextNo('inspections', 'QC-', 4), taskId: task.id, kind, result, notes, date: when, by: user.id, at: new Date().toISOString(), ...(clientId ? { clientId } : {}) };
  db.inspections.push(rec);
  const after = qcOf(task);
  const ref = { type: 'tasks', id: task.id };
  const step = q.next.kind === 'recheck' ? 'QC re-check' : 'QC inspection';
  if (kind === 'repair') {
    log(user, `logged the repair on ${task.no} after QC`, ref);
    const inspector = [...inspectionsOf(task.id)].reverse().find((r) => r.kind === 'inspection')?.by;
    notify(activeUser(inspector) ? inspector : usersWithPerm('qc'), user, `repaired ${taskLabel(task)} — QC re-check due ${after.next?.due}`, ref);
  } else if (result === 'pass') {
    log(user, `passed ${task.no} in ${step}`, ref);
    notify(task.ownerId, user, `passed your task ${taskLabel(task)} in ${step}`, ref);
    if (qcSettings(db.project).hold) taskUnlocked(task, user);
  } else {
    log(user, `failed ${task.no} in ${step}: ${notes}`, ref);
    notify(task.ownerId || usersWithPerm('manage'), user, `failed ${taskLabel(task)} in ${step} — repair due ${after.next?.due}: ${notes}`, ref);
  }
  save();
  return { db, created: rec.id };
}

/** Undo the latest QC entry on a task (a mistake): by whoever made it, or someone who can manage. */
function deleteInspection(req, { id }) {
  const user = currentUser(req);
  const rec = mustFind('inspections', id);
  if (rec.by !== user.id && !can(user, 'manage')) throw new HttpError(403, 'Only the person who made a QC entry, or a manager, can remove it.');
  const latest = inspectionsOf(rec.taskId).at(-1);
  if (latest !== rec) throw conflict('Only the latest QC entry on a task can be removed.');
  const task = find('tasks', rec.taskId);
  if (rec.result === 'pass' && qcSettings(db.project).hold) {
    const started = db.tasks.filter((x) => x.prerequisites.includes(rec.taskId) && x.status !== 'not_started');
    if (started.length) throw conflict(`${started.map((x) => x.no).join(', ')} already started because ${task?.no} passed QC, so the pass stays.`);
  }
  db.inspections = db.inspections.filter((r) => r !== rec);
  dropPhotosOf('inspections', rec.id);
  log(user, `removed ${rec.no} (${rec.kind === 'repair' ? 'repair' : `QC ${rec.result}`}) from ${task?.no}`, { type: 'tasks', id: rec.taskId });
  save();
  return { db };
}

function cleanGateSettings(g) {
  const d = gateSettings({});
  const days = (k, label) => (g?.[k] === '' || g?.[k] == null ? d[k] : int(g[k], label, 0, 180));
  return { mode: oneOf(g?.mode || d.mode, ['block', 'warn', 'off'], 'Start gates'), drawingDays: days('drawingDays', 'Drawing needed (days before start)'), orderBuffer: days('orderBuffer', 'Extra days to order'), woDays: days('woDays', 'Work order needed (days before start)') };
}

function cleanQcSettings(q) {
  const d = qcSettings({});
  const days = (k, label) => (q?.[k] === '' || q?.[k] == null ? d[k] : int(q[k], label, 0, 60));
  const bool = (k) => (q?.[k] == null ? d[k] : q[k] === true || q[k] === 'true');
  return { inspectDays: days('inspectDays', 'Inspection within'), repairDays: days('repairDays', 'Repair within'), recheckDays: days('recheckDays', 'Re-check within'), hold: bool('hold'), newTasks: bool('newTasks') };
}

// ---------------------------------------------------------------------------------------
// Projects: the portfolio (every project you can open, with its headline numbers), creating a project
// (optionally copying its set-up from another), and archiving one.

/** Cost & budget figures for the current project: costReport() with the derived lookups it needs. */
function projectCost(sched, today) {
  const map = (xs) => new Map((xs || []).map((x) => [x.id, x]));
  const vendors = map(db.vendors);
  const d = {
    sched,
    today,
    items: map(db.items),
    workers: map(db.workers),
    vendors,
    phaseList: [...db.phases].sort((a, b) => a.order - b.order),
  };
  d.poTax = (po, field) => poTax(po, vendors.get(po.vendorId), db.project, field);
  d.poTotal = (po) => d.poTax(po).total;
  d.poReceivedValue = (po) => d.poTax(po, 'receivedQty').total;
  return costReport(db, d);
}

/**
 * The worked-out schedule for the tasks this person can see: the phone app has no scheduler of its own,
 * so it reads dates, state and lateness from here to put each person's work in order of priority.
 */
function taskPlan(req) {
  const viewer = currentUser(req);
  const today = todayISO();
  const s = computeSchedule(db.project, db.tasks, today, { release: qcRelease(qcIndex(db, today)) });
  const seen = scopedData(cur().data, viewer, accessFor(viewer), { manage: can(viewer, 'manage') }).tasks || [];
  const plan = {};
  for (const t of seen) {
    const n = s.byId[t.id];
    if (!n) continue;
    plan[t.id] = { start: n.start, finish: n.finish, baselineFinish: n.baselineFinish, state: n.state, overdue: !!n.overdue, critical: !!n.critical, float: n.float, lagUntil: n.lagUntil || null, blockedBy: n.blockedBy };
  }
  return { today, plan };
}

/** Headline numbers for the current project. */
function projectSummary(viewer) {
  const today = todayISO();
  const qc = qcIndex(db, today);
  const s = computeSchedule(db.project, db.tasks, today, { release: qcRelease(qc) });
  const tasks = db.tasks;
  // The same figures as the project's Cost & budget page (spent so far, forecast final cost).
  const C = tasks.length ? projectCost(s, today) : null;
  const qcOpen = [...qc.values()].filter((q) => q.next);
  const inds = db.indents.map((i) => indentProgress(i, db.purchaseOrders, today));
  return {
    id: curId(),
    name: db.project.name,
    client: db.project.client || '',
    location: db.project.location || '',
    currency: db.project.currency || 'INR',
    locale: db.project.locale || '',
    startDate: db.project.startDate,
    progressPct: Math.round(s.progressPct * 10) / 10,
    forecastFinish: s.forecastFinish,
    baselineFinish: s.baselineFinish,
    slipDays: s.slipDays,
    tasks: tasks.length,
    done: tasks.filter((t) => t.status === 'done').length,
    running: tasks.filter((t) => t.status === 'in_progress').length,
    overdue: s.counts.overdue || 0,
    budget: db.project.budget || 0,
    costToDate: C ? Math.round(C.spent.total) : 0,
    costTarget: C ? Math.round(C.target) : db.project.budget || 0,
    forecastCost: C ? Math.round(C.eac) : 0,
    qcOpen: qcOpen.length,
    qcLate: qcOpen.filter((q) => q.next.lateBy > 0).length,
    indentsWaiting: inds.filter((x) => x.stage === 'submitted').length,
    indentsLate: inds.filter((x) => x.late).length,
    latePOs: db.purchaseOrders.filter((p) => ['ordered', 'partially_received'].includes(p.status) && p.expectedDate < today).length,
    unread: db.notifications.filter((n) => n.userId === viewer.id && !n.read).length,
    role: db.roles.find((r) => r.id === projectRoleId(viewer))?.name || '',
    lastActivity: db.activity[0]?.at || null,
  };
}

function listProjects(req) {
  const user = currentUser(req);
  const out = [];
  for (const entry of main.data.projects) {
    if (!canOpen(user, entry.id)) continue;
    out.push({ ...inProject(entry.id, () => projectSummary(user)), archived: !!entry.archived, createdAt: entry.createdAt });
  }
  return { projects: out };
}

// POST /api/projects { name, client, location, startDate, currency, copyFrom, copy: [phases, calendar,
//   settings, vendors, items, templates, workforce] } — a blank project, with the chosen set-up copied.
const COPY_PARTS = ['phases', 'calendar', 'settings', 'vendors', 'items', 'templates', 'workforce'];
function createProject(req, params, body) {
  const user = currentUser(req);
  requireGlobalAdmin(user);
  const name = reqStr(body.name, 'Project name', 120);
  if (main.data.projects.some((p) => p.name.toLowerCase() === name.toLowerCase())) throw conflict(`There is already a project called “${name}”.`);
  const startDate = date(body.startDate, 'Start date', true);
  const copy = new Set((Array.isArray(body.copy) ? body.copy : []).filter((x) => COPY_PARTS.includes(x)));
  const from = body.copyFrom ? main.data.projects.find((p) => p.id === body.copyFrom) : null;
  if (body.copyFrom && !from) throw bad('The project to copy from no longer exists.');
  if (from && !canOpen(user, from.id)) throw new HttpError(403, "You can't open the project to copy from.");
  const src = from ? projects.get(from.id).data : null;
  const id = `p-${crypto.randomUUID().slice(0, 8)}`;
  const blank = buildBlankDb(todayISO());
  const data = stripShared(blank);
  data.project = { ...blank.project, name, client: str(body.client, 200), location: str(body.location, 200), startDate, currency: str(body.currency, 3).toUpperCase() || src?.project.currency || 'INR', locale: src?.project.locale || '' };
  if (!/^[A-Z]{3}$/.test(data.project.currency)) throw bad('Currency must be a 3-letter code such as INR.');
  const clone = (v) => JSON.parse(JSON.stringify(v ?? null));
  if (src) {
    if (copy.has('phases')) data.phases = clone(src.phases);
    if (copy.has('calendar')) Object.assign(data.project, clone({ weeklyOff: src.project.weeklyOff || [], holidays: src.project.holidays || [], slowPeriods: src.project.slowPeriods || [] }));
    if (copy.has('settings')) {
      for (const k of ['gstState', 'gstInCost', 'ewayThreshold', 'billing', 'poApprovalLimit', 'qc', 'indentApproval', 'startGates', 'uploadRules']) if (src.project[k] !== undefined) data.project[k] = clone(src.project[k]);
    }
    // Vendors' price lists point at items, so copying vendors copies the items too (with no stock).
    if (copy.has('items') || copy.has('vendors')) data.items = clone(src.items).map((it) => ({ ...it, onHand: 0 }));
    if (copy.has('vendors')) data.vendors = clone(src.vendors);
    if (copy.has('templates')) {
      data.templates = clone(src.templates || []);
      for (const t of data.templates) for (const st of t.steps) if (!data.phases.some((p) => p.id === st.phaseId)) st.phaseId = data.phases[0].id;
    }
    if (copy.has('workforce')) {
      data.workers = clone(src.workers);
      data.labourContractors = clone(src.labourContractors || []);
    }
    const c = src.counters || {};
    data.counters = { items: data.items.length ? c.items || 0 : 0, vendors: data.vendors.length ? c.vendors || 0 : 0, workers: data.workers.length ? c.workers || 0 : 0, labourContractors: data.labourContractors.length ? c.labourContractors || 0 : 0, templates: (data.templates || []).length ? c.templates || 0 : 0 };
  }
  const entry = { id, name, file: `projects/${id}.db`, createdAt: new Date().toISOString(), createdBy: user.id, archived: false };
  main.data.projects.push(entry);
  const { p } = openProject(entry);
  p.data = data;
  inProject(id, () => {
    normalize();
    upgrade();
    log(user, `created the project${from ? ` (set-up copied from ${from.name}: ${[...copy].join(', ') || 'nothing'})` : ''}`);
    save();
  });
  log(user, `created project “${name}”`);
  save();
  return { created: id };
}

// PATCH /api/projects/:id { archived } — archived projects leave the project switcher but stay readable.
function updateProjectEntry(req, { id }, body) {
  const user = currentUser(req);
  requireGlobalAdmin(user);
  const entry = main.data.projects.find((p) => p.id === id);
  if (!entry) throw new HttpError(404, 'Project not found.');
  if (body.archived != null) {
    const archived = body.archived === true || body.archived === 'true';
    if (archived && !main.data.projects.some((p) => !p.archived && p.id !== id)) throw conflict('Keep at least one project open.');
    entry.archived = archived;
    log(user, `${archived ? 'archived' : 'reopened'} project “${entry.name}”`);
  }
  save();
  return { db };
}

function reviewDrawing(req, { id }, body) {
  const user = currentUser(req);
  requirePerm(user, 'drawings_review');
  const drawing = mustFind('drawings', id);
  const rev = drawing.revisions[drawing.revisions.length - 1];
  if (!rev) throw conflict('Upload a file before reviewing.');
  const decision = oneOf(body.decision, ['approved', 'changes_requested'], 'Decision');
  const note = str(body.note, 2000);
  if (decision === 'changes_requested' && !note) throw bad('Say what needs to change so the architect can revise the drawing.');
  rev.status = decision;
  rev.reviewedBy = user.id;
  rev.reviewedAt = new Date().toISOString();
  rev.reviewNote = note;
  log(user, `${decision === 'approved' ? 'approved' : 'requested changes on'} ${drawing.no} rev ${rev.rev}`, { type: 'drawings', id });
  const ref = { type: 'drawings', id };
  if (decision === 'approved') {
    notify(rev.uploadedBy, user, `approved ${drawing.no} rev ${rev.rev} “${drawing.title}” for construction`, ref);
    notify(drawing.taskIds.map(ownerOf), user, `approved ${drawing.no} rev ${rev.rev} “${drawing.title}” for construction — build your task to this revision`, ref);
  } else notify(rev.uploadedBy, user, `requested changes on ${drawing.no} rev ${rev.rev}: ${note}`, ref);
  stamp(drawing, user);
  save();
  return { db };
}

function addComment(req, { id }, body) {
  const user = currentUser(req);
  requirePerm(user, 'drawings_comment');
  const drawing = mustFind('drawings', id);
  const rev = str(body.rev, 4);
  if (!drawing.revisions.some((r) => r.rev === rev)) throw bad('Unknown revision.');
  const pin = body.x != null && body.y != null;
  const comment = {
    id: newId('dc'),
    drawingId: id,
    rev,
    x: pin ? num(body.x, 'x', 0, 1) : null,
    y: pin ? num(body.y, 'y', 0, 1) : null,
    text: reqStr(body.text, 'Comment', 2000),
    authorId: user.id,
    at: new Date().toISOString(),
    status: 'open',
  };
  db.drawingComments.push(comment);
  log(user, `commented on ${drawing.no} rev ${rev}`, { type: 'drawings', id });
  const uploader = drawing.revisions.find((r) => r.rev === rev)?.uploadedBy;
  const thread = db.drawingComments.filter((c) => c.drawingId === id && c.status === 'open').map((c) => c.authorId);
  notify([uploader, ...thread], user, `commented on ${drawing.no} rev ${rev}: “${comment.text.length > 90 ? `${comment.text.slice(0, 90)}…` : comment.text}”`, { type: 'drawings', id });
  save();
  return { db };
}

function updateComment(req, { id }, body) {
  const user = currentUser(req);
  requirePerm(user, 'drawings_comment');
  const c = mustFind('drawingComments', id);
  c.status = oneOf(body.status, ['open', 'resolved'], 'Status');
  const drawing = find('drawings', c.drawingId);
  log(user, `${c.status === 'resolved' ? 'resolved' : 'reopened'} a comment on ${drawing?.no}`, { type: 'drawings', id: c.drawingId });
  notify(c.authorId, user, `${c.status === 'resolved' ? 'resolved' : 'reopened'} your comment on ${drawing?.no}`, { type: 'drawings', id: c.drawingId });
  save();
  return { db };
}

function deleteComment(req, { id }) {
  const user = currentUser(req);
  const c = mustFind('drawingComments', id);
  if (c.authorId !== user.id && !can(user, 'admin')) throw new HttpError(403, 'Only the author or an administrator can delete this comment.');
  db.drawingComments = db.drawingComments.filter((x) => x.id !== id);
  save();
  return { db };
}

function updateRole(req, { id }, body) {
  const user = currentUser(req);
  requireGlobalAdmin(user);
  const role = mustFind('roles', id);
  const valid = PERMISSIONS.map((p) => p.key);
  let perms = Array.isArray(body.permissions) ? body.permissions.filter((p) => valid.includes(p)) : role.permissions;
  if (id === 'admin' && !perms.includes('admin')) throw conflict('The Administrator role must keep administration rights.');
  role.permissions = [...new Set(perms)];
  if (body.description != null) role.description = str(body.description, 300);
  let what = 'permissions';
  if (body.scope != null || body.views !== undefined) {
    if (id === 'admin') throw conflict('Administrators always see everything.');
    if (body.scope != null) role.scope = oneOf(body.scope, SCOPES.map(([k]) => k), 'What they see');
    if (body.views !== undefined) role.views = body.views === null ? null : [...new Set((Array.isArray(body.views) ? body.views : []).filter((v) => VIEW_IDS.includes(v)))];
    what = 'what they see';
  }
  log(user, `changed ${what} for the ${role.name} role`);
  save();
  return { db };
}

function cleanHolidays(list) {
  const out = new Map();
  for (const h of Array.isArray(list) ? list : []) {
    if (!h || !h.date) continue;
    const d = date(h.date, 'Holiday date', true);
    out.set(d, { date: d, name: str(h.name, 80) || 'Holiday' });
  }
  if (out.size > 300) throw bad('Up to 300 holidays.');
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// Slow periods: dates when work goes slower (monsoon for outdoor work, festivals when labour goes home).
function cleanSlowPeriods(list) {
  const out = [];
  for (const p of Array.isArray(list) ? list : []) {
    if (!p || (!p.from && !p.to && !p.name)) continue;
    const name = str(p.name, 80) || 'Slow period';
    const from = date(p.from, `${name}: from`, true);
    const to = date(p.to, `${name}: to`, true);
    if (to < from) throw bad(`${name}: the end date is before the start date.`);
    out.push({ name, from, to, output: int(p.output, `${name}: output %`, 10, 99), scope: oneOf(p.scope || 'all', ['all', 'outdoor'], `${name}: applies to`) });
  }
  if (out.length > 50) throw bad('Up to 50 slow periods.');
  return out.sort((a, b) => a.from.localeCompare(b.from));
}

function cleanBillingSettings(b) {
  const d = billingSettings({});
  const v = (k, label, max) => (b?.[k] === '' || b?.[k] == null ? d[k] : num(b[k], label, 0, max));
  return {
    tdsIndividual: v('tdsIndividual', 'TDS % (individual/HUF)', 100),
    tdsOther: v('tdsOther', 'TDS % (others)', 100),
    tdsNoPan: v('tdsNoPan', 'TDS % without PAN', 100),
    tdsSingle: v('tdsSingle', 'TDS single-bill limit', 1e10),
    tdsYear: v('tdsYear', 'TDS yearly limit', 1e12),
    retentionPct: v('retentionPct', 'Default retention %', 50),
    advanceRecoveryPct: v('advanceRecoveryPct', 'Default advance recovery %', 100),
  };
}

function updateProject(req, params, body) {
  const user = currentUser(req);
  requirePerm(user, 'admin');
  const p = {
    name: reqStr(body.name, 'Project name'),
    client: str(body.client, 200),
    location: str(body.location, 200),
    startDate: date(body.startDate, 'Start date', true),
    // Contractual handover date: the deadline the pace forecast and project buffer are measured against.
    targetHandover: 'targetHandover' in body ? date(body.targetHandover, 'Target handover') : db.project.targetHandover || null,
    // Contingency kept back when no handover date is set: this % of the planned duration.
    // A normal working day, in hours: the Calendar flags anyone assigned more than this in one day.
    dayHours: 'dayHours' in body ? (body.dayHours === '' || body.dayHours == null ? 8 : num(body.dayHours, 'Working hours per day', 1, 24)) : db.project.dayHours ?? 8,
    bufferPct: 'bufferPct' in body ? (body.bufferPct === '' || body.bufferPct == null ? 10 : num(body.bufferPct, 'Schedule buffer', 0, 100)) : db.project.bufferPct ?? 10,
    currency: str(body.currency, 3).toUpperCase() || 'INR',
    locale: oneOf(str(body.locale, 10), ['', 'en-IN', 'en-GB', 'en-US'], 'Number & date style'),
    siteLat: body.siteLat === '' || body.siteLat == null ? null : num(body.siteLat, 'Site latitude', -90, 90),
    siteLon: body.siteLon === '' || body.siteLon == null ? null : num(body.siteLon, 'Site longitude', -180, 180),
    siteLabel: str(body.siteLabel, 200),
    gstState: body.gstState ? oneOf(str(body.gstState, 2), GST_STATES.map(([c]) => c), 'Site GST state') : '',
    gstInCost: body.gstInCost !== false && body.gstInCost !== 'false',
    // Working calendar: weekday numbers that are off (0 = Sunday) and named holidays.
    weeklyOff: [...new Set((Array.isArray(body.weeklyOff) ? body.weeklyOff : body.weeklyOff == null || body.weeklyOff === '' ? [] : [body.weeklyOff]).map((x) => int(x, 'Weekly off day', 0, 6)))].sort(),
    holidays: cleanHolidays(body.holidays),
    slowPeriods: cleanSlowPeriods(body.slowPeriods),
    billing: cleanBillingSettings(body.billing),
    ewayThreshold: body.ewayThreshold === '' || body.ewayThreshold == null ? 50000 : num(body.ewayThreshold, 'E-way bill threshold', 0),
    // Purchase orders above this (incl. GST) need a manager's approval. 0 = no approval step.
    poApprovalLimit: body.poApprovalLimit === '' || body.poApprovalLimit == null ? 0 : num(body.poApprovalLimit, 'Approval needed above', 0),
    qc: body.qc == null ? db.project.qc || qcSettings({}) : cleanQcSettings(body.qc),
    // Indents need a manager's approval before they can be ordered.
    indentApproval: body.indentApproval == null ? db.project.indentApproval !== false : body.indentApproval !== false && body.indentApproval !== 'false',
    startGates: body.startGates == null ? db.project.startGates || { ...GATE_DEFAULTS } : cleanGateSettings(body.startGates),
    uploadRules: uploadRules(body.uploadRules == null ? db.project : { uploadRules: body.uploadRules }),
  };
  if (p.weeklyOff.length >= 7) throw bad('Leave at least one working day in the week.');
  if (p.targetHandover && p.targetHandover <= p.startDate) throw bad('The target handover must be after the start date.');
  if (!/^[A-Z]{3}$/.test(p.currency)) throw bad('Currency must be a 3-letter code such as USD, EUR, GBP or INR.');
  if ((p.siteLat == null) !== (p.siteLon == null)) throw bad('Set both latitude and longitude, or neither.');
  if (p.siteLat !== db.project.siteLat || p.siteLon !== db.project.siteLon) db.weather = null; // refetch for the new site
  const was = db.project.poApprovalLimit || 0;
  db.project = p;
  syncProjectName();
  log(user, 'updated project settings');
  if (was !== p.poApprovalLimit) {
    log(user, p.poApprovalLimit ? `set purchase order approval for orders above ${moneyText(p.poApprovalLimit)}` : 'switched off purchase order approval');
    notify([...usersWithPerm('purchasing'), ...usersWithPerm('manage')], user, p.poApprovalLimit ? `set purchase orders above ${moneyText(p.poApprovalLimit)} (incl. GST) to need a manager's approval` : 'switched off purchase order approval', null);
  }
  save();
  return { db };
}

// ---------------------------------------------------------------------------------------
// Site diary (daily logs): attendance → labour cost, materials used → stock movements,
// observed weather, and progress updates for running tasks — all saved in one transaction.

const CONDITIONS = ['clear', 'cloudy', 'rain', 'heavy_rain', 'frost', 'wind', 'heat'];

function cleanLog(m, prev = null) {
  const logDate = date(m.date, 'Date', true);
  if (logDate > todayISO()) throw bad("You can't write the diary for a future date.");
  if (db.dailyLogs.some((l) => l.date === logDate && l.id !== m.id)) throw conflict(`There is already a diary entry for ${logDate}. Open it and edit it instead.`);
  const w = m.weather || {};
  const attendance = new Map();
  for (const a of Array.isArray(m.attendance) ? m.attendance : []) {
    if (!a || !a.workerId) continue;
    const hours = optNum(a.hours, 'Hours', 0, 24);
    if (hours <= 0) continue;
    ref('workers', a.workerId, 'Worker');
    attendance.set(a.workerId, { workerId: a.workerId, hours, taskId: ref('tasks', a.taskId, 'Task', false) });
  }
  // Contractor labour by headcount. Each line keeps the day rate it was logged at.
  const headcount = new Map();
  for (const h of Array.isArray(m.headcount) ? m.headcount : []) {
    if (!h || !h.contractorId || !h.category) continue;
    const count = int(h.count, 'Headcount', 0, 2000);
    if (count <= 0) continue;
    const lc = mustFind('labourContractors', ref('labourContractors', h.contractorId, 'Labour contractor'));
    const r = lc.rates.find((x) => x.category === h.category);
    const old = prev?.headcount?.find((x) => x.contractorId === lc.id && x.category === h.category);
    if (!r && !old) throw bad(`${lc.name} has no rate for ${h.category}.`);
    const taskId = ref('tasks', h.taskId, 'Task', false);
    const key = `${lc.id}|${h.category}|${taskId || ''}`;
    const prior = headcount.get(key);
    headcount.set(key, { contractorId: lc.id, category: h.category, count: (prior?.count || 0) + count, rate: old ? old.rate : r.rate, taskId });
  }
  const materials = [];
  for (const l of Array.isArray(m.materials) ? m.materials : []) {
    if (!l || !l.itemId) continue;
    const q = num(l.qty, 'Material quantity', 0);
    if (q <= 0) continue;
    materials.push({ itemId: ref('items', l.itemId, 'Material'), qty: q, taskId: ref('tasks', l.taskId, 'Task', false) });
  }
  const progress = [];
  const before = (taskId) => prev?.progress?.find((x) => x.taskId === taskId)?.progress;
  for (const p of Array.isArray(m.progress) ? m.progress : []) {
    if (!p || !p.taskId || p.progress === '' || p.progress == null) continue;
    const t = mustFind('tasks', ref('tasks', p.taskId, 'Task'));
    const value = int(p.progress, 'Progress', 0, 100);
    // An older entry may keep what it recorded for a task that has since finished, but not change it.
    if (t.status !== 'in_progress' && before(t.id) !== value) throw conflict(`${t.no} isn't running, so its progress can't be updated from the diary.`);
    progress.push({ taskId: t.id, progress: value });
  }
  // The form only lists running tasks; keep what this entry recorded for tasks that have stopped since.
  for (const p of prev?.progress || []) {
    if (progress.some((x) => x.taskId === p.taskId)) continue;
    const t = find('tasks', p.taskId);
    if (t && t.status !== 'in_progress') progress.push(p);
  }
  return {
    id: m.id,
    date: logDate,
    authorId: m.authorId,
    weather: {
      condition: oneOf(w.condition || 'clear', CONDITIONS, 'Weather'),
      tempMax: w.tempMax === '' || w.tempMax == null ? null : num(w.tempMax, 'High temperature', -60, 60),
      tempMin: w.tempMin === '' || w.tempMin == null ? null : num(w.tempMin, 'Low temperature', -60, 60),
      rainMm: optNum(w.rainMm, 'Rainfall', 0, 1000),
      windKmh: optNum(w.windKmh, 'Wind', 0, 400),
    },
    hoursLost: optNum(m.hoursLost, 'Hours lost to weather', 0, 24),
    notes: str(m.notes, 4000),
    attendance: [...attendance.values()],
    headcount: (() => {
      const rows = [...headcount.values()];
      if (prev && prev.date !== logDate) assertHeadcountUnsettled(prev.date, prev.headcount, []);
      assertHeadcountUnsettled(logDate, prev && prev.date === logDate ? prev.headcount : [], rows);
      return rows;
    })(),
    materials,
    progress,
    createdAt: m.createdAt || new Date().toISOString(),
  };
}

const round3 = (n) => Math.round(n * 1000) / 1000;

// Material can leave the store for a task two ways: issued straight to the task (Issue to site, or
// Inventory → Adjust → remove to a task), or logged as used on it in the site diary. Diary usage on a
// task comes out of what was already issued to it first, so the same material isn't deducted twice;
// only the part beyond that is taken from stock. Usage on days before an issue was taken from stock at
// the time. On the day of an issue, the usage already in that day's diary when the issue was made
// (recorded on the issue as `usedSameDay`) was too; anything added to that day afterwards wasn't.

/** Diary usage on a task + material for one date (the diary has at most one entry per date). */
function diaryUsedOn(date, taskId, itemId) {
  const l = db.dailyLogs.find((x) => x.date === date);
  return round3((l?.materials || []).reduce((a, m) => a + (m.taskId === taskId && m.itemId === itemId ? m.qty : 0), 0));
}

/** The stock movements every diary entry should have: { logId → [{ itemId, qty (negative), date, note, userId }] }. */
function diaryMoves(logs) {
  const issuesOn = new Map(); // date -> [{ k, qty, before }]
  for (const mv of db.movements) {
    if (!(mv.qty < 0 && mv.ref?.type === 'tasks')) continue;
    if (!issuesOn.has(mv.date)) issuesOn.set(mv.date, []);
    issuesOn.get(mv.date).push({ k: `${mv.ref.id}|${mv.itemId}`, qty: -mv.qty, before: mv.usedSameDay || 0 });
  }
  const logsOn = new Map();
  for (const l of logs) logsOn.set(l.date, [...(logsOn.get(l.date) || []), l]);
  const dates = [...new Set([...logsOn.keys(), ...issuesOn.keys()])].sort();
  const pool = new Map(); // "taskId|itemId" -> issued to the task and not yet logged as used
  const add = (m, k, q) => m.set(k, round3((m.get(k) || 0) + q));
  const take = (k, q) => {
    const c = Math.min(pool.get(k) || 0, q);
    if (c > 0) add(pool, k, -c);
    return c;
  };
  const out = new Map(logs.map((l) => [l.id, []]));
  for (const date of dates) {
    const before = new Map(); // usage already logged this day when today's issue was made
    const pending = new Map(); // issued today: covers usage after that
    for (const { k, qty, before: b } of issuesOn.get(date) || []) {
      add(before, k, b);
      add(pending, k, qty);
    }
    for (const l of logsOn.get(date) || []) {
      for (const line of l.materials) {
        const item = find('items', line.itemId);
        const task = line.taskId && find('tasks', line.taskId);
        let covered = 0;
        if (task) {
          const k = `${task.id}|${line.itemId}`;
          const early = Math.min(before.get(k) || 0, line.qty);
          if (early > 0) {
            add(before, k, -early);
            covered += take(k, early); // only an earlier issue can cover it
          }
          if (!(before.get(k) > 0) && pending.has(k)) {
            add(pool, k, pending.get(k));
            pending.delete(k);
          }
          covered += take(k, round3(line.qty - early));
        }
        const deduct = round3(line.qty - covered);
        if (deduct <= 0) continue;
        const fromIssue = covered > 0 ? `; the other ${round3(covered)} ${item?.unit || ''} came from stock already issued to ${task.no}` : '';
        out.get(l.id).push({ itemId: line.itemId, qty: -deduct, date: l.date, userId: l.authorId, note: task ? `Used on ${taskLabel(task)} (site diary ${l.date})${fromIssue}` : `Used on site (site diary ${l.date})` });
      }
    }
    for (const [k, q] of pending) add(pool, k, q);
  }
  return out;
}

/**
 * Bring the diary's stock movements in line after an entry is saved or deleted. `logs` is the diary
 * as it will be; `touched` holds the entry before and/or after the change. Entries that share a
 * task + material with it are re-checked too, since what was issued to that task is shared.
 * Throws before changing anything if stock would go negative.
 */
function syncDiaryStock(logs, touched) {
  const pairs = new Set(touched.flatMap((l) => l.materials.filter((m) => m.taskId).map((m) => `${m.taskId}|${m.itemId}`)));
  const ids = new Set(touched.map((l) => l.id));
  for (const l of logs) if (l.materials.some((m) => m.taskId && pairs.has(`${m.taskId}|${m.itemId}`))) ids.add(l.id);
  const want = diaryMoves(logs);
  const have = new Map();
  for (const mv of db.movements) {
    if (mv.ref?.type !== 'dailyLogs' || !ids.has(mv.ref.id)) continue;
    if (!have.has(mv.ref.id)) have.set(mv.ref.id, []);
    have.get(mv.ref.id).push(mv);
  }
  const sig = (arr = []) => arr.map((m) => `${m.itemId}|${m.qty}|${m.date}|${m.note}`).sort().join('\n');
  const changed = [...ids].filter((id) => sig(want.get(id)) !== sig(have.get(id)));
  const delta = {};
  for (const id of changed) {
    for (const m of have.get(id) || []) delta[m.itemId] = (delta[m.itemId] || 0) - m.qty;
    for (const m of want.get(id) || []) delta[m.itemId] = (delta[m.itemId] || 0) + m.qty;
  }
  const short = Object.entries(delta)
    .map(([id, dq]) => ({ item: find('items', id), dq: round3(dq) }))
    .filter(({ item, dq }) => item && dq < 0 && item.onHand + dq < -1e-9)
    .map(({ item, dq }) => `${item.name}: ${-dq} ${item.unit} to take, only ${item.onHand} in stock`);
  if (short.length) throw conflict(`Stock doesn't cover the materials logged. ${short.join('; ')}. Record the delivery first (Purchase orders → Receive, or Inventory → Adjust).`);
  for (const [id, dq] of Object.entries(delta)) {
    const item = find('items', id);
    if (item) item.onHand = round3(item.onHand + dq);
  }
  const drop = new Set(changed.flatMap((id) => have.get(id) || []));
  db.movements = db.movements.filter((mv) => !drop.has(mv));
  for (const id of changed) for (const m of want.get(id) || []) db.movements.push({ id: newId('mv'), itemId: m.itemId, date: m.date, qty: m.qty, type: 'issue', note: m.note, ref: { type: 'dailyLogs', id }, userId: m.userId });
}

function saveLog(req, { id }, body) {
  const user = currentUser(req);
  requirePerm(user, 'sitelog');
  const prev = id ? mustFind('dailyLogs', id) : null;
  // The app resends a new entry if the answer was lost: the same clientId means it's already saved.
  const clientId = !prev && typeof body.clientId === 'string' && /^[\w-]{8,60}$/.test(body.clientId) ? body.clientId : null;
  const already = clientId && db.dailyLogs.find((l) => l.clientId === clientId && l.authorId === user.id);
  if (already) return { db, created: already.id };
  if (prev) assertFresh(`The diary for ${prev.date}`, prev, body);
  const changes = { ...body };
  delete changes._orig;
  delete changes.clientId;
  const entry = cleanLog({ ...(prev || {}), ...changes, id: prev?.id || newId('dl'), authorId: prev?.authorId || user.id }, prev);
  if (clientId || prev?.clientId) entry.clientId = clientId || prev.clientId;
  const before = stockSnapshot([...(prev?.materials || []), ...entry.materials].map((m) => m.itemId));
  // Throws before anything changes if stock is short.
  syncDiaryStock(prev ? db.dailyLogs.map((l) => (l === prev ? entry : l)) : [...db.dailyLogs, entry], prev ? [prev, entry] : [entry]);
  for (const p of entry.progress) {
    const t = find('tasks', p.taskId);
    if (!t || t.status !== 'in_progress') continue;
    // Re-saving an older entry must not wind progress back: apply only figures that are new or
    // changed in this save, and only if no later diary entry has reported on the task since.
    if (prev && prev.progress?.find((x) => x.taskId === p.taskId)?.progress === p.progress) continue;
    if (db.dailyLogs.some((l) => l.id !== entry.id && l.date > entry.date && (l.progress || []).some((x) => x.taskId === p.taskId))) continue;
    t.progress = p.progress;
  }
  if (prev) db.dailyLogs[db.dailyLogs.indexOf(prev)] = entry;
  else db.dailyLogs.push(entry);
  db.dailyLogs.sort((a, b) => b.date.localeCompare(a.date));
  stamp(entry, user);
  watchStock(before, user);
  const hours = entry.attendance.reduce((a, x) => a + x.hours, 0);
  log(user, `${prev ? 'updated' : 'wrote'} the site diary for ${entry.date} (${entry.attendance.length} people, ${hours} h${entry.materials.length ? `, ${entry.materials.length} material line(s)` : ''})`, { type: 'dailyLogs', id: entry.id });
  save();
  return { db, created: entry.id };
}

function deleteLog(req, { id }) {
  const user = currentUser(req);
  requirePerm(user, 'sitelog');
  const prev = mustFind('dailyLogs', id);
  assertHeadcountUnsettled(prev.date, prev.headcount, []);
  const before = stockSnapshot(prev.materials.map((m) => m.itemId));
  syncDiaryStock(db.dailyLogs.filter((l) => l.id !== id), [prev]);
  watchStock(before, user);
  db.dailyLogs = db.dailyLogs.filter((l) => l.id !== id);
  dropPhotosOf('dailyLogs', id);
  log(user, `deleted the site diary for ${prev.date} (materials returned to stock)`);
  save();
  return { db };
}

// ---------------------------------------------------------------------------------------
// Weather: live forecast from Open-Meteo (free, no key), cached in the database for an hour.

async function fetchJson(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'site-pms/1.0' } });
    if (!res.ok) throw new Error(`weather service replied ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function getWeather(req) {
  currentUser(req);
  const { siteLat: lat, siteLon: lon, siteLabel } = db.project;
  if (lat == null || lon == null) return { weather: null, error: 'Set the site location under Admin → Project settings to get a forecast.' };
  const cached = db.weather;
  const fresh = cached && cached.lat === lat && cached.lon === lon && Date.now() - Date.parse(cached.fetchedAt) < 60 * 60 * 1000;
  if (fresh) return { weather: cached };
  try {
    const q = new URLSearchParams({
      latitude: lat,
      longitude: lon,
      timezone: 'auto',
      forecast_days: '14',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max',
      current: 'temperature_2m,weather_code,wind_speed_10m,relative_humidity_2m,precipitation',
    });
    const j = await fetchJson(`https://api.open-meteo.com/v1/forecast?${q}`);
    const dly = j.daily;
    db.weather = {
      lat,
      lon,
      label: siteLabel,
      fetchedAt: new Date().toISOString(),
      timezone: j.timezone,
      current: j.current ? { temp: j.current.temperature_2m, code: j.current.weather_code, wind: j.current.wind_speed_10m, humidity: j.current.relative_humidity_2m, rainMm: j.current.precipitation } : null,
      daily: dly.time.map((d, i) => ({
        date: d,
        code: dly.weather_code[i],
        tMax: Math.round(dly.temperature_2m_max[i]),
        tMin: Math.round(dly.temperature_2m_min[i]),
        rainMm: Math.round((dly.precipitation_sum[i] ?? 0) * 10) / 10,
        rainProb: dly.precipitation_probability_max[i] ?? 0,
        windMax: Math.round(dly.wind_speed_10m_max[i] ?? 0),
        gustMax: Math.round(dly.wind_gusts_10m_max[i] ?? 0),
      })),
    };
    save();
    return { weather: db.weather };
  } catch (e) {
    return { weather: cached && cached.lat === lat ? cached : null, error: `Couldn't reach the weather service (${e.name === 'AbortError' ? 'timed out' : e.message}). ${cached ? 'Showing the last forecast.' : 'Check the internet connection.'}` };
  }
}

async function geocode(req, params, body, url) {
  const user = currentUser(req);
  requirePerm(user, 'admin');
  const name = str(url.searchParams.get('q'), 100);
  if (name.length < 2) throw bad('Type at least 2 letters of the town or city.');
  try {
    const j = await fetchJson(`https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name, count: '6', language: 'en', format: 'json' })}`);
    return { results: (j.results || []).map((r) => ({ label: [r.name, r.admin1, r.country].filter(Boolean).join(', '), lat: Math.round(r.latitude * 10000) / 10000, lon: Math.round(r.longitude * 10000) / 10000 })) };
  } catch (e) {
    throw new HttpError(502, `Couldn't reach the place search (${e.message}).`);
  }
}

function reset(req, params, body) {
  const user = currentUser(req);
  requirePerm(user, 'admin');
  const mode = oneOf(body.mode, ['sample', 'blank'], 'Mode');
  resetDb(mode);
  const actor = db.users.find((u) => u.id === user.id) || db.users.find((u) => u.roleId === 'admin');
  if (actor) log(actor, mode === 'blank' ? 'cleared all project data to start a blank project' : 'restored the sample project');
  save();
  return { db };
}

// ---------------------------------------------------------------------------------------
// Action items: a manager hands someone a job with a due date and follows it up.
// Anyone can keep action items for themselves; assigning one to someone else needs "manage".
// The assignee can mark theirs done (or reopen it); the creator or a manager can change or remove it.

const LINK_TYPES = ['tasks', 'workOrders', 'purchaseOrders', 'drawings', 'items', 'vendors', 'dailyLogs', 'subcontracts', 'labourContractors', 'workers'];
function cleanLink(l) {
  if (!l || !l.type || !l.id) return null;
  if (!LINK_TYPES.includes(l.type)) throw bad('That link type is not supported.');
  mustFind(l.type, l.id);
  return { type: l.type, id: String(l.id) };
}
const actionLabel = (a) => `${a.no}: ${a.title}`;
/** "2026-11-20 at 14:30" — due date with the time when one is set. */
const whenDue = (a) => dateText(a.dueDate, a.dueTime);
/** Scheduled start/finish of an action item: start date/time optional, never after the due date/time. */
function cleanActionTimes(a, body, prev = {}) {
  if ('startDate' in body || !prev.id) a.startDate = date(body.startDate, 'Start date');
  if ('startTime' in body || !prev.id) a.startTime = time(body.startTime, 'Start time');
  if ('dueTime' in body || !prev.id) a.dueTime = time(body.dueTime, 'Due time');
  if ('estHours' in body || !prev.id) a.estHours = body.estHours === '' || body.estHours == null ? null : num(body.estHours, 'Estimated hours', 0, 1000);
  if (a.startTime && !a.startDate) a.startDate = a.dueDate;
  if (a.startDate && `${a.startDate} ${a.startTime || '00:00'}` > `${a.dueDate} ${a.dueTime || '23:59'}`) throw bad('The start must be before the due date and time.');
}

/**
 * Due dates for a repeating action item: every day, every working day (skips the project's weekly off
 * days and holidays) or every week, from the first due date up to `until` (max 60 copies, max one year).
 */
function repeatDates(first, rep) {
  if (!rep || !rep.every) return [first];
  const every = oneOf(rep.every, ['day', 'workday', 'week'], 'Repeat');
  const until = date(rep.until, 'Repeat until', true);
  if (until < first) throw bad('“Repeat until” must be on or after the due date.');
  if (until > addDays(first, 366)) throw bad('Repeats can run for up to a year.');
  const off = new Set(db.project.weeklyOff || []);
  const hol = new Set((db.project.holidays || []).map((h) => h.date));
  const out = [];
  for (let d = first; d <= until && out.length < 60; d = addDays(d, every === 'week' ? 7 : 1)) {
    if (every === 'workday' && (off.has(new Date(`${d}T00:00:00Z`).getUTCDay()) || hol.has(d))) continue;
    out.push(d);
  }
  if (!out.length) throw bad('No working days fall in that repeat range.');
  return out;
}

function createAction(req, params, body) {
  const user = currentUser(req);
  if (!roleOf(user)?.permissions.length) throw new HttpError(403, 'Your role is read-only, so it can’t create action items.');
  const assigneeId = personRef(reqStr(body.assigneeId, 'Assign to', 80), null, 'Assignee');
  if (assigneeId !== user.id) requirePerm(user, 'manage');
  const now = new Date().toISOString();
  const a = {
    id: newId('ai'),
    no: nextNo('actions', 'AI-', 3),
    title: reqStr(body.title, 'What needs doing', 200),
    details: str(body.details, 2000),
    assigneeId,
    dueDate: date(body.dueDate, 'Due date', true),
    priority: oneOf(body.priority || 'normal', PRIORITIES, 'Priority'),
    ref: cleanLink(body.ref),
    status: 'open',
    createdBy: user.id,
    createdAt: now,
    doneAt: null,
    doneBy: null,
    doneNote: '',
    remindedAt: null,
  };
  cleanActionTimes(a, body);
  const dates = repeatDates(a.dueDate, body.repeat);
  if (dates.length === 1) {
    stamp(a, user);
    db.actions.push(a);
    log(user, `assigned ${actionLabel(a)} to ${nameOf(assigneeId)} (due ${whenDue(a)})`, { type: 'actions', id: a.id });
    notify(assigneeId, user, `assigned you ${actionLabel(a)} — ${a.startDate ? `${dateText(a.startDate, a.startTime)} to ` : 'due '}${whenDue(a)}${a.priority === 'urgent' || a.priority === 'high' ? ` (${a.priority})` : ''}`, { type: 'actions', id: a.id });
    save();
    return { db, created: a.id };
  }
  // A repeating job: one action item per date, linked by seriesId; the start keeps the same offset from the due date.
  const seriesId = newId('ser');
  const lead = a.startDate ? (Date.parse(a.dueDate) - Date.parse(a.startDate)) / 86400000 : null;
  const made = dates.map((due, i) => {
    const c = { ...a, id: i ? newId('ai') : a.id, no: i ? nextNo('actions', 'AI-', 3) : a.no, dueDate: due, startDate: lead == null ? null : addDays(due, -lead), seriesId, seriesIndex: i + 1, seriesCount: dates.length };
    stamp(c, user);
    db.actions.push(c);
    return c;
  });
  const every = { day: 'every day', workday: 'every working day', week: 'every week' }[body.repeat.every];
  const span = `${dateText(dates[0])} to ${dateText(dates.at(-1))}`;
  log(user, `assigned "${a.title}" to ${nameOf(assigneeId)} ${every} (${made.length} times, ${span})`, { type: 'actions', id: made[0].id });
  notify(assigneeId, user, `assigned you "${a.title}" ${every}${a.dueTime ? ` by ${a.dueTime}` : ''} — ${made.length} times, ${span}`, { type: 'actions', id: made[0].id });
  save();
  return { db, created: made[0].id, series: made.map((c) => c.id) };
}

function updateAction(req, { id }, body) {
  const user = currentUser(req);
  const prev = mustFind('actions', id);
  const manager = can(user, 'manage');
  const owner = manager || prev.createdBy === user.id;
  const assignee = prev.assigneeId === user.id;
  if (!owner && !assignee) throw new HttpError(403, `Only ${nameOf(prev.assigneeId)}, whoever created ${prev.no}, or a manager can change it.`);
  assertFresh(prev.no, prev, body);
  const a = { ...prev };
  const ref = { type: 'actions', id };
  const edits = ['title', 'details', 'assigneeId', 'dueDate', 'priority', 'ref', 'startDate', 'startTime', 'dueTime', 'estHours'].filter((k) => k in body);
  if (edits.length) {
    if (!owner) throw new HttpError(403, `Only whoever created ${prev.no} or a manager can change its details. You can mark it done.`);
    if ('title' in body) a.title = reqStr(body.title, 'What needs doing', 200);
    if ('details' in body) a.details = str(body.details, 2000);
    if ('dueDate' in body) a.dueDate = date(body.dueDate, 'Due date', true);
    if ('priority' in body) a.priority = oneOf(body.priority || 'normal', PRIORITIES, 'Priority');
    if ('ref' in body) a.ref = cleanLink(body.ref);
    cleanActionTimes(a, body, prev);
    // A new due date or time starts the overdue clock again.
    if (a.dueDate !== prev.dueDate || a.dueTime !== prev.dueTime) delete a.overdueNotifiedAt;
    if ('assigneeId' in body) {
      a.assigneeId = personRef(reqStr(body.assigneeId, 'Assign to', 80), prev.assigneeId, 'Assignee');
      if (a.assigneeId !== user.id && a.assigneeId !== prev.assigneeId) requirePerm(user, 'manage');
    }
  }
  if ('status' in body && body.status !== prev.status) {
    a.status = oneOf(body.status, ['open', 'done', 'cancelled'], 'Status');
    if (a.status !== 'open') delete a.extendRequest; // finished or cancelled: nothing left to extend
    if (a.status === 'cancelled' && !owner) throw new HttpError(403, `Only whoever created ${prev.no} or a manager can cancel it.`);
    if (a.status === 'done') {
      a.doneAt = new Date().toISOString();
      a.doneBy = user.id;
      a.doneNote = str(body.doneNote, 1000);
    } else {
      a.doneAt = null;
      a.doneBy = null;
      if (a.status === 'open') a.doneNote = '';
    }
  }
  stamp(a, user);
  db.actions[db.actions.indexOf(prev)] = a;

  // Who needs to hear about it.
  if (a.assigneeId !== prev.assigneeId) {
    log(user, `reassigned ${actionLabel(a)} from ${nameOf(prev.assigneeId)} to ${nameOf(a.assigneeId)}`, ref);
    notify(a.assigneeId, user, `assigned you ${actionLabel(a)} — due ${whenDue(a)}`, ref);
    notify(prev.assigneeId, user, `handed ${actionLabel(a)} to ${nameOf(a.assigneeId)}`, ref);
  }
  if (a.status !== prev.status) {
    const verb = { done: 'completed', open: 'reopened', cancelled: 'cancelled' }[a.status];
    log(user, `${verb} ${actionLabel(a)}${a.status === 'done' && a.doneNote ? `: ${a.doneNote}` : ''}`, ref);
    if (a.status === 'done') notify(a.createdBy, user, `completed ${actionLabel(a)}${a.doneNote ? ` — “${a.doneNote}”` : ''}`, ref);
    else notify([a.assigneeId, a.createdBy], user, `${verb} ${actionLabel(a)}`, ref);
  } else if (edits.length && a.assigneeId === prev.assigneeId) {
    log(user, `updated ${actionLabel(a)}`, ref);
    if (a.dueDate !== prev.dueDate || a.dueTime !== prev.dueTime) notify(a.assigneeId, user, `moved the due date of ${actionLabel(a)} to ${whenDue(a)}`, ref);
    else if (a.startDate !== prev.startDate || a.startTime !== prev.startTime) notify(a.assigneeId, user, `rescheduled ${actionLabel(a)} to start ${a.startDate || 'any time'}${a.startTime ? ` at ${a.startTime}` : ''}`, ref);
    else if (a.title !== prev.title || a.details !== prev.details || a.priority !== prev.priority) notify(a.assigneeId, user, `updated ${actionLabel(a)}`, ref);
  }
  save();
  return { db };
}

function deleteAction(req, { id }, body, url) {
  const user = currentUser(req);
  const a = mustFind('actions', id);
  if (!can(user, 'manage') && a.createdBy !== user.id) throw new HttpError(403, `Only whoever created ${a.no} or a manager can delete it.`);
  // "This and later" on a repeating job: remove the open items in the series from this one on.
  if (url?.searchParams.get('series') === '1' && a.seriesId) {
    const gone = db.actions.filter((x) => x.seriesId === a.seriesId && (x.id === id || (x.status === 'open' && x.dueDate >= a.dueDate)));
    const ids = new Set(gone.map((x) => x.id));
    db.actions = db.actions.filter((x) => !ids.has(x.id));
    log(user, `stopped the repeating "${a.title}" from ${a.dueDate} (${gone.length} removed)`);
    notify(a.assigneeId, user, `stopped the repeating "${a.title}" from ${a.dueDate} — no need to do the remaining ${gone.length}`, null);
    save();
    return { db };
  }
  db.actions = db.actions.filter((x) => x.id !== id);
  log(user, `deleted action item ${actionLabel(a)}`);
  if (a.status === 'open') notify(a.assigneeId, user, `withdrew ${actionLabel(a)} — no need to do it`, null);
  save();
  return { db };
}

/**
 * The person doing an action item asks for more time: a proposed new due date (and time) with a reason.
 * Whoever assigned it (and the managers, if a manager assigned it) decides; approving moves the dates.
 */
function requestExtension(req, { id }, body) {
  const user = currentUser(req);
  const a = mustFind('actions', id);
  if (a.assigneeId !== user.id) throw new HttpError(403, `Only ${nameOf(a.assigneeId)} can ask for more time on ${a.no}.`);
  if (a.status !== 'open') throw conflict(`${a.no} is ${a.status}.`);
  const dueDate = date(body.dueDate, 'New due date', true);
  const dueTime = time(body.dueTime, 'New due time');
  if (`${dueDate} ${dueTime || '23:59'}` <= `${a.dueDate} ${a.dueTime || '23:59'}`) throw bad('Pick a date later than the current due date.');
  a.extendRequest = { dueDate, dueTime, reason: reqStr(body.reason, 'Reason', 500), at: new Date().toISOString(), by: user.id };
  stamp(a, user);
  const ref = { type: 'actions', id };
  log(user, `asked for more time on ${actionLabel(a)}: to ${dateText(dueDate, dueTime)}`, ref);
  notify(a.createdBy, user, `asked for more time on ${actionLabel(a)} — new due ${dateText(dueDate, dueTime)}: “${a.extendRequest.reason}”`, ref);
  save();
  return { db };
}

function answerExtension(req, { id }, body) {
  const user = currentUser(req);
  const a = mustFind('actions', id);
  if (!a.extendRequest) throw conflict(`${a.no} has no request for more time.`);
  if (!can(user, 'manage') && a.createdBy !== user.id) throw new HttpError(403, `Only ${nameOf(a.createdBy)} or a manager can answer this request.`);
  const r = a.extendRequest;
  const ref = { type: 'actions', id };
  if (body.approve === true || body.approve === 'true') {
    const shift = (Date.parse(r.dueDate) - Date.parse(a.dueDate)) / 86400000;
    if (a.startDate) a.startDate = addDays(a.startDate, shift);
    a.dueDate = r.dueDate;
    a.dueTime = r.dueTime || a.dueTime;
    delete a.overdueNotifiedAt;
    delete a.extendRequest;
    log(user, `gave more time on ${actionLabel(a)}: now due ${whenDue(a)}`, ref);
    notify(a.assigneeId, user, `agreed — ${actionLabel(a)} is now due ${whenDue(a)}`, ref);
  } else {
    const note = str(body.note, 500);
    delete a.extendRequest;
    log(user, `turned down more time on ${actionLabel(a)}${note ? `: ${note}` : ''}`, ref);
    notify(a.assigneeId, user, `couldn't give more time on ${actionLabel(a)} — still due ${whenDue(a)}${note ? `: “${note}”` : ''}`, ref);
  }
  stamp(a, user);
  save();
  return { db };
}

function remindAction(req, { id }) {
  const user = currentUser(req);
  const a = mustFind('actions', id);
  if (!can(user, 'manage') && a.createdBy !== user.id) throw new HttpError(403, `Only whoever created ${a.no} or a manager can send a reminder.`);
  if (a.status !== 'open') throw conflict(`${a.no} is ${a.status}.`);
  if (a.remindedAt && Date.now() - Date.parse(a.remindedAt) < 60 * 60 * 1000) throw conflict(`${nameOf(a.assigneeId)} was reminded about ${a.no} less than an hour ago.`);
  a.remindedAt = new Date().toISOString();
  const late = a.dueDate < todayISO();
  notify(a.assigneeId, user, `reminded you about ${actionLabel(a)} — ${late ? `overdue since ${a.dueDate}` : `due ${whenDue(a)}`}`, { type: 'actions', id });
  log(user, `reminded ${nameOf(a.assigneeId)} about ${actionLabel(a)}`, { type: 'actions', id });
  save();
  return { db };
}

/** Bulk assignment from My work → Team: make one person owner of tasks / supervisor of work orders. */
function assignWork(req, params, body) {
  const user = currentUser(req);
  requirePerm(user, 'manage');
  const userId = body.userId ? personRef(str(body.userId, 80), null, 'Owner') : null;
  const tasks = refs('tasks', body.taskIds, 'Task').map((tid) => find('tasks', tid));
  const wos = refs('workOrders', body.workOrderIds, 'Work order').map((wid) => find('workOrders', wid));
  if (!tasks.length && !wos.length) throw bad('Choose at least one task or work order.');
  for (const t of tasks) stamp(Object.assign(t, { ownerId: userId }), user);
  for (const w of wos) stamp(Object.assign(w, { supervisorId: userId }), user);
  const what = [...tasks.map((t) => t.no), ...wos.map((w) => w.no)];
  log(user, userId ? `made ${nameOf(userId)} responsible for ${what.join(', ')}` : `cleared the owner of ${what.join(', ')}`, tasks[0] ? { type: 'tasks', id: tasks[0].id } : { type: 'workOrders', id: wos[0].id });
  if (userId) {
    const parts = [tasks.length && `owner of ${tasks.map((t) => t.no).join(', ')}`, wos.length && `supervisor of ${wos.map((w) => w.no).join(', ')}`].filter(Boolean);
    notify(userId, user, `made you ${parts.join(' and ')}`, tasks[0] ? { type: 'tasks', id: tasks[0].id } : { type: 'workOrders', id: wos[0].id });
  }
  save();
  return { db };
}

/** Notifications: mark some (ids) or all of your own as read. */
function readNotifications(req, params, body) {
  const user = currentUser(req);
  const ids = new Set(Array.isArray(body.ids) ? body.ids.map(String) : []);
  let n = 0;
  for (const x of db.notifications) {
    if (x.userId !== user.id || x.read) continue;
    if (body.all || ids.has(x.id)) {
      x.read = true;
      n++;
    }
  }
  if (n) save();
  return { db, marked: n };
}

/**
 * Overdue escalation: the first time an open action item passes its due date (or due time today), tell the
 * person doing it and whoever assigned it — once. Runs when open screens check in (at most every 30 s per
 * project). Items that went overdue more than 2 days before this first ran are marked quietly, so turning
 * it on doesn't flood anyone with old news.
 */
const lastSweep = new WeakMap();
function sweepOverdue() {
  const key = db.actions;
  if (!key || Date.now() - (lastSweep.get(key) || 0) < 30000) return;
  lastSweep.set(key, Date.now());
  const now = new Date();
  const today = todayISO();
  const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const quietBefore = addDays(today, -2);
  let changed = false;
  for (const a of db.actions) {
    if (a.status !== 'open' || a.overdueNotifiedAt) continue;
    const overdue = a.dueDate < today || (a.dueDate === today && a.dueTime && a.dueTime < hm);
    if (!overdue) continue;
    a.overdueNotifiedAt = now.toISOString();
    changed = true;
    if (a.dueDate < quietBefore) continue;
    const ref = { type: 'actions', id: a.id };
    notify(a.assigneeId, null, `Overdue: ${actionLabel(a)} was due ${whenDue(a)}. Mark it done, or tell ${nameOf(a.createdBy)} if it needs more time.`, ref);
    if (a.createdBy !== a.assigneeId) notify(a.createdBy, null, `Overdue: ${actionLabel(a)}, assigned to ${nameOf(a.assigneeId)}, was due ${whenDue(a)} and isn't done yet.`, ref);
  }
  if (changed) save();
}

/** Cheap check for open screens: has anything changed, and how many unread notifications? */
function ping(req) {
  const user = currentUser(req);
  sweepOverdue();
  return { rev: rev(), unread: db.notifications.filter((n) => n.userId === user.id && !n.read).length };
}

function dataCheck(req) {
  requirePerm(currentUser(req), 'admin');
  const issues = integrityIssues(db, { fileExists: (f) => /^[\w.-]+$/.test(f || '') && fs.existsSync(path.join(UPLOADS, f)) });
  return { issues, checks: CHECKS, counts: Object.fromEntries(Object.entries(db).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length])) };
}

// ---------------------------------------------------------------------------------------
// HTTP plumbing

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, `File is too large (limit ${Math.round(limit / 1024 / 1024)} MB).`));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const buf = await readBody(req, 2 * 1024 * 1024);
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw bad('Invalid JSON.');
  }
}

function send(res, status, body, headers = {}) {
  // Project data is large (hundreds of KB) and mostly repeated text: compressed, it reaches a phone on a
  // site connection several times faster.
  const accepts = /\bgzip\b/.test(String(res.req?.headers['accept-encoding'] || ''));
  if (accepts && typeof body === 'string' && body.length > 2048) {
    res.writeHead(status, { 'Cache-Control': 'no-store', ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
    return res.end(zlib.gzipSync(body, { level: 6 }));
  }
  res.writeHead(status, { 'Cache-Control': 'no-store', ...headers, ...(typeof body === 'string' && body.length > 2048 ? { Vary: 'Accept-Encoding' } : {}) });
  res.end(body);
}
const json = (res, status, obj) => send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8' });

const ROUTES = [
  ['GET', '/api/db', () => (sweepOverdue(), { db })],
  ['GET', '/api/ping', ping],
  ['GET', '/api/plan', taskPlan],
  ['GET', '/api/admin/check', dataCheck],
  ['POST', '/api/notifications/read', readNotifications],
  ['POST', '/api/actions', createAction],
  ['PATCH', '/api/actions/:id', updateAction],
  ['DELETE', '/api/actions/:id', deleteAction],
  ['POST', '/api/actions/:id/remind', remindAction],
  ['POST', '/api/actions/:id/extend', requestExtension],
  ['POST', '/api/actions/:id/extend/answer', answerExtension],
  ['POST', '/api/assign', assignWork],
  ['POST', '/api/reset', reset],
  ['PUT', '/api/project', updateProject],
  ['POST', '/api/tasks/duplicate', duplicateTasks],
  ['POST', '/api/tasks/bulk', bulkTasks],
  ['POST', '/api/tasks/:id/issue', issueMaterials],
  ['POST', '/api/tasks/:id/qc', qcEntry],
  ['GET', '/api/projects', listProjects],
  ['POST', '/api/projects', createProject],
  ['PATCH', '/api/projects/:id', updateProjectEntry],
  ['POST', '/api/locations/bulk', addLocations],
  ['POST', '/api/indents', createIndent],
  ['PATCH', '/api/indents/:id', updateIndent],
  ['POST', '/api/indents/:id/status', indentStatus],
  ['POST', '/api/indents/:id/order', orderIndent],
  ['POST', '/api/templates/:id/apply', applyTemplate],
  ['DELETE', '/api/inspections/:id', deleteInspection],
  ['POST', '/api/items/:id/adjust', adjustStock],
  ['POST', '/api/purchaseOrders/:id/status', poStatus],
  ['POST', '/api/purchaseOrders/:id/receive', poReceive],
  ['POST', '/api/labourContractors/:id/settle', settleContractor],
  ['POST', '/api/photos', uploadPhoto, { raw: true }],
  ['POST', '/api/subcontracts/:id/bill', prepareRaBill],
  ['POST', '/api/raBills/:id', raBillAction],
  ['DELETE', '/api/photos/:id', deletePhoto],
  ['POST', '/api/drawings/:id/revisions', uploadRevision, { raw: true }],
  ['POST', '/api/drawings/:id/review', reviewDrawing],
  ['POST', '/api/drawings/:id/comments', addComment],
  ['PATCH', '/api/drawingComments/:id', updateComment],
  ['DELETE', '/api/drawingComments/:id', deleteComment],
  ['PATCH', '/api/roles/:id', updateRole],
  ['GET', '/api/weather', getWeather],
  ['GET', '/api/geocode', geocode],
  ['POST', '/api/dailyLogs', saveLog],
  ['PATCH', '/api/dailyLogs/:id', saveLog],
  ['DELETE', '/api/dailyLogs/:id', deleteLog],
  ['POST', '/api/users/:id/password', setUserPassword],
  ['POST', '/api/:col', createDoc],
  ['PATCH', '/api/:col/:id', updateDoc],
  ['DELETE', '/api/:col/:id', deleteDoc],
].map(([method, pattern, handler, opts]) => ({ method, parts: pattern.split('/').filter(Boolean), handler, opts: opts || {} }));

function matchRoute(method, pathname) {
  const segs = pathname.split('/').filter(Boolean);
  for (const r of ROUTES) {
    if (r.method !== method || r.parts.length !== segs.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < segs.length; i++) {
      if (r.parts[i].startsWith(':')) params[r.parts[i].slice(1)] = decodeURIComponent(segs[i]);
      else if (r.parts[i] !== segs[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return { route: r, params };
  }
  return null;
}

/** Which project a request is for: ?project= or the X-Project header, else the last one this session used, else the first one the person can open. */
function pickProject(req, url, user) {
  const token = tokenOf(req);
  const s = sessions.get(token);
  const asked = url.searchParams.get('project') || String(req.headers['x-project'] || '');
  if (asked) {
    if (!main.data.projects.some((p) => p.id === asked)) throw new HttpError(404, 'That project no longer exists. Pick another one.');
    if (!canOpen(user, asked)) throw new HttpError(403, "You don't have access to that project.");
    if (s && s.projectId !== asked) sessions.setProject(token, asked);
    return asked;
  }
  if (s?.projectId && canOpen(user, s.projectId)) return s.projectId;
  const open = main.data.projects.filter((p) => canOpen(user, p.id));
  const pick = open.find((p) => !p.archived) || open[0];
  if (!pick) throw new HttpError(403, "You haven't been given access to any project yet. Ask an administrator.");
  if (s) sessions.setProject(token, pick.id);
  return pick.id;
}

async function handleApi(req, res, url) {
  if (url.pathname.startsWith('/api/auth/')) return handleAuth(req, res, url);
  const signedIn = currentUser(req); // every other API call needs a signed-in user
  req.projectId = pickProject(req, url, signedIn);
  return inProject(req.projectId, () => handleProjectApi(req, res, url));
}

async function handleProjectApi(req, res, url) {
  const user = currentUser(req);
  if (req.method !== 'GET') checkCsrf(req);
  if (url.pathname === '/api/export' && req.method === 'GET') {
    requirePerm(user, 'admin');
    const name = `pms-export-${todayISO()}.json`;
    // Password hashes stay on the server.
    return send(res, 200, JSON.stringify(publicDb(user, { everything: true }), null, 2), { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="${name}"` });
  }
  if (url.pathname === '/api/events' && req.method === 'GET') return live.open(req, res, user, req.projectId);
  const m = matchRoute(req.method, url.pathname);
  if (!m) throw new HttpError(404, 'Unknown API route.');
  // A change sent again (the answer was lost on a bad connection, or the phone's offline queue resent it)
  // carries the same X-Request-Id: answer with what happened the first time instead of doing it twice.
  const reqId = req.method !== 'GET' ? requestIdOf(req, user) : null;
  if (reqId) {
    const seen = replies.get(reqId);
    if (seen === 'busy') throw conflict('This change is still being saved. Wait a moment, then check before trying again.');
    if (seen) return json(res, 200, { ok: true, ...seen, rev: rev(), ...(seen.hadDb ? { db: publicDb(db.users.find((u) => u.id === user.id) || user) } : {}), replayed: true });
    replies.set(reqId, 'busy');
  }
  let result;
  try {
    const body = m.route.opts.raw || req.method === 'GET' || req.method === 'DELETE' ? undefined : await readJson(req);
    result = await m.route.handler(req, m.params, body, url);
  } catch (e) {
    if (reqId) replies.delete(reqId); // nothing was saved: sending it again should try again
    throw e;
  }
  if (reqId) remember(reqId, result);
  // Sessions of anyone deactivated or deleted end immediately.
  if (req.method !== 'GET') sessions.keepOnly(db.users.filter((u) => u.active !== false && u.passwordHash).map((u) => u.id));
  json(res, 200, { ok: true, ...result, rev: rev(), ...(result && result.db ? { db: publicDb(db.users.find((u) => u.id === user.id) || user) } : {}) });
}

// Answers to recent changes, by request id (per person and project), kept for a day.
const replies = new Map(); // key -> 'busy' | { ...result without db, hadDb, at }
const REPLY_TTL = 24 * 60 * 60 * 1000;
function requestIdOf(req, user) {
  const id = String(req.headers['x-request-id'] || '');
  return /^[\w-]{8,80}$/.test(id) ? `${user.id}|${req.projectId}|${id}` : null;
}
function remember(key, result) {
  const { db: hadDb, ...rest } = result || {};
  replies.set(key, { ...rest, hadDb: !!hadDb, at: Date.now() });
  if (replies.size > 5000) {
    const cutoff = Date.now() - REPLY_TTL;
    for (const [k, v] of replies) if (v !== 'busy' && (v.at < cutoff || replies.size > 4000)) replies.delete(k);
  }
}

function removeUpload(fileId) {
  if (!/^[\w.-]+$/.test(fileId || '')) return;
  const p = path.join(UPLOADS, fileId);
  if (fs.existsSync(p)) fs.unlinkSync(p);
}

function serveUpload(req, res, url) {
  if (!sessionUser(req)) throw new HttpError(401, 'Sign in to view drawings.');
  const name = decodeURIComponent(url.pathname.slice('/files/'.length));
  if (!/^[\w-]+\.(pdf|png|jpe?g|webp|svg)$/i.test(name)) throw new HttpError(404, 'Not found.');
  const file = path.join(UPLOADS, name);
  if (!fs.existsSync(file)) throw new HttpError(404, 'Not found.');
  const ext = path.extname(name).toLowerCase();
  const stat = fs.statSync(file);
  const etag = `"${stat.size.toString(36)}-${Math.floor(stat.mtimeMs).toString(36)}"`;
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    // Always revalidate, so a signed-out browser can't show drawings from its cache.
    'Cache-Control': 'private, no-cache',
    ETag: etag,
  };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    return res.end();
  }
  // Uploaded SVGs could carry script; never let them run in the app's origin.
  if (ext === '.svg') headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";
  res.writeHead(200, headers);
  fs.createReadStream(file).pipe(res);
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const file = path.resolve(PUBLIC, `.${rel}`);
  if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
  }
  const headers = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' };
  if (rel === '/sw.js') headers['Service-Worker-Allowed'] = '/';
  res.writeHead(200, headers);
  fs.createReadStream(file).pipe(res);
}

loadDb();
if (topoOrder(db.tasks).hasCycle) console.warn('Warning: the task network contains a dependency loop.');

// The page's one inline script (theme before first paint) is allowed by its hash; nothing else inline runs.
const INLINE_SCRIPTS = [...fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)]
  .map((m) => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);
const CSP = [
  "default-src 'self'",
  `script-src 'self' ${INLINE_SCRIPTS.join(' ')}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://drive.google.com https://*.googleusercontent.com https://*.usercontent.google.com",
  "connect-src 'self'",
  "frame-src 'self' blob:",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
  ...(HTTPS ? ['upgrade-insecure-requests'] : []),
].join('; ');

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=(), payment=(), usb=()');
  res.setHeader('Content-Security-Policy', CSP);
  if (HTTPS) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  securityHeaders(res);
  // Behind the proxy, anything that arrived over plain HTTP is sent to HTTPS (and API calls refused, not redirected).
  if (HTTPS && TRUST_PROXY && req.headers['x-forwarded-proto'] === 'http') {
    if (url.pathname.startsWith('/api/')) return json(res, 403, { error: 'Use HTTPS.' });
    res.writeHead(301, { Location: `${PUBLIC_URL}${url.pathname}${url.search}` });
    return res.end();
  }
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (url.pathname.startsWith('/files/')) return serveUpload(req, res, url);
    return serveStatic(req, res, url);
  } catch (err) {
    // A change that failed may have been part-way through: put memory back to what's on disk.
    if (req.method !== 'GET' && url.pathname.startsWith('/api/')) inProject(req.projectId || FIRST, rollback);
    if (err instanceof HttpError) return json(res, err.status, { error: err.message });
    if (err instanceof URIError) return json(res, 400, { error: 'Malformed URL.' }); // bad %-escape in the path
    console.error(err);
    return json(res, 500, { error: 'Something went wrong on the server. Check the terminal for details.' });
  }
});

server.listen(PORT, HOST, () => {
  const shown = HOST === '0.0.0.0' ? 'localhost' : HOST;
  console.log(`Construction PMS running at http://${shown}:${PORT}`);
});
