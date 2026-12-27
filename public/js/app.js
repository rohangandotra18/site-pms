import { computeSchedule, todayISO, diffDays } from './schedule.js';
import { html, raw, esc, icon, setFormat, formData, fmtDate, plural, initials, avatarHue } from './ui.js';
import { openPalette, closePalette, paletteOpen } from './palette.js';
import overview from './views/overview.js';
import schedule from './views/schedule.js';
import workorders from './views/workorders.js';
import workforce from './views/workforce.js';
import inventory from './views/inventory.js';
import purchasing from './views/purchasing.js';
import vendors from './views/vendors.js';
import drawings from './views/drawings.js';
import admin from './views/admin.js';
import diary from './views/diary.js';
import weatherView from './views/weather.js';
import subcontracts from './views/subcontracts.js';
import mywork from './views/mywork.js';
import projectsView from './views/projects.js';
import quality from './views/quality.js';
import indents from './views/indents.js';
import site from './views/site.js';
import oversight from './views/oversight.js';
import calendarView from './views/calendar.js';
import forecast from './views/forecast.js';
import costView from './views/cost.js';
import reportsView from './views/reports.js';
import registersView from './views/registers.js';
import { indentProgress } from './indents.js';
import { gateContext, taskGates, gateSettings } from './gates.js';
import { qcIndex, qcRelease } from './qc.js';
import { weatherRisk } from './weather.js';
import { poTax } from './gst.js';
import { consumptionChecks } from './consumption.js';
import { queueLabel, enqueue, queued, flush, clearQueue, dequeue } from './offline.js';
import { t as tr, getLang, setLang, LANGS } from './i18n.js';

const VIEWS = [projectsView, overview, site, mywork, calendarView, schedule, forecast, costView, workorders, workforce, diary, quality, weatherView, subcontracts, inventory, indents, purchasing, vendors, drawings, reportsView, registersView, oversight, admin];
const VIEW_BY_ID = Object.fromEntries(VIEWS.map((v) => [v.id, v]));
const NAV = [
  { group: null, ids: ['projects', 'overview', 'site', 'mywork', 'calendar'] },
  { group: 'Planning', ids: ['schedule', 'forecast', 'cost', 'workorders', 'workforce'] },
  { group: 'On site', ids: ['diary', 'quality', 'weather', 'subcontracts'] },
  { group: 'Materials', ids: ['inventory', 'indents', 'purchasing', 'vendors'] },
  { group: 'Design', ids: ['drawings'] },
  { group: 'Records', ids: ['reports', 'registers'] },
  { group: 'Administration', ids: ['oversight', 'admin'] },
];
const DRAWERS = Object.assign({}, ...VIEWS.map((v) => v.drawers || {}));
const ACTIONS = {};

/** A random id for one change, so a resend can be recognised (crypto.randomUUID needs HTTPS; this doesn't). */
function newRequestId() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/**
 * fetch that gives up after `timeout` ms with no answer (a TimeoutError, instead of hanging on a bad
 * site connection), and tries once more after a dropped connection. Changes are safe to resend: they
 * carry an X-Request-Id the server remembers.
 */
async function fetchWithRetry(url, init = {}, { timeout = 45000, retries = 1 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeout);
    try {
      return await fetch(url, { ...init, signal: ctl.signal });
    } catch (e) {
      if (ctl.signal.aborted) {
        const err = new Error('The server took too long to answer.');
        err.name = 'TimeoutError';
        throw err;
      }
      if (attempt >= retries || navigator.onLine === false) throw e;
      await new Promise((r) => setTimeout(r, 1500));
    } finally {
      clearTimeout(timer);
    }
  }
}

const $ = (sel, root = document) => root.querySelector(sel);
const store = {
  get(k) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      if (v == null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch {
      /* private mode */
    }
  },
};

// ---------------------------------------------------------------------------------------
// Derived data — everything the views need that isn't stored directly.

function derive(db, weatherState) {
  const today = todayISO();
  // QC first: a finished task still in QC holds the tasks after it (when the project says so).
  const qc = qcIndex(db, today);
  // People who only see part of the project also get "context" tasks (the prerequisites above theirs),
  // so their dates come out right; lists and counts use only their own tasks (db.tasks).
  const allTasks = db.contextTasks?.length ? [...db.tasks, ...db.contextTasks] : db.tasks;
  const sched = computeSchedule(db.project, allTasks, today, { release: qcRelease(qc) });
  if (allTasks !== db.tasks) {
    const counts = { done: 0, in_progress: 0, ready: 0, blocked: 0, on_hold: 0, overdue: 0, critical: 0 };
    for (const t of db.tasks) {
      const n = sched.byId[t.id];
      counts[n.state] = (counts[n.state] || 0) + 1;
      if (n.overdue) counts.overdue += 1;
      if (n.critical) counts.critical += 1;
    }
    sched.counts = counts;
  }
  const map = (arr) => new Map(arr.map((x) => [x.id, x]));
  const d = {
    today,
    sched,
    qc,
    tasks: map(allTasks),
    items: map(db.items),
    vendors: map(db.vendors),
    contractors: map(db.labourContractors || []),
    workers: map(db.workers),
    users: map(db.users),
    roles: map(db.roles),
    phases: map(db.phases),
    drawings: map(db.drawings),
    pos: map(db.purchaseOrders),
    wos: map(db.workOrders),
    logs: map(db.dailyLogs || []),
    actions: map(db.actions || []),
  };
  d.activeUsers = db.users.filter((u) => u.active !== false && !u.noAccess);
  d.unread = (db.notifications || []).filter((n) => !n.read).length;
  // Overdue once the due date has passed — or, when a due time is set, once that time has passed today.
  const nowHM = new Date().toTimeString().slice(0, 5);
  d.actionOverdue = (a) => a.status === 'open' && (a.dueDate < today || (a.dueDate === today && !!a.dueTime && a.dueTime < nowHM));
  // Materials already used on each task through the site diary (counts against that task's demand).
  const usedOnTask = {};
  for (const l of db.dailyLogs || []) for (const m of l.materials) if (m.taskId) {
    usedOnTask[m.taskId] ||= {};
    usedOnTask[m.taskId][m.itemId] = (usedOnTask[m.taskId][m.itemId] || 0) + m.qty;
  }
  d.usedOnTask = usedOnTask;
  d.phaseList = [...db.phases].sort((a, b) => a.order - b.order);
  const phaseOrder = (t) => d.phases.get(t.phaseId)?.order ?? 999;
  d.taskList = [...db.tasks].sort((a, b) => phaseOrder(a) - phaseOrder(b) || a.no.localeCompare(b.no, undefined, { numeric: true }));
  d.byPhase = d.phaseList.map((p) => ({ phase: p, tasks: d.taskList.filter((t) => t.phaseId === p.id) }));

  // Phase roll-ups.
  d.phaseStats = {};
  for (const { phase, tasks } of d.byPhase) {
    let w = 0;
    let done = 0;
    let s = Infinity;
    let f = -Infinity;
    for (const t of tasks) {
      const n = sched.byId[t.id];
      const dur = Math.max(1, n.duration);
      w += dur;
      done += dur * (n.progress / 100);
      if (n.fES < s) s = n.fES;
      if (n.fEF > f) f = n.fEF;
    }
    d.phaseStats[phase.id] = {
      progress: w ? (done / w) * 100 : 0,
      count: tasks.length,
      done: tasks.filter((t) => t.status === 'done').length,
      fES: s,
      fEF: f,
      start: tasks.length ? sched.byId[tasks.reduce((a, t) => (sched.byId[t.id].fES < sched.byId[a.id].fES ? t : a)).id].start : null,
      finish: tasks.length ? sched.byId[tasks.reduce((a, t) => (sched.byId[t.id].fEF > sched.byId[a.id].fEF ? t : a)).id].finish : null,
    };
  }

  // Inventory: on order, demand from unfinished tasks, status.
  const horizon = sched.nowOffset + 30;
  const stock = {};
  for (const it of db.items) stock[it.id] = { onOrder: 0, need30: 0, needAll: 0, demand: [], vendors: [], incoming: [] };
  for (const po of db.purchaseOrders) {
    if (!['ordered', 'partially_received'].includes(po.status)) continue;
    for (const l of po.lines) {
      const st = stock[l.itemId];
      if (!st) continue;
      const left = Math.max(0, l.qty - l.receivedQty);
      st.onOrder += left;
      if (left > 0) st.incoming.push({ po, qty: left });
    }
  }
  for (const t of db.tasks) {
    if (t.status === 'done' || t.materialsIssued) continue;
    const n = sched.byId[t.id];
    for (const m of t.materials) {
      const st = stock[m.itemId];
      if (!st) continue;
      const left = Math.max(0, m.qty - (usedOnTask[t.id]?.[m.itemId] || 0));
      if (left <= 0) continue;
      st.needAll += left;
      if (n && n.fES <= horizon) st.need30 += left;
      st.demand.push({ task: t, qty: left, start: n?.start, fES: n?.fES });
    }
  }
  for (const v of db.vendors) for (const c of v.catalog) stock[c.itemId]?.vendors.push({ vendor: v, price: c.price, leadTimeDays: c.leadTimeDays, packUnit: c.packUnit, packSize: c.packSize, packPrice: c.packPrice });
  for (const it of db.items) {
    const st = stock[it.id];
    st.demand.sort((a, b) => a.fES - b.fES);
    st.vendors.sort((a, b) => a.price - b.price);
    st.value = it.onHand * it.unitCost;
    st.projected = it.onHand + st.onOrder - st.needAll;
    st.shortBy = Math.max(0, st.need30 - it.onHand - st.onOrder);
    if (st.shortBy > 1e-9) st.status = 'short';
    else if (it.reorderLevel > 0 && it.onHand <= it.reorderLevel) st.status = 'low';
    else st.status = 'ok';
  }
  d.stock = stock;

  // Purchase orders.
  // Totals include GST (what you pay the vendor); d.poTax gives the CGST/SGST/IGST split.
  d.poTax = (po, field) => poTax(po, db.vendors.find((v) => v.id === po.vendorId), db.project, field);
  d.poTotal = (po) => d.poTax(po).total;
  d.consumption = consumptionChecks(db);
  d.poReceivedValue = (po) => d.poTax(po, 'receivedQty').total;
  d.poLate = (po) => ['ordered', 'partially_received'].includes(po.status) && po.expectedDate < today;
  // Only orders placed with a vendor are committed spend; drafts and orders awaiting approval aren't.
  const committed = (po) => !['draft', 'pending_approval', 'approved', 'cancelled'].includes(po.status);
  d.approvalLimit = Number(db.project.poApprovalLimit) || 0;
  d.poNeedsApproval = (po) => d.approvalLimit > 0 && d.poTotal(po) > d.approvalLimit + 0.005;
  // Start gates (approved drawing, materials on site, work order) of tasks not started yet, worked out on demand.
  d.gateSettings = gateSettings(db.project);
  const gateCtx = gateContext(db, today);
  const gateMemo = new Map();
  d.gates = (taskId) => {
    if (!gateMemo.has(taskId)) {
      const t = d.tasks.get(taskId);
      gateMemo.set(taskId, t ? taskGates(t, gateCtx, sched.byId[taskId]?.start) : null);
    }
    return gateMemo.get(taskId);
  };
  // Indents: purchasing progress of each (on PO, received), from the POs made against it.
  d.indentApproval = db.project.indentApproval !== false;
  d.indentProg = new Map((db.indents || []).map((ind) => [ind.id, indentProgress(ind, db.purchaseOrders, today)]));
  d.poRequester = (po) => [...(po.approvals || [])].reverse().find((e) => e.action === 'submitted')?.by || po.createdBy;

  // Vendors.
  d.vendorStats = {};
  for (const v of db.vendors) {
    const pos = db.purchaseOrders.filter((p) => p.vendorId === v.id);
    d.vendorStats[v.id] = {
      pos,
      open: pos.filter((p) => ['ordered', 'partially_received', 'draft', 'pending_approval', 'approved'].includes(p.status)).length,
      spend: pos.filter(committed).reduce((a, p) => a + d.poTotal(p), 0),
      avgLead: v.catalog.length ? v.catalog.reduce((a, c) => a + c.leadTimeDays, 0) / v.catalog.length : 0,
    };
  }

  // Work orders.
  d.woOverdue = (w) => ['open', 'in_progress'].includes(w.status) && w.dueDate < today;
  d.woBlocked = (w) => ['open'].includes(w.status) && sched.byId[w.taskId]?.state === 'blocked';
  d.woLabour = (w) => {
    const days = Math.max(1, diffDays(w.dueDate, w.startDate) + 1);
    return w.assigneeIds.reduce((a, id) => a + (d.workers.get(id)?.dailyRate || 0), 0) * days;
  };

  // Drawings.
  d.latestRev = (dw) => dw.revisions[dw.revisions.length - 1] || null;
  d.drawingStatus = (dw) => d.latestRev(dw)?.status || 'none';
  d.openComments = (dw) => db.drawingComments.filter((c) => c.drawingId === dw.id && c.status === 'open').length;
  d.taskDrawings = (taskId) => db.drawings.filter((dw) => dw.taskIds.includes(taskId));

  // Labour from the site diary (hours ÷ 8 × day rate).
  const rate = (id) => d.workers.get(id)?.dailyRate || 0;
  // Named workers log hours; contractor labour is a headcount at a day rate (counted as 8 h a head).
  const heads = (l) => (l.headcount || []).reduce((a, h) => a + h.count, 0);
  d.logPeople = (l) => l.attendance.length + heads(l);
  d.logHours = (l) => l.attendance.reduce((a, x) => a + x.hours, 0) + heads(l) * 8;
  d.logContractCost = (l) => (l.headcount || []).reduce((a, h) => a + h.count * h.rate, 0);
  d.logCost = (l) => l.attendance.reduce((a, x) => a + (x.hours / 8) * rate(x.workerId), 0) + d.logContractCost(l);
  d.labourPaid = (db.dailyLogs || []).reduce((a, l) => a + d.logCost(l), 0);
  d.logByDate = new Map((db.dailyLogs || []).map((l) => [l.date, l]));

  // Weather: which upcoming work is threatened by the forecast.
  d.weather = weatherState?.weather || null;
  d.weatherError = weatherState?.error || null;
  d.weatherRisks = [];
  if (d.weather) {
    for (const t of db.tasks) {
      if (!t.weather || t.status === 'done') continue;
      const n = sched.byId[t.id];
      for (const day of d.weather.daily) {
        if (day.date < today || day.date < n.start || day.date > n.finish) continue;
        const reason = weatherRisk(t.weather, day);
        if (reason) d.weatherRisks.push({ task: t, date: day.date, reason, day });
      }
    }
    d.weatherRisks.sort((a, b) => a.date.localeCompare(b.date));
  }
  d.risksForTask = (id) => d.weatherRisks.filter((r) => r.task.id === id);

  // Money.
  const unitCost = (id) => d.items.get(id)?.unitCost || 0;
  d.labourBudget = db.tasks.reduce((a, t) => a + t.budget, 0);
  d.materialEstimate = db.tasks.reduce((a, t) => a + t.materials.reduce((x, m) => x + m.qty * unitCost(m.itemId), 0), 0);
  d.estimateAtCompletion = d.labourBudget + d.materialEstimate;
  d.labourEarned = db.tasks.reduce((a, t) => a + t.budget * (sched.byId[t.id].progress / 100), 0);
  d.materialsReceived = db.purchaseOrders.reduce((a, p) => a + d.poReceivedValue(p), 0);
  d.committed = db.purchaseOrders.filter(committed).reduce((a, p) => a + d.poTotal(p), 0);
  d.costToDate = d.labourEarned + d.materialsReceived;

  // A link to a record (notifications, action items): its label, or null if it has been deleted.
  d.refLabel = (ref) => {
    if (!ref?.type) return null;
    const x = { tasks: d.tasks, workOrders: d.wos, purchaseOrders: d.pos, items: d.items, vendors: d.vendors, workers: d.workers, dailyLogs: d.logs, drawings: d.drawings, actions: d.actions, labourContractors: d.contractors }[ref.type]?.get(ref.id)
      ?? (ref.type === 'subcontracts' ? (db.subcontracts || []).find((s) => s.id === ref.id) : ref.type === 'indents' ? (db.indents || []).find((s) => s.id === ref.id) : null);
    if (!x) return null;
    if (ref.type === 'indents') return `Indent ${x.no}`;
    if (ref.type === 'dailyLogs') return `Site diary ${fmtDate(x.date)}`;
    return [x.no, x.name || x.title].filter(Boolean).join(' ');
  };
  return d;
}

// Where each kind of linked record opens: a drawer, or (drawings) its own page.
const REF_DRAWER = { indents: 'indent', tasks: 'task', workOrders: 'wo', purchaseOrders: 'po', items: 'item', vendors: 'vendor', workers: 'worker', dailyLogs: 'log', actions: 'action', subcontracts: 'subcontract', labourContractors: 'contractor' };

// ---------------------------------------------------------------------------------------
// App object handed to every view.

const app = {
  db: null,
  d: null,
  user: null,
  role: null,
  route: { view: 'overview', id: null },
  ui: Object.fromEntries(VIEWS.map((v) => [v.id, { ...(v.defaults || {}) }])),
  drawerStack: [],
  modalState: null,

  can(perm) {
    return !!this.role?.permissions.includes(perm);
  },
  /** Does this person's role show this module? (Admin → Roles & permissions → What each role sees.) */
  canView(id) {
    if (['projects', 'mywork', 'calendar'].includes(id)) return true;
    if (id === 'admin') return this.can('admin') || this.can('manage') || !Array.isArray(this.role?.views); // read-only for full-view roles, as before
    if (id === 'oversight') return this.can('manage') || this.can('admin');
    if (this.can('admin') || this.can('manage')) return true;
    const views = this.role?.views;
    return !Array.isArray(views) || views.includes(id);
  },
  /** Sees only part of the project (their own work, or material work). */
  get scoped() {
    return !!this.role && !this.can('admin') && !this.can('manage') && ['assigned', 'materials'].includes(this.role.scope);
  },
  /** The first page this person can open (phones prefer Divisions). */
  homeView() {
    if (isPhone() && this.canView('site')) return 'site';
    return this.canView('overview') ? 'overview' : 'mywork';
  },
  /** Open a linked record wherever it lives. */
  openRef(ref, { replace = true } = {}) {
    if (!ref?.type) return;
    if (ref.type === 'drawings') return this.go(`#/drawings/${ref.id}`);
    if (REF_DRAWER[ref.type]) this.openDrawer(REF_DRAWER[ref.type], ref.id, { replace });
  },
  get readOnly() {
    return !this.role || this.role.permissions.length === 0;
  },
  userName(id) {
    return this.d.users.get(id)?.name || 'Former user';
  },
  // The project this tab works in: sent with every request (and in the address of GETs, so the offline
  // copy of each project's data is kept separately).
  projectId: null,
  withProject(path) {
    if (!this.projectId) return path;
    return `${path}${path.includes('?') ? '&' : '?'}project=${encodeURIComponent(this.projectId)}`;
  },
  async switchProject(id) {
    if (!id || id === this.projectId) return;
    this.projectId = id;
    store.set('pms.project', id);
    this.closeDrawer?.();
    this.weather = null;
    this.seenNotes = null;
    this.rev = null;
    this.disconnectLive();
    await this.refresh(true);
    this.loadWeather(true);
  },
  /** A request to the server; while any is on its way, live updates wait for its answer (it carries the new data). */
  async call(method, path, body, headers = {}) {
    this.busy = (this.busy || 0) + 1;
    try {
      return await this.request(method, path, body, headers);
    } finally {
      this.busy -= 1;
    }
  },
  async request(method, path, body, headers = {}) {
    const h = { 'X-Requested-With': 'pms', ...(this.projectId ? { 'X-Project': this.projectId } : {}), ...headers };
    if (method === 'GET') path = this.withProject(path);
    let payload;
    if (body instanceof Blob) payload = body;
    else if (body !== undefined) {
      payload = JSON.stringify(body);
      h['Content-Type'] = 'application/json';
    }
    // Every change carries an id: if the answer is lost and it is sent again (below, or from the offline
    // queue), the server recognises it and doesn't make a second order, delivery or entry.
    if (method !== 'GET' && !h['X-Request-Id']) h['X-Request-Id'] = newRequestId();
    let res;
    try {
      res = await fetchWithRetry(`/api${path}`, { method, headers: h, body: payload }, { timeout: body instanceof Blob ? 180000 : 45000 });
    } catch (netErr) {
      if (netErr.name === 'TimeoutError') {
        // It may have arrived: say so plainly rather than "not saved". Trying again is safe (same id).
        const label = queueLabel(method, path);
        if (label) {
          await enqueue({ method, path, headers: h, body: payload ?? null, label });
          await this.refreshQueue();
          this.toast(tr('The connection is very slow — {what} is kept on this phone and will be sent again (it won’t be saved twice).', { what: tr(label.toLowerCase()) }), 'info');
          return { queued: true };
        }
        throw new Error(method === 'GET' ? 'The server is taking too long to answer. Check the connection and try again.' : "The server didn't answer in time, so this may or may not have been saved. Wait a moment for the page to update, then check before trying again.");
      }
      // No signal: keep site entries on this phone and send them later; anything else needs a connection.
      const label = queueLabel(method, path);
      if (!label) throw new Error(navigator.onLine === false ? tr("You're offline. This needs a connection — try again when you have signal.") : "Can't reach the Site PMS server, so this wasn't saved. Check the app is running, then try again.");
      await enqueue({ method, path, headers: h, body: payload ?? null, label });
      this.offline = true;
      await this.refreshQueue();
      this.toast(tr("No signal — {what} saved on this phone. It will be sent when you're back online.", { what: tr(label.toLowerCase()) }), 'info');
      return { queued: true };
    }
    let data = {};
    try {
      data = await res.json();
    } catch {
      /* non-JSON */
    }
    if (res.status === 401 && !path.startsWith('/auth/')) {
      this.closeModal(false);
      showAuth({ message: data.error });
      throw new Error(data.error || 'Please sign in again.');
    }
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
    if (data.db) this.setDb(data.db, data.rev);
    return data;
  },
  async mutate(method, path, body, success) {
    try {
      const r = await this.call(method, path, body);
      if (success) this.toast(success, 'good');
      return r;
    } catch (e) {
      this.toast(e.message, 'error');
      return null;
    }
  },
  setDb(db, rev) {
    if (rev) this.rev = rev;
    if (db.currentProject && db.currentProject !== this.projectId) {
      this.projectId = db.currentProject;
      store.set('pms.project', db.currentProject);
    }
    this.stale = false;
    this.db = db;
    if (this.liveProject !== this.projectId || (!this.live && Date.now() - (this.liveTriedAt || 0) > 60000)) this.connectLive();
    this.d = derive(db, this.weather);
    setFormat(db.project);
    this.pickUser();
    this.announce(db.notifications || []);
    this.render();
  },

  // ---- Live updates: open screens poll a revision number and refresh when someone else changes something.
  rev: null,
  stale: false,
  editing: false,
  seenNotes: null,
  /** Toast notifications that arrived since the last refresh (not the ones already there at sign-in). */
  announce(list) {
    const fresh = this.seenNotes ? list.filter((n) => !n.read && !this.seenNotes.has(n.id)) : [];
    this.seenNotes = new Set(list.map((n) => n.id));
    for (const n of fresh.slice(0, 2)) {
      const who = this.d.users.get(n.byUserId)?.name;
      this.toast(who ? `${who} ${n.text}` : n.text, 'info');
    }
    if (fresh.length > 2) this.toast(`${fresh.length - 2} more new notifications — see My work.`, 'info');
  },
  /**
   * Live updates: one event stream per open screen (GET /api/events). The server sends the project's
   * revision after every change; when it differs from ours, fetch the new data. Polling (below) stays as
   * the fallback while the stream is down, and catches anything missed.
   */
  live: null,
  liveAt: 0,
  connectLive() {
    this.disconnectLive();
    if (!this.db || typeof EventSource === 'undefined' || document.hidden || this.offline) return;
    const es = new EventSource(this.withProject('/api/events'));
    this.live = es;
    this.liveProject = this.projectId;
    this.liveTriedAt = Date.now();
    es.addEventListener('rev', (ev) => {
      if (this.live !== es) return;
      this.liveAt = Date.now();
      let p;
      try {
        p = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (p.rev && p.rev !== this.rev) this.revSeen(p.rev);
    });
    es.addEventListener('signin', () => this.poll(true)); // session ended or access removed: the check shows sign-in
    es.onopen = () => {
      this.liveAt = Date.now();
    };
    es.onerror = () => {
      // The browser reconnects by itself; if the server refused the stream, polling carries on.
      if (es.readyState === EventSource.CLOSED && this.live === es) this.live = null;
    };
  },
  disconnectLive() {
    this.live?.close();
    this.live = null;
    this.liveProject = undefined;
  },
  liveUp() {
    return !!this.live && this.live.readyState === EventSource.OPEN && Date.now() - this.liveAt < 60000;
  },
  /** Someone changed something: fetch it — after any request of ours in flight has brought its own copy. */
  revSeen(rev) {
    this.pendingRev = rev;
    clearTimeout(this.revTimer);
    this.revTimer = setTimeout(() => {
      if (this.pendingRev === this.rev) return;
      if (this.busy || this.polling) return this.revSeen(this.pendingRev);
      this.poll(true, this.pendingRev);
    }, 250);
  },
  async poll(force = false, knownRev = null) {
    if (!this.db || this.offline || this.polling || (!force && document.hidden)) return;
    // The live stream already tells us about changes; poll only as a slower safety net while it works.
    if (!force && this.liveUp() && Date.now() - (this.lastPoll || 0) < 60000) return;
    this.lastPoll = Date.now();
    this.polling = true;
    try {
      let p = knownRev ? { rev: knownRev } : null;
      if (!p) {
        const res = await fetchWithRetry(this.withProject('/api/ping'), { headers: { 'X-Requested-With': 'pms' } }, { timeout: 15000, retries: 0 });
        if (res.status === 401) return showAuth({ message: 'Your session has ended. Please sign in again.' });
        if (!res.ok) return;
        p = await res.json();
      }
      if (p.rev === this.rev) return;
      // Don't wipe something being typed into a page (not a pop-up form): offer the refresh instead.
      if (this.editing || inPageFieldFocused()) {
        if (!this.stale) {
          this.stale = true;
          renderShell();
        }
        return;
      }
      await this.refresh();
    } catch {
      /* no connection: the offline handling takes over */
    } finally {
      this.polling = false;
    }
  },
  async refresh(switching = false) {
    const res = await fetchWithRetry(this.withProject('/api/db'), {}, { timeout: 60000 });
    if (switching && !res.ok) {
      const err = await res.json().catch(() => ({}));
      this.toast(err.error || "Couldn't open that project.", 'error');
      store.set('pms.project', null);
      this.projectId = null;
      return this.refresh();
    }
    if (!res.ok || (res.headers.get('X-From-Cache') && !switching)) return;
    const data = await res.json();
    if (data.db) this.setDb(data.db, data.rev);
  },
  sessionUserId: null,
  weather: null,
  async loadWeather(force = false) {
    if (this.weatherLoading) return;
    if (!force && this.weather?.weather && Date.now() - Date.parse(this.weather.weather.fetchedAt) < 30 * 60 * 1000) return;
    if (!force && Date.now() - (this.weatherAttemptAt || 0) < 60 * 1000) return; // don't hammer a failing service
    this.weatherAttemptAt = Date.now();
    this.weatherLoading = true;
    try {
      const r = await this.call('GET', '/weather');
      this.weather = { weather: r.weather, error: r.error };
    } catch (e) {
      this.weather = { weather: this.weather?.weather || null, error: e.message };
    }
    this.weatherLoading = false;
    if (this.db) {
      this.d = derive(this.db, this.weather);
      this.render();
    }
  },
  pickUser() {
    this.user = this.db.users.find((u) => u.id === this.sessionUserId) || null;
    this.role = this.user ? this.d.roles.get(this.user.roleId) : null;
  },
  // Offline: entries waiting on this phone, and whether we're showing saved data.
  pending: 0,
  pendingFailed: 0,
  offline: false,
  savedAt: null,
  async refreshQueue() {
    const q = await queued();
    this.pending = q.filter((x) => !x.error).length;
    this.pendingFailed = q.filter((x) => x.error).length;
    if (this.db) this.render();
  },
  async sync({ quiet = false } = {}) {
    if (this.syncing) return;
    this.syncing = true;
    try {
      const r = await flush();
      if (r.lastDb) {
        this.offline = false;
        this.setDb(r.lastDb);
      }
      await this.refreshQueue();
      if (r.sent) this.toast(getLang() === 'hi' ? tr('{n} saved offline sent.', { n: r.sent }) : `${r.sent} ${r.sent === 1 ? 'entry' : 'entries'} saved offline ${r.sent === 1 ? 'has' : 'have'} been sent.`);
      if (r.signIn) this.toast(`Sign in again to send the ${r.waiting} ${r.waiting === 1 ? 'entry' : 'entries'} waiting on this phone.`, 'error');
      else if (r.failed && !quiet) this.toast(`${r.failed} offline ${r.failed === 1 ? 'entry was' : 'entries were'} rejected — open "Sync" in the top bar to see why.`, 'error');
    } finally {
      this.syncing = false;
    }
  },
  async signOut() {
    if (this.pending) {
      const ok = await this.confirm({ title: 'Entries not sent yet', message: `${this.pending} ${this.pending === 1 ? 'entry is' : 'entries are'} still waiting on this phone and will be lost if you sign out now. Sign out anyway?`, confirmLabel: 'Sign out and discard', danger: true });
      if (!ok) return;
    }
    await clearQueue().catch(() => {});
    navigator.serviceWorker?.controller?.postMessage('clear-data');
    this.pending = 0;
    this.pendingFailed = 0;
    this.disconnectLive();
    try {
      await fetch('/api/auth/logout', { method: 'POST', headers: { 'X-Requested-With': 'pms' } });
    } catch {
      /* offline */
    }
    this.db = null;
    this.drawerStack = [];
    this.closeModal(false);
    $('#drawer-root').innerHTML = '';
    showAuth({ message: 'You have signed out.' });
  },
  changePassword() {
    this.modal({
      title: 'Change your password',
      body: String(html`<div class="form">
        <div class="field full"><label>Current password</label><input type="password" name="current" required autocomplete="current-password"></div>
        <div class="field full"><label>New password</label><input type="password" name="next" required minlength="8" autocomplete="new-password"><span class="hint">At least 8 characters. Other devices signed in as you will be signed out.</span></div>
        <div class="field full"><label>Repeat new password</label><input type="password" name="again" required autocomplete="new-password"></div>
      </div>`),
      submitLabel: 'Change password',
      onSubmit: async (form, data) => {
        if (data.next !== data.again) throw new Error("The new passwords don't match.");
        await this.call('POST', '/auth/password', { current: data.current, next: data.next });
        this.toast('Password changed.');
      },
    });
  },

  go(hash) {
    if (location.hash === hash) this.render();
    else location.hash = hash;
  },
  openDrawer(type, id, { replace = false } = {}) {
    if (!DRAWERS[type]) return;
    if (replace) this.drawerStack = [];
    const top = this.drawerStack[this.drawerStack.length - 1];
    if (!top || top.type !== type || top.id !== id) this.drawerStack.push({ type, id });
    this.renderDrawer();
  },
  closeDrawer() {
    this.drawerStack = [];
    this.renderDrawer();
  },
  // Where keyboard focus goes back to when a drawer or pop-up closes (the button or row that opened it).
  drawerReturn: null,
  modalReturn: null,

  /** A reminder that stays until it's dismissed, with a button to open the item. */
  reminder(message, actionId) {
    const el = document.createElement('div');
    el.className = 'toast reminder';
    el.setAttribute('role', 'alert');
    el.innerHTML = `${icon('bell')}<div><div>${esc(message)}</div><div class="toast-btns"><button type="button" data-open>Open</button><button type="button" data-dismiss>Dismiss</button></div></div>`;
    el.querySelector('[data-open]').addEventListener('click', () => {
      el.remove();
      if (this.d?.actions.get(actionId)) this.openDrawer('action', actionId, { replace: true });
    });
    el.querySelector('[data-dismiss]').addEventListener('click', () => el.remove());
    $('#toasts').append(el);
  },
  /** Reminders for my own timed work today: 15 min before it starts, 30 min before it's due, and when it's due. */
  checkReminders() {
    if (!this.db || !this.user) return;
    const today = todayISO();
    let seen;
    try {
      seen = JSON.parse(store.get('pms.reminded') || '{}');
    } catch {
      seen = {};
    }
    if (seen.day !== today) seen = { day: today, keys: [] };
    const now = new Date();
    const mins = (hm) => {
      const [h, m] = hm.split(':').map(Number);
      return Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m) - now) / 60000);
    };
    const fire = (key, msg, id) => {
      if (seen.keys.includes(key)) return;
      seen.keys.push(key);
      this.reminder(msg, id);
    };
    for (const a of this.db.actions || []) {
      if (a.status !== 'open' || a.assigneeId !== this.user.id) continue;
      if (a.startTime && a.startDate === today) {
        const m = mins(a.startTime);
        if (m <= 15 && m > -5) fire(`${a.id}:start`, `${a.no} “${a.title}” starts ${m > 0 ? `in ${m} min` : 'now'}.`, a.id);
      }
      if (a.dueTime && a.dueDate === today) {
        const m = mins(a.dueTime);
        if (m <= 30 && m > 0) fire(`${a.id}:soon`, `${a.no} “${a.title}” is due in ${m} min.`, a.id);
        else if (m <= 0 && m > -30) fire(`${a.id}:due`, `${a.no} “${a.title}” is due now — mark it done or tell whoever assigned it.`, a.id);
      }
    }
    store.set('pms.reminded', JSON.stringify(seen));
  },
  toast(message, kind = 'good') {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.innerHTML = `${icon(kind === 'error' ? 'alertCircle' : kind === 'info' ? 'info' : 'checkCircle')}<div>${esc(message)}</div>`;
    $('#toasts').append(el);
    setTimeout(() => el.remove(), kind === 'error' ? 7000 : 3500);
  },

  /** Modal form. onSubmit(form, data, submitter) may throw to show an error inline. */
  modal({ title, body, submitLabel = tr('Save'), wide = false, danger = false, onSubmit, onCancel, onMount, extraButtons = '', hideSubmit = false }) {
    if (!this.modalState) this.modalReturn = document.activeElement;
    this.modalState = { onSubmit, onCancel };
    const root = $('#modal-root');
    root.innerHTML = String(html`<div class="modal-wrap">
      <form class="modal ${wide ? 'wide' : ''}" novalidate autocomplete="off" role="dialog" aria-modal="true" aria-label="${title}">
        <div class="modal-head"><h2>${title}</h2><button type="button" class="btn ghost icon" data-action="modal-close" aria-label="Close">${icon('x')}</button></div>
        <div class="modal-body"><div class="modal-error"></div>${raw(body)}</div>
        <div class="modal-foot">${raw(extraButtons)}<button type="button" class="btn" data-action="modal-close">${tr('Cancel')}</button>${hideSubmit ? '' : html`<button type="submit" class="btn ${danger ? 'danger solid' : 'primary'}" value="primary">${submitLabel}</button>`}</div>
      </form></div>`);
    const form = root.querySelector('form');
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const submitter = ev.submitter?.value || 'primary';
      const missing = [...form.querySelectorAll('[required]')].find((el) => !String(el.value).trim());
      const errBox = form.querySelector('.modal-error');
      if (missing) {
        errBox.innerHTML = String(html`<div class="notice crit" role="alert">${icon('alertCircle')}<div>Please fill in “${missing.closest('.field')?.querySelector('label')?.textContent || missing.name}”.</div></div>`);
        form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
        missing.setAttribute('aria-invalid', 'true');
        missing.focus();
        return;
      }
      const buttons = form.querySelectorAll('button');
      buttons.forEach((b) => (b.disabled = true));
      try {
        await onSubmit?.(form, formData(form), submitter);
        this.closeModal(false);
      } catch (e) {
        errBox.innerHTML = String(html`<div class="notice crit" role="alert">${icon('alertCircle')}<div>${e.message}</div></div>`);
        errBox.scrollIntoView({ block: 'nearest' });
        buttons.forEach((b) => (b.disabled = false));
      }
    });
    onMount?.(form);
    setTimeout(() => form.querySelector('input:not([type=hidden]):not([type=search]), select, textarea')?.focus(), 30);
  },
  closeModal(cancelled = true) {
    const st = this.modalState;
    this.modalState = null;
    $('#modal-root').innerHTML = '';
    if (cancelled) st?.onCancel?.();
    const back = this.modalReturn;
    this.modalReturn = null;
    if (!this.modalState && document.activeElement === document.body) refocus(back);
  },
  confirm({ title, message, confirmLabel = 'Confirm', danger = false }) {
    return new Promise((resolve) => {
      this.modal({
        title,
        body: String(html`<p style="margin:4px 0 6px">${message}</p>`),
        submitLabel: confirmLabel,
        danger,
        onSubmit: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
  },

  render() {
    if (!this.db) return;
    this.editing = false;
    const focus = captureFocus();
    if (!this.canView(this.route.view)) {
      // A page this role doesn't show: go to their home page instead.
      this.route = { view: this.homeView(), id: null };
      history.replaceState(null, '', `#/${this.route.view}`);
    }
    renderShell();
    const view = VIEW_BY_ID[this.route.view] || overview;
    const main = $('#view');
    main.innerHTML = String(view.render(this));
    // Each page title gets its module's icon, so pages are recognisable at a glance.
    const titleBox = main.querySelector('.page-head > div:first-child');
    if (titleBox?.querySelector(':scope > h1') && view.icon) {
      titleBox.classList.add('titled');
      titleBox.insertAdjacentHTML('afterbegin', `<span class="page-ico" aria-hidden="true">${icon(view.icon)}</span>`);
    }
    view.mount?.(this, main);
    this.renderDrawer();
    restoreFocus(focus);
  },
  renderDrawer() {
    const root = $('#drawer-root');
    const top = this.drawerStack[this.drawerStack.length - 1];
    if (!top) {
      const wasOpen = !!root.innerHTML;
      root.innerHTML = '';
      delete root.dataset.key;
      const back = this.drawerReturn;
      this.drawerReturn = null;
      if (wasOpen && !this.modalState) refocus(back);
      return;
    }
    if (!root.innerHTML) this.drawerReturn = document.activeElement;
    const exists = drawerTarget(top);
    if (!exists) {
      this.drawerStack.pop();
      this.renderDrawer();
      return;
    }
    const scroll = root.querySelector('.drawer-body')?.scrollTop || 0;
    const same = root.dataset.key === `${top.type}:${top.id}`;
    root.innerHTML = String(html`<div class="backdrop" data-action="drawer-close"></div><aside class="drawer" role="dialog" aria-modal="true">${raw(DRAWERS[top.type](this, top.id))}</aside>`);
    root.dataset.key = `${top.type}:${top.id}`;
    const aside = root.querySelector('.drawer');
    const heading = aside.querySelector('h1, h2, h3');
    if (heading) aside.setAttribute('aria-label', heading.textContent.trim());
    aside.tabIndex = -1;
    if (same) root.querySelector('.drawer-body').scrollTop = scroll;
    else if (!this.modalState) aside.focus({ preventScroll: true });
  },
  get canGoBack() {
    return this.drawerStack.length > 1;
  },
};

function drawerTarget({ type, id }) {
  const col = { task: 'tasks', item: 'items', vendor: 'vendors', po: 'pos', wo: 'wos', worker: 'workers', log: 'logs', action: 'actions' }[type];
  return col ? app.d[col].get(id) : true;
}

/** Is the cursor in a field that belongs to the page or a drawer (not a pop-up form or a search box)? */
function inPageFieldFocused() {
  const el = document.activeElement;
  if (!el || !el.matches?.('input, textarea, select') || el.closest('#modal-root')) return false;
  if (el.dataset.key || el.type === 'search' || el.type === 'range') return false;
  return !!el.closest('#view, #drawer-root');
}

/** Shared drawer layout. */
export function drawerLayout(appRef, { eyebrow, title, pills = '', actions = '', body }) {
  return String(html`<div class="drawer-head">
      ${appRef.canGoBack ? html`<button class="btn ghost icon" data-action="drawer-back" aria-label="Back">${icon('arrowLeft')}</button>` : ''}
      <div class="grow">
        <div class="eyebrow">${eyebrow}</div>
        <h2>${title}</h2>
        ${pills ? html`<div class="pills">${raw(pills)}</div>` : ''}
      </div>
      <button class="btn ghost icon" data-action="drawer-close" aria-label="Close">${icon('x')}</button>
    </div>
    <div class="drawer-body">${actions ? html`<div class="drawer-actions">${raw(actions)}</div>` : ''}${raw(body)}</div>`);
}

// ---------------------------------------------------------------------------------------
// Shell

function renderShell() {
  const { db, d } = app;
  const sched = d.sched;
  const dayNo = Math.max(0, sched.nowOffset + 1);
  const totalDays = Math.max(sched.forecastEnd, dayNo);
  const nav = NAV.filter((g) => g.ids.some((id) => !VIEW_BY_ID[id].hidden?.(app) && app.canView(id))).map(
    (g) => html`<div class="nav-group">${g.group ? html`<div class="nav-label">${tr(g.group)}</div>` : ''}<nav class="nav" aria-label="${g.group ? tr(g.group) : 'Main'}">${g.ids.filter((id) => !VIEW_BY_ID[id].hidden?.(app) && app.canView(id)).map((id) => {
      const v = VIEW_BY_ID[id];
      const b = v.badge?.(app);
      return html`<a href="#/${id}" class="${app.route.view === id ? 'active' : ''}" ${raw(app.route.view === id ? 'aria-current="page"' : '')}>${icon(v.icon)}<span>${tr(v.label)}</span>${b ? html`<span class="badge ${b.kind || ''}" title="${b.title || ''}">${b.n}</span>` : ''}</a>`;
    })}</nav></div>`,
  );
  const userName = app.user?.name || '?';
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  $('#sidebar').innerHTML = String(html`
    <div class="brand"><div class="brand-mark">${icon('building')}</div><div><b>Site PMS</b><span>${tr('Construction planner')}</span></div></div>
    ${nav}
    <div class="sidebar-foot">
      <div class="today-card">${icon('calendar')}<div><b>${fmtDate(d.today, { year: true })}</b><span>${tr('Day')} ${dayNo}${db.tasks.length ? ` of ~${totalDays}` : ''}</span></div></div>
      <div class="foot-note">${tr('Data saved on this machine')}</div>
    </div>`);
  $('#topbar').innerHTML = String(html`
    <button class="btn ghost icon menu-btn" data-action="menu-toggle" aria-label="Menu" aria-expanded="false" aria-controls="sidebar">${icon('menu')}</button>
    <div class="project">
      <span class="proj-ico" aria-hidden="true">${initials(db.project.name)}</span>
      <div class="proj-text">${(db.projectList || []).length > 1 || app.can('admin') ? html`<button class="proj-switch" data-action="proj-menu" aria-haspopup="true" aria-expanded="false" aria-label="Switch project"><b>${db.project.name}</b>${icon('chevronDown')}</button>` : html`<b>${db.project.name}</b>`}<span>${db.project.location ? `${db.project.location} · ` : ''}${tr('Day')} ${dayNo}${db.tasks.length ? ` of ~${totalDays}` : ''} · ${plural(db.tasks.length, 'task')}</span></div>
    </div>
    <div class="spacer"></div>
    <button class="search-btn" data-action="palette-open" aria-label="Search or jump to (${isMac ? '⌘' : 'Ctrl'} K)">${icon('search')}<span class="search-ph">${tr('Search or jump to…')}</span><kbd>${isMac ? '⌘' : 'Ctrl'} K</kbd></button>
    ${app.offline ? html`<span class="pill warning" data-tip="No connection. Showing data saved ${app.savedAt ? `at ${app.savedAt}` : 'earlier'}.">${icon('alertCircle')}${tr('Offline')}</span>` : ''}
    ${app.stale ? html`<button class="btn sm primary" data-action="refresh-now" data-tip="Someone else has made changes. Your unsaved typing on this page will be lost.">${icon('refresh')}<span class="hide-sm">New changes — </span>refresh</button>` : ''}
    ${app.pending || app.pendingFailed ? html`<button class="btn sm ${app.pendingFailed ? 'danger' : ''}" data-action="sync-open">${icon('refresh')}${app.pending ? tr('{n} to send', { n: app.pending }) : ''}${app.pending && app.pendingFailed ? ' · ' : ''}${app.pendingFailed ? tr('{n} rejected', { n: app.pendingFailed }) : ''}</button>` : ''}
    <button class="btn ghost icon bell-btn" data-action="open-inbox" aria-label="Notifications${d.unread ? ` (${d.unread} unread)` : ''}" data-tip="${d.unread ? `${plural(d.unread, 'unread notification')}` : 'Notifications'}">${icon('bell')}${d.unread ? html`<span class="bell-count">${d.unread > 99 ? '99+' : d.unread}</span>` : ''}</button>
    <div class="acting">
      <button class="user-btn" data-action="user-menu" aria-haspopup="true" aria-expanded="false" aria-label="Account: ${userName}">
        <span class="avatar" style="--av-h:${avatarHue(userName)}" aria-hidden="true">${initials(userName)}</span>
        <span class="who-label"><b>${userName}</b><span>${app.role?.name || 'No role'}</span></span>
        ${icon('chevronDown', 'chev')}
      </button>
    </div>`);
  // Phone tab bar (shown by CSS on narrow screens only): the quick site extension of the dashboard.
  const r = app.route;
  const tab = r.view === 'site' ? (r.id === 'capture' ? 'capture' : 'divisions') : r.view === 'mywork' ? 'mywork' : '';
  const myBadge = VIEW_BY_ID.mywork.badge?.(app);
  const tabLink = (key, href, iconName, label, badge) => html`<a href="${href}" class="${tab === key ? 'on' : ''}" ${raw(tab === key ? 'aria-current="page"' : '')}>${icon(iconName)}<span>${tr(label)}</span>${badge ? html`<i class="tab-badge">${badge}</i>` : ''}</a>`;
  $('#tabbar').innerHTML = String(html`${app.canView('site') ? html`${tabLink('divisions', '#/site', 'layers', 'Divisions')}${tabLink('capture', '#/site/capture', 'camera', 'Capture', app.pending || '')}` : ''}${tabLink('mywork', '#/mywork', 'task', 'My day', myBadge?.n || '')}<button type="button" class="${tab ? '' : 'on'}" data-action="menu-toggle" aria-label="${tr('Menu')}: ${tr('full dashboard')}">${icon('menu')}<span>${tr('Menu')}</span></button>`);
  const banner = $('#banner');
  // The internet is up but the app's own server isn't answering (e.g. it was stopped on this computer).
  const serverDown = app.offline && navigator.onLine !== false;
  banner.innerHTML = serverDown
    ? String(html`<div class="readonly-banner offline-banner">${icon('alertCircle')}<span><b>Can't reach the Site PMS server.</b> You're seeing the last saved copy${app.savedAt ? ` (${app.savedAt})` : ''}, so changes can't be saved yet. If the app runs on this computer, start it again (<code>npm start</code> in the pms folder), then reload this page.</span></div>`)
    : app.offline
    ? String(html`<div class="readonly-banner offline-banner">${icon('alertCircle')}<span><b>${tr("You're offline.")}</b> ${tr('Showing data saved on this phone')}${app.savedAt ? ` (${app.savedAt})` : ''}. ${tr('Site diary, measurements, labour advances, photos and deliveries you record are kept here and sent when the signal is back.')}</span></div>`)
    : app.readOnly
    ? String(html`<div class="readonly-banner">${icon('eye')}<span>You're signed in as <b>${app.user?.name}</b> (${app.role?.name || 'no role'}) with read-only access. Ask an administrator if you need to make changes.</span></div>`)
    : '';
  document.title = `${d.unread ? `(${d.unread}) ` : ''}${tr(VIEW_BY_ID[app.route.view]?.label || 'Overview')} · ${db.project.name}`;
}

function captureFocus() {
  const el = document.activeElement;
  if (!el || !el.dataset?.key) return null;
  return { key: el.dataset.key, start: el.selectionStart, end: el.selectionEnd };
}
function restoreFocus(f) {
  if (!f) return;
  const el = document.querySelector(`[data-key="${CSS.escape(f.key)}"]`);
  if (!el) return;
  el.focus();
  try {
    if (f.start != null) el.setSelectionRange(f.start, f.end);
  } catch {
    /* not a text input */
  }
}

// ---------------------------------------------------------------------------------------
// Events

Object.assign(ACTIONS, ...VIEWS.map((v) => v.actions || {}), {
  'drawer-close': () => app.closeDrawer(),
  'drawer-back': () => {
    app.drawerStack.pop();
    app.renderDrawer();
  },
  'modal-close': () => app.closeModal(),
  open: (a, el) => {
    const inDrawer = !!el.closest('.drawer');
    app.openDrawer(el.dataset.type, el.dataset.id, { replace: !inDrawer });
  },
  'theme-toggle': () => {
    const cur = document.documentElement.dataset.theme;
    setTheme(cur === 'light' ? 'dark' : cur === 'dark' ? undefined : 'light');
  },
  'theme-set': (a, el) => {
    setTheme(el.dataset.value === 'system' ? undefined : el.dataset.value);
    document.querySelectorAll('.user-pop [data-action="theme-set"]').forEach((b) => {
      const on = b === el;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  },
  shortcuts: () => {
    const mod = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl';
    const rows = [[[mod, 'K'], 'Search, jump to a page or start something new'], [['/'], 'Search (when not typing in a box)'], [['↑', '↓', 'Enter'], 'Move through search results and open one'], [['Esc'], 'Close a pop-up, side panel or menu'], [['?'], 'Show this list']];
    app.modal({
      title: 'Keyboard shortcuts',
      hideSubmit: true,
      body: String(html`<div class="kbd-list">${rows.map(([keys, what]) => html`<div><span>${keys.map((k) => html`<kbd>${k}</kbd>`)}</span><span>${what}</span></div>`)}</div>`),
    });
  },
  'palette-open': () => openPalette(app, palettePages(), '', paletteCommands()),
  // Account menu: who you are, personal settings, theme and sign out — in one place.
  'user-menu': (a, el) => {
    if (document.querySelector('.user-pop')) return closeUserPop();
    closeProjPop();
    const theme = document.documentElement.dataset.theme || 'system';
    const name = app.user?.name || '?';
    const pop = document.createElement('div');
    pop.className = 'user-pop';
    pop.setAttribute('role', 'menu');
    pop.innerHTML = String(html`
      <div class="user-pop-head"><span class="avatar lg" style="--av-h:${avatarHue(name)}" aria-hidden="true">${initials(name)}</span><div><b>${name}</b><span>${app.role?.name || 'No role'}</span>${app.user?.email ? html`<span>${app.user.email}</span>` : ''}</div></div>
      <button data-action="my-settings" role="menuitem">${icon('settings')}<span>${tr('My settings')}</span><small>${tr('Language')}</small></button>
      <button data-action="change-password" role="menuitem">${icon('lock')}<span>${tr('Change password')}</span></button>
      <button data-action="shortcuts" role="menuitem">${icon('info')}<span>Keyboard shortcuts</span><small><kbd>?</kbd></small></button>
      <div class="user-pop-theme"><span>${tr('Theme')}</span><div class="seg">${[['light', 'sun', 'Light'], ['dark', 'moon', 'Dark'], ['system', 'monitor', 'Auto']].map(([v, ic, l]) => html`<button type="button" class="${theme === v ? 'on' : ''}" data-action="theme-set" data-value="${v}" aria-pressed="${theme === v ? 'true' : 'false'}">${icon(ic)}${l}</button>`)}</div></div>
      <button data-action="sign-out" role="menuitem" class="danger">${icon('logout')}<span>${tr('Sign out')}</span></button>`);
    el.closest('.acting').append(pop);
    el.setAttribute('aria-expanded', 'true');
    pop.querySelector('button')?.focus();
    setTimeout(() => document.addEventListener('click', function close(ev) {
      if (!pop.isConnected) return document.removeEventListener('click', close);
      if (ev.target.closest('[data-action="theme-set"]')) return;
      if (!ev.target.closest('[data-action="user-menu"]')) { closeUserPop(); document.removeEventListener('click', close); }
    }), 0);
  },
  'proj-menu': (a, el) => {
    const list = (app.db.projectList || []).filter((p) => !p.archived || p.id === app.projectId);
    if (document.querySelector('.proj-pop')) return closeProjPop();
    const pop = document.createElement('div');
    pop.className = 'proj-pop';
    pop.innerHTML = String(html`${list.map((p) => html`<button class="${p.id === app.projectId ? 'on' : ''}" data-action="proj-switch" data-id="${p.id}">${icon(p.id === app.projectId ? 'check' : 'building')}<span>${p.name}</span></button>`)}
      <a href="#/projects" data-action="proj-close">${icon('layers')}<span>All projects</span></a>`);
    el.closest('.project').append(pop);
    el.setAttribute('aria-expanded', 'true');
    pop.querySelector('button.on, button, a')?.focus();
    setTimeout(() => document.addEventListener('click', function close(ev) {
      if (!pop.isConnected) return document.removeEventListener('click', close);
      if (!pop.contains(ev.target) && !ev.target.closest('[data-action="proj-menu"]')) { closeProjPop(); document.removeEventListener('click', close); }
    }), 0);
  },
  'skip-to-content': () => $('#view')?.focus(),
  'proj-close': () => {
    closeProjPop();
    app.go('#/projects');
  },
  'proj-switch': async (a, el) => {
    closeProjPop();
    await app.switchProject(el.dataset.id);
    if (app.route.view === 'projects') app.go('#/overview');
  },
  'menu-toggle': () => syncMenu(document.querySelector('.shell').classList.toggle('nav-open')),
  'ui-set': (a, el) => {
    const [viewId, key] = el.dataset.key.split('.');
    const value = el.dataset.value ?? (el.type === 'checkbox' ? el.checked : el.value);
    app.ui[viewId][key] = value;
    app.render();
  },
  'checklist-filter': (a, el) => {
    const q = el.value.trim().toLowerCase();
    el.closest('.checklist').querySelectorAll('label[data-text]').forEach((l) => l.classList.toggle('hidden', !!q && !l.dataset.text.includes(q)));
  },
  'lines-add': (a, el) => {
    const wrap = el.closest('form').querySelector(`[data-lines="${el.dataset.target}"]`);
    const tpl = wrap.querySelector('template');
    const node = tpl.content.firstElementChild.cloneNode(true);
    wrap.querySelector('.lines-rows').append(node);
    node.querySelector('select, input')?.focus();
  },
  'lines-remove': (a, el) => el.closest('[data-line]').remove(),
  'sign-out': () => app.signOut(),
  // Personal settings for this phone/computer: interface language (English by default) and password.
  'my-settings': () => {
    app.modal({
      title: tr('My settings'),
      body: String(html`<div class="form">
        <div class="field full"><label>${tr('Language')}</label>
          <select name="lang">${LANGS.map((l) => html`<option value="${l.code}" ${raw(getLang() === l.code ? 'selected' : '')}>${l.label}</option>`)}</select>
          <span class="hint">${tr('English is the default. Hindi covers the site screens (diary, photos, deliveries, measurements, labour advances); office screens stay in English. Saved on this device only.')}</span>
        </div>
        <div class="field full"><label>${tr('Password')}</label><div><button type="button" class="btn" data-action="change-password">${icon('lock')}${tr('Change password')}</button></div></div>
      </div>`),
      submitLabel: tr('Save'),
      onSubmit: async (form, data) => {
        if (data.lang !== getLang()) {
          setLang(data.lang);
          app.render();
        }
      },
    });
  },
  'sync-open': async () => {
    const q = await queued();
    app.modal({
      title: tr('Entries saved on this phone'),
      body: String(html`<p class="ink2" style="margin-top:0">${tr("Recorded without a connection. They're sent in order once you're back online.")}</p>
        <div class="list">${q.map((it) => html`<div class="list-item"><div class="grow"><div class="title">${tr(it.label.toLowerCase()) === it.label.toLowerCase() ? it.label : tr(it.label.toLowerCase())}</div><div class="meta">${tr('Saved')} ${fmtDate(it.at.slice(0, 10))}, ${new Date(it.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${it.error ? html` · <span style="color:var(--critical-ink)">${tr('Rejected:')} ${it.error}</span>` : ` · ${tr('waiting')}`}</div></div>
          <button type="button" class="btn sm ghost danger" data-action="sync-discard" data-id="${it.id}">${tr('Discard')}</button></div>`)}</div>`),
      submitLabel: navigator.onLine ? tr('Send now') : tr('Close'),
      onSubmit: async () => {
        if (navigator.onLine) await app.sync();
      },
    });
  },
  'sync-discard': async (a, el) => {
    if (!(await app.confirm({ title: 'Discard this entry?', message: "It was never sent, so it will be lost.", confirmLabel: 'Discard', danger: true }))) return;
    await dequeue(Number(el.dataset.id));
    await app.refreshQueue();
    app.closeModal?.(false);
  },
  'change-password': () => app.changePassword(),
  'refresh-now': () => app.refresh(),
  'open-inbox': () => {
    app.ui.mywork.tab = 'inbox';
    app.go('#/mywork');
  },
  'open-ref': (a, el) => app.openRef({ type: el.dataset.refType, id: el.dataset.refId }, { replace: !el.closest('.drawer') }),
});

// Typing into a page form (Admin → Project settings, a drawer's comment box…) holds back live refreshes.
document.addEventListener('input', (ev) => {
  const el = ev.target;
  if (el.closest?.('#modal-root') || el.dataset?.key || el.type === 'search' || el.type === 'range') return;
  if (el.closest?.('#view, #drawer-root')) app.editing = true;
});

function dispatch(attr, ev) {
  const el = ev.target.closest(`[data-${attr}]`);
  if (!el) return;
  const name = el.dataset[attr];
  const fn = ACTIONS[name];
  if (!fn) return;
  if (attr === 'action') ev.preventDefault();
  fn(app, el, ev);
}

// Forms outside the modal (e.g. project settings) never do a native submit; Enter runs their action button.
document.addEventListener('submit', (ev) => {
  if (ev.defaultPrevented) return;
  ev.preventDefault();
  const form = ev.target;
  const btn = ev.submitter?.dataset.action ? ev.submitter : form.querySelector('button[data-action]:not([type=button])') || form.querySelector('[data-action]');
  btn?.click();
});

let backdropDown = false;
document.addEventListener('mousedown', (ev) => {
  backdropDown = ev.target.classList?.contains('modal-wrap');
});
document.addEventListener('click', (ev) => {
  // Close the modal only for a click that started and ended on the dimmed backdrop.
  if (ev.target.classList?.contains('modal-wrap')) {
    if (backdropDown) app.closeModal();
    return;
  }
  if (ev.target.closest('.nav a')) closeMenu();
  if (ev.target.closest('.shell.nav-open') && !ev.target.closest('.sidebar') && !ev.target.closest('[data-action="menu-toggle"]')) closeMenu();
  dispatch('action', ev);
});
document.addEventListener('input', (ev) => dispatch('input', ev));
document.addEventListener('change', (ev) => dispatch('change', ev));
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape') return;
  if (app.modalState) app.closeModal();
  else if (document.querySelector('.user-pop')) {
    closeUserPop();
    document.querySelector('[data-action="user-menu"]')?.focus();
  } else if (app.drawerStack.length) app.closeDrawer();
  else if (document.querySelector('.proj-pop')) {
    closeProjPop();
    document.querySelector('[data-action="proj-menu"]')?.focus();
  } else if (document.querySelector('.shell.nav-open')) {
    closeMenu();
    document.querySelector('[data-action="menu-toggle"]')?.focus();
  }
});

// Phone menu: keep the Menu button's aria-expanded in step with the sidebar.
function syncMenu(open) {
  document.querySelector('[data-action="menu-toggle"]')?.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) setTimeout(() => document.querySelector('#sidebar .nav a')?.focus(), 30);
}
// Put focus back on the control that opened a pop-up or drawer. If a redraw replaced it,
// use the matching control in the new page (same action, id and text).
function refocus(el) {
  if (!el || el === document.body) return;
  if (el.isConnected) return el.focus();
  const { action, id } = el.dataset || {};
  if (!action) return;
  const sel = `[data-action="${CSS.escape(action)}"]${id ? `[data-id="${CSS.escape(id)}"]` : ''}`;
  const all = [...document.querySelectorAll(sel)];
  (all.find((x) => x.textContent.trim() === el.textContent.trim()) || all[0])?.focus();
}
function closeProjPop() {
  document.querySelector('.proj-pop')?.remove();
  document.querySelector('[data-action="proj-menu"]')?.setAttribute('aria-expanded', 'false');
}
function closeUserPop() {
  document.querySelector('.user-pop')?.remove();
  document.querySelector('[data-action="user-menu"]')?.setAttribute('aria-expanded', 'false');
}
function setTheme(next) {
  if (next) document.documentElement.dataset.theme = next;
  else delete document.documentElement.dataset.theme;
  store.set('pms.theme', next || null);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--nav-bg').trim() || '#101826');
}
/** Things this person can create from the quick search; each runs the same action as its page's button. */
function paletteCommands() {
  const el = { dataset: {} };
  const run = (name, view) => () => {
    if (view && app.route.view !== view) app.go(`#/${view}`);
    ACTIONS[name]?.(app, el);
  };
  return [
    !app.readOnly && { label: app.can('manage') ? 'Assign work' : 'New action item', icon: 'task', hint: 'with a date and time', keywords: 'action item task employee', run: run('ai-new') },
    app.can('schedule') && app.canView('schedule') && { label: 'New task', icon: 'schedule', hint: 'Schedule', keywords: 'add task activity', run: run('task-new', 'schedule') },
    app.can('workorders') && app.canView('workorders') && { label: 'New work order', icon: 'workorders', hint: 'Work orders', keywords: 'wo crew', run: run('wo-new', 'workorders') },
    app.can('purchasing') && app.canView('purchasing') && { label: 'New purchase order', icon: 'purchasing', hint: 'Purchasing', keywords: 'po order buy', run: run('po-new', 'purchasing') },
    app.can('sitelog') && app.canView('diary') && ACTIONS['log-new'] && { label: 'Write site diary', icon: 'diary', hint: 'Today', keywords: 'log attendance daily report', run: run('log-new', 'diary') },
    { label: 'Open calendar', icon: 'calendar', hint: 'Everyone’s work', keywords: 'schedule week month', run: () => app.go('#/calendar') },
    app.canView('schedule') && { label: 'Look-ahead', icon: 'clock', hint: 'Next 3 weeks and what each task needs', keywords: 'lookahead three week plan readiness site meeting', run: () => { app.ui.schedule.mode = 'lookahead'; app.go('#/schedule'); } },
    !app.scoped && app.canView('overview') && app.db.tasks.length && { label: 'Progress report', icon: 'report', hint: 'Weekly or monthly, to print or PDF', keywords: 'report weekly monthly client owner pdf print mpr', run: run('ov-report') },
  ].filter(Boolean);
}
/** Pages this person can open, for the quick search. */
function palettePages() {
  return NAV.flatMap((g) => g.ids.filter((id) => !VIEW_BY_ID[id].hidden?.(app) && app.canView(id)).map((id) => ({ id, label: tr(VIEW_BY_ID[id].label), icon: VIEW_BY_ID[id].icon, group: g.group ? tr(g.group) : '' })));
}
// Ctrl/Cmd + K (or "/" outside a text field) opens the quick search.
document.addEventListener('keydown', (ev) => {
  if (!app.db) return;
  const typing = ev.target.closest?.('input, textarea, select, [contenteditable]');
  if ((ev.key === 'k' || ev.key === 'K') && (ev.metaKey || ev.ctrlKey) && !ev.altKey) {
    ev.preventDefault();
    if (paletteOpen()) closePalette();
    else if (!app.modalState) openPalette(app, palettePages(), '', paletteCommands());
  } else if (ev.key === '?' && !typing && !app.modalState && !paletteOpen()) {
    ev.preventDefault();
    ACTIONS.shortcuts();
  } else if (ev.key === '/' && !typing && !app.modalState && !paletteOpen()) {
    ev.preventDefault();
    openPalette(app, palettePages(), '', paletteCommands());
  }
});
function closeMenu() {
  const shell = document.querySelector('.shell');
  if (!shell?.classList.contains('nav-open')) return;
  shell.classList.remove('nav-open');
  syncMenu(false);
}
// Keep Tab inside an open pop-up form, or else inside an open drawer.
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Tab') return;
  const box = (app.modalState && $('#modal-root form')) || $('#drawer-root .drawer');
  if (!box) return;
  const items = [...box.querySelectorAll('a[href], button:not([disabled]), input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter((e) => e.checkVisibility?.({ visibilityProperty: true }) ?? e.offsetParent);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (!box.contains(document.activeElement)) {
    ev.preventDefault();
    (ev.shiftKey ? last : first).focus();
  } else if (ev.shiftKey && (document.activeElement === first || document.activeElement === box)) {
    ev.preventDefault();
    last.focus();
  } else if (!ev.shiftKey && document.activeElement === last) {
    ev.preventDefault();
    first.focus();
  }
});
document.addEventListener('keydown', (ev) => {
  if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('[data-action][tabindex]')) {
    ev.preventDefault();
    ev.target.click();
  }
  // An input with data-enter="<action>" runs that action on Enter instead of submitting its form
  // (e.g. the place search inside Project settings).
  if (ev.key === 'Enter' && ev.target.dataset?.enter) {
    ev.preventDefault();
    (ev.target.closest('form') || document).querySelector(`[data-action="${CSS.escape(ev.target.dataset.enter)}"]`)?.click();
  }
});

// Accessibility pass on everything rendered: clickable rows/tiles/chips become keyboard-reachable
// (the Enter/Space handler above then opens them), and each form field's <label> is linked to its control.
let a11yUid = 0;
function a11yPass(root) {
  if (!root?.querySelectorAll) return;
  for (const el of root.querySelectorAll('[data-action]:not(button):not(a):not(input):not(select):not(textarea):not(label):not(option):not([tabindex])')) {
    el.tabIndex = 0;
    if (!el.hasAttribute('role')) el.setAttribute('role', el.dataset.action === 'go' ? 'link' : 'button');
  }
  // Give every person's initials badge their own steady colour (some are built by hand in the views).
  for (const av of root.querySelectorAll('.avatar:not([style*="--av-h"])')) av.style.setProperty('--av-h', avatarHue(av.title || av.textContent.trim()));
  // Segmented tabs/filters show the chosen one only by colour; tell screen readers too.
  for (const b of root.querySelectorAll('.seg > button')) b.setAttribute('aria-pressed', b.classList.contains('on') ? 'true' : 'false');
  for (const lab of root.querySelectorAll('.field > label:not([for])')) {
    const ctl = lab.parentElement.querySelector(':scope > input:not([type=hidden]), :scope > select, :scope > textarea');
    if (!ctl) continue;
    if (!ctl.id) ctl.id = `f-${++a11yUid}`;
    lab.htmlFor = ctl.id;
  }
  for (const svg of root.querySelectorAll('svg.chart')) chartFit.observe(svg);
  for (const p of root.querySelectorAll('.chips .pill:not(.short)')) if (p.textContent.trim().length <= 16) p.classList.add('short');
}
// Charts are drawn in a fixed coordinate space and scaled to their card, which made axis text tiny in
// narrow cards and oversized in wide ones. Tell each chart its scale so its text stays ~11px on screen.
const chartFit = new ResizeObserver((entries) => {
  for (const e of entries) {
    const vb = e.target.viewBox?.baseVal;
    if (!vb?.width || !e.contentRect.width) continue;
    e.target.style.setProperty('--k', (e.contentRect.width / vb.width).toFixed(3));
  }
});
new MutationObserver((muts) => {
  const roots = new Set();
  for (const m of muts) if ([...m.addedNodes].some((n) => n.nodeType === 1)) roots.add(m.target);
  for (const r of roots) if (![...roots].some((o) => o !== r && o.contains(r))) a11yPass(r);
}).observe(document.body, { childList: true, subtree: true });
a11yPass(document.body);

// Tooltip for anything with data-tip.
const tip = () => $('#tip');
document.addEventListener('mouseover', (ev) => {
  const el = ev.target.closest('[data-tip]');
  if (!el || !el.dataset.tip) return;
  tip().textContent = el.dataset.tip;
  tip().classList.remove('hidden');
});
document.addEventListener('mousemove', (ev) => {
  const t = tip();
  if (t.classList.contains('hidden')) return;
  if (!ev.target.closest('[data-tip]')) {
    t.classList.add('hidden');
    return;
  }
  const w = t.offsetWidth;
  const h = t.offsetHeight;
  let x = ev.clientX + 14;
  let y = ev.clientY + 16;
  if (x + w > innerWidth - 8) x = ev.clientX - w - 14;
  if (y + h > innerHeight - 8) y = ev.clientY - h - 12;
  t.style.left = `${x}px`;
  t.style.top = `${y}px`;
});
document.addEventListener('scroll', () => tip()?.classList.add('hidden'), true);

const isPhone = () => window.matchMedia?.('(max-width: 760px)').matches;

function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const view = VIEW_BY_ID[parts[0]] ? parts[0] : 'overview';
  return { view, id: parts[1] ? decodeURIComponent(parts[1]) : null };
}
window.addEventListener('hashchange', () => {
  app.route = parseRoute();
  app.drawerStack = [];
  app.renderDrawer();
  app.render();
  $('#view')?.scrollTo?.(0, 0);
  window.scrollTo(0, 0);
});

// ---------------------------------------------------------------------------------------
// Sign-in and first-run setup

async function postAuth(path, body) {
  const res = await fetch(`/api/auth/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'pms' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}

async function showAuth({ message } = {}) {
  app.db = null;
  let status;
  try {
    status = await (await fetch('/api/auth/status')).json();
  } catch {
    $('#app').innerHTML = `<div class="empty"><b>Couldn't reach the server.</b>Make sure <code>npm start</code> is running, then reload.</div>`;
    return;
  }
  if (status.user) return enterApp(status.user);
  document.title = `Sign in · ${status.project}`;
  const setup = status.setupNeeded;
  const admins = status.admins || [];
  $('#app').innerHTML = String(html`<div class="auth-wrap">
    <aside class="auth-side" aria-hidden="true">
      <div class="brand"><div class="brand-mark">${icon('building')}</div><div><b>Site PMS</b><span>${tr('Construction planner')}</span></div></div>
      <div class="auth-pitch">
        <h2>${status.project}</h2>
        <p>${tr('Plan, build and hand over — every task, crew, material and drawing in one place.')}</p>
        <ul>
          <li>${icon('schedule')}<span>${tr('Schedule with prerequisites, floors and QC')}</span></li>
          <li>${icon('inventory')}<span>${tr('Materials, indents, purchase orders and GST')}</span></li>
          <li>${icon('camera')}<span>${tr('Site diary, photos and progress from your phone')}</span></li>
        </ul>
      </div>
      <div class="auth-foot">${tr('Data saved on this machine')}</div>
    </aside>
    <div class="auth-main"><form class="auth-card" novalidate>
    <div class="brand auth-brand-sm"><div class="brand-mark">${icon('building')}</div><div><b>Site PMS</b><span>${status.project}</span></div></div>
    <h1>${setup ? 'Set up the administrator account' : tr('Welcome back')}</h1>
    <p class="ink2" style="margin:6px 0 20px">${setup ? 'No one can sign in yet. Choose a password for the administrator — they can then set passwords for the rest of the team under Admin → Team.' : tr('Use the email and password your administrator gave you.')}</p>
    <div class="auth-msg">${message && !setup ? html`<div class="notice info" style="margin-bottom:12px">${icon('info')}<div>${message}</div></div>` : ''}</div>
    <div class="form" style="grid-template-columns:1fr">
      ${setup && admins.length > 1 ? html`<div class="field"><label>Administrator</label><select name="userId">${admins.map((a) => html`<option value="${a.id}">${a.name}</option>`)}</select></div>` : setup ? html`<input type="hidden" name="userId" value="${admins[0]?.id || ''}">` : ''}
      <div class="field"><label>${tr('Email')}</label><input type="email" name="email" required autocomplete="username" value="${setup ? admins[0]?.email || '' : ''}"></div>
      <div class="field"><label>${tr('Password')}</label><input type="password" name="password" required autocomplete="${setup ? 'new-password' : 'current-password'}">${setup ? html`<span class="hint">At least 8 characters.</span>` : ''}</div>
      ${setup ? html`<div class="field"><label>Repeat password</label><input type="password" name="again" required autocomplete="new-password"></div>` : ''}
      <button class="btn primary lg" type="submit">${setup ? 'Create password & sign in' : tr('Sign in')}${icon('arrowRight')}</button>
    </div>
    ${!setup ? html`<p class="small muted" style="margin:16px 0 0">${tr('Forgotten your password? An administrator can set a new one for you.')}</p>` : ''}
  </form></div></div>`);
  const form = $('.auth-card');
  if (setup && admins.length > 1) form.querySelector('[name=userId]').addEventListener('change', (e) => {
    form.querySelector('[name=email]').value = admins.find((a) => a.id === e.target.value)?.email || '';
  });
  form.querySelector(setup ? '[name=password]' : '[name=email]').focus();
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const data = formData(form);
    const msg = form.querySelector('.auth-msg');
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      if (setup && data.password !== data.again) throw new Error("The passwords don't match.");
      const r = setup ? await postAuth('setup', { userId: data.userId, email: data.email, password: data.password }) : await postAuth('login', { email: data.email, password: data.password });
      await enterApp(r.user);
    } catch (e) {
      msg.innerHTML = String(html`<div class="notice crit" style="margin-bottom:12px">${icon('alertCircle')}<div>${e.message}</div></div>`);
      btn.disabled = false;
      form.querySelector('[name=password]').select();
    }
  });
}

async function enterApp(user) {
  app.sessionUserId = user.id;
  $('#app').innerHTML = `<a class="skip-link" href="#view" data-action="skip-to-content">Skip to content</a><div class="shell"><aside class="sidebar" id="sidebar"></aside><div class="main"><header class="topbar" id="topbar"></header><main class="content"><div id="banner"></div><div id="view" tabindex="-1"></div></main></div></div><nav class="tabbar" id="tabbar" aria-label="Site"></nav>`;
  // Phones open the site view (Divisions); computers the full dashboard. A link to a page still opens that page.
  if (!location.hash.replace(/^#\/?/, '') && isPhone()) history.replaceState(null, '', '#/site'); // render() moves people without Divisions to their home page
  app.route = parseRoute();
  app.projectId = store.get('pms.project') || null;
  try {
    let res = await fetch(app.withProject('/api/db'));
    if ((res.status === 403 || res.status === 404) && app.projectId) {
      // The remembered project is gone or no longer open to this person: use their default.
      store.set('pms.project', null);
      app.projectId = null;
      res = await fetch('/api/db');
    }
    if (res.status === 401) return showAuth({ message: 'Please sign in again.' });
    const data = await res.json();
    // The service worker marks a saved copy it served because the network wasn't reachable.
    const cached = res.headers.get('X-From-Cache');
    app.offline = !!cached;
    app.savedAt = cached ? new Date(cached).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;
    app.seenNotes = null;
    app.setDb(data.db, cached ? null : data.rev);
    app.loadWeather();
    await app.refreshQueue();
    if (!app.offline && app.pending) app.sync();
  } catch (e) {
    $('#view').innerHTML = `<div class="empty"><b>Couldn't reach the server.</b>Make sure <code>npm start</code> is running, then reload.</div>`;
  }
}

function boot() {
  // Installable app + offline: the service worker keeps the last data and app files on the phone.
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
    navigator.serviceWorker
      .register('/sw.js')
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => {
        const urls = performance.getEntriesByType('resource').map((r) => r.name).filter((u) => /\/(js|css|icons)\//.test(u));
        reg.active?.postMessage({ type: 'precache', urls: [...new Set([location.origin + '/', ...urls])] });
      })
      .catch(() => {});
  }
  window.addEventListener('online', () => {
    app.offline = false;
    if (app.db) {
      app.render();
      app.sync();
      if (!app.liveUp()) app.connectLive();
    }
  });
  window.addEventListener('offline', () => {
    app.offline = true;
    if (app.db) app.render();
  });
  // Retry now and then: 'online' events aren't reliable on every phone.
  setInterval(() => {
    if (app.db && app.pending && navigator.onLine) app.sync({ quiet: true });
  }, 60000);
  // Keep every open screen current: check for other people's changes every 15 s, and on return to the tab.
  setInterval(() => app.poll(), 15000);
  // Due-time reminders for my own work while the app is open.
  setInterval(() => app.checkReminders(), 30000);
  setTimeout(() => app.checkReminders(), 3000);
  // Live updates while the screen is in front; a hidden tab lets its connection go (browsers allow only a few).
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return app.disconnectLive();
    app.connectLive();
    app.poll(true);
  });
  window.addEventListener('focus', () => app.poll(true));
  showAuth();
}

window.pmsApp = app; // handy for debugging in the console
boot();
