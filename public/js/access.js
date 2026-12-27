// Who sees what. Each role has a scope (which records) and a list of modules (which screens).
//
//   scope 'all'        every record in the project (managers, planners, engineers, viewers)
//   scope 'materials'  material work only: tasks that need materials, their work orders, and all
//                      stock, indents, purchase orders and vendors (storekeeper, procurement)
//   scope 'assigned'   only their own work: tasks they own, work orders they supervise or raised, the
//                      materials those need and the drawings linked to them (site supervisors)
//
// `views` lists the modules a role sees in the menu (null = all). The server sends each person only
// the records their scope and modules need (publicDb → scopedData), and refuses changes to records
// outside their scope (inScope). The browser uses the same lists to build the menu.
//
// Administrators, and anyone with the "manage" permission, always see everything.

export const VIEWS = [
  ['overview', 'Overview'],
  ['site', 'Divisions & Capture (phone)'],
  ['schedule', 'Schedule & tasks'],
  ['forecast', 'Pace & forecast'],
  ['cost', 'Cost & budget'],
  ['workorders', 'Work orders'],
  ['workforce', 'Workforce'],
  ['diary', 'Site diary'],
  ['quality', 'Quality checks'],
  ['weather', 'Weather'],
  ['subcontracts', 'Subcontracts & RA bills'],
  ['inventory', 'Inventory'],
  ['indents', 'Indents'],
  ['purchasing', 'Purchase orders'],
  ['vendors', 'Vendors'],
  ['drawings', 'Architectural plans'],
  ['reports', 'Reports & photos (links)'],
  ['registers', 'Sheet registers'],
];
export const VIEW_IDS = VIEWS.map(([id]) => id);
export const SCOPES = [
  ['all', 'Everything in the project'],
  ['materials', 'Material work only (tasks needing materials, stock, orders)'],
  ['assigned', 'Only their own tasks and work orders'],
];

const ALL = null;
export const ROLE_ACCESS_DEFAULTS = {
  admin: { scope: 'all', views: ALL },
  project_manager: { scope: 'all', views: ALL },
  planner: { scope: 'all', views: ALL },
  civil_engineer: { scope: 'all', views: ALL },
  viewer: { scope: 'all', views: ALL },
  architect: { scope: 'all', views: ['drawings', 'schedule'] },
  labour_manager: { scope: 'all', views: ['site', 'workforce', 'diary', 'weather', 'workorders'] },
  site_supervisor: { scope: 'assigned', views: ['site', 'schedule', 'workorders', 'diary', 'quality', 'weather', 'inventory', 'indents', 'drawings'] },
  storekeeper: { scope: 'materials', views: ['workorders', 'inventory', 'indents', 'purchasing'] },
  procurement: { scope: 'materials', views: ['workorders', 'inventory', 'indents', 'purchasing', 'vendors'] },
};

/** A role's access, filling in defaults for roles saved before access existed. */
export function accessOf(role, { full = false } = {}) {
  if (!role || full || role.id === 'admin') return { scope: 'all', views: null, full: true };
  const def = ROLE_ACCESS_DEFAULTS[role.id] || { scope: 'all', views: ALL };
  const scope = SCOPES.some(([s]) => s === role.scope) ? role.scope : def.scope;
  const list = role.views === undefined ? def.views : role.views;
  return { scope, views: Array.isArray(list) ? new Set(list.filter((v) => VIEW_IDS.includes(v))) : null, full: false };
}

export const seesView = (acc, id) => acc.full || !acc.views || acc.views.has(id);

/** Ids of the tasks and work orders a person can see. `all` is true when nothing is filtered. */
export function visibleSets(data, user, acc) {
  if (acc.scope === 'all') return { all: true };
  const tasks = new Set();
  const wos = new Set();
  if (acc.scope === 'materials') {
    for (const t of data.tasks) if ((t.materials || []).length) tasks.add(t.id);
    for (const ind of data.indents || []) if (ind.taskId) tasks.add(ind.taskId);
    for (const po of data.purchaseOrders || []) if (po.taskId) tasks.add(po.taskId);
    for (const w of data.workOrders) if (tasks.has(w.taskId)) wos.add(w.id);
  } else {
    for (const t of data.tasks) if (t.ownerId === user.id) tasks.add(t.id);
    for (const w of data.workOrders) {
      if (w.supervisorId === user.id || w.createdBy === user.id || tasks.has(w.taskId)) {
        wos.add(w.id);
        tasks.add(w.taskId);
      }
    }
    for (const a of data.actions || []) if (a.assigneeId === user.id && a.status === 'open' && a.ref?.type === 'tasks') tasks.add(a.ref.id);
  }
  return { all: false, tasks, wos };
}

/** Can this person change this record? (Only checked for scoped roles; permissions are checked separately.) */
export function inScope(data, user, acc, col, doc) {
  const vis = visibleSets(data, user, acc);
  if (vis.all || !doc) return true;
  if (col === 'tasks') return vis.tasks.has(doc.id);
  if (col === 'workOrders') return vis.wos.has(doc.id) || (!doc.id && vis.tasks.has(doc.taskId));
  return true;
}

// Fields a "context" task keeps: enough to work out the dates of the tasks someone can see (their
// prerequisites, and tasks named in records they can see), without the rest of the record.
const CTX_FIELDS = ['id', 'no', 'name', 'phaseId', 'locationId', 'duration', 'lag', 'prerequisites', 'status', 'progress', 'actualStart', 'actualEnd', 'addedOn', 'qcRequired', 'activity', 'templateId', 'gates', 'weather', 'ownerId'];

/**
 * The project's records cut down to what this person's scope and modules need.
 * `data` is the full project (no users/roles); returns a new object (records are shared, not copied).
 */
export function scopedData(data, user, acc, { manage = false } = {}) {
  if (acc.full) return data;
  const sees = (...ids) => ids.some((id) => seesView(acc, id));
  const vis = visibleSets(data, user, acc);
  const out = { ...data };

  const tasks = vis.all ? data.tasks : data.tasks.filter((t) => vis.tasks.has(t.id));
  const taskIds = new Set(tasks.map((t) => t.id));
  out.workOrders = vis.all ? data.workOrders : data.workOrders.filter((w) => vis.wos.has(w.id));

  // Materials and orders.
  const materialScreens = sees('inventory', 'indents', 'purchasing', 'vendors');
  if (acc.scope === 'assigned') {
    out.indents = (data.indents || []).filter((i) => i.requestedBy === user.id || taskIds.has(i.taskId));
    out.purchaseOrders = [];
    out.vendors = [];
  } else {
    out.indents = materialScreens ? data.indents || [] : [];
    out.purchaseOrders = materialScreens || sees('overview', 'cost') ? data.purchaseOrders : [];
    out.vendors = materialScreens || sees('overview', 'cost') ? data.vendors : [];
  }
  out.registers = sees('registers') ? data.registers || [] : [];
  out.dailyLogs = sees('diary', 'workforce', 'cost') ? data.dailyLogs : [];
  out.labourContractors = sees('diary', 'workforce', 'cost') ? data.labourContractors || [] : [];
  out.labourPayments = sees('workforce', 'cost') ? data.labourPayments || [] : [];
  out.subcontracts = sees('subcontracts', 'cost') ? data.subcontracts || [] : [];
  out.measurements = sees('subcontracts') ? data.measurements || [] : [];
  out.raBills = sees('subcontracts', 'cost') ? data.raBills || [] : [];

  if (acc.scope === 'all' && materialScreens) out.items = data.items;
  else if (acc.scope === 'materials') out.items = data.items;
  else {
    const ids = new Set();
    for (const t of tasks) for (const m of t.materials || []) ids.add(m.itemId);
    for (const i of out.indents) for (const l of i.lines) ids.add(l.itemId);
    for (const l of out.dailyLogs) for (const m of l.materials || []) ids.add(m.itemId);
    for (const po of out.purchaseOrders) for (const l of po.lines) ids.add(l.itemId);
    out.items = data.items.filter((it) => ids.has(it.id));
  }
  const itemIds = new Set(out.items.map((it) => it.id));
  out.movements = (data.movements || []).filter((m) => itemIds.has(m.itemId) && (vis.all || acc.scope === 'materials' || m.ref?.type !== 'tasks' || taskIds.has(m.ref.id)));

  // Drawings: everything for whoever has the plans module and sees every task; else those linked to their tasks.
  if (!sees('drawings', 'schedule')) out.drawings = [];
  else if (vis.all) out.drawings = data.drawings;
  else out.drawings = data.drawings.filter((d) => (d.taskIds || []).some((id) => taskIds.has(id)));
  const dwIds = new Set(out.drawings.map((d) => d.id));
  out.drawingComments = (data.drawingComments || []).filter((c) => dwIds.has(c.drawingId));

  out.inspections = vis.all ? data.inspections || [] : (data.inspections || []).filter((r) => taskIds.has(r.taskId));
  const sent = {
    tasks: taskIds,
    dailyLogs: new Set(out.dailyLogs.map((l) => l.id)),
    purchaseOrders: new Set(out.purchaseOrders.map((p) => p.id)),
    inspections: new Set(out.inspections.map((r) => r.id)),
  };
  out.photos = (data.photos || []).filter((p) => sent[p.refType]?.has(p.refId));

  out.actions = manage ? data.actions || [] : (data.actions || []).filter((a) => a.assigneeId === user.id || a.createdBy === user.id);
  out.activity = manage ? data.activity || [] : (data.activity || []).filter((a) => a.userId === user.id);
  out.templates = sees('schedule') ? data.templates || [] : [];

  // Tasks other records point at, and every prerequisite above them, go along as "context": just the
  // fields the schedule needs, so dates are right without showing the rest.
  if (vis.all) out.tasks = tasks;
  else {
    out.tasks = tasks;
    const want = new Set();
    for (const t of tasks) for (const p of t.prerequisites) want.add(p);
    for (const w of out.workOrders) want.add(w.taskId);
    for (const i of out.indents) if (i.taskId) want.add(i.taskId);
    for (const po of out.purchaseOrders) if (po.taskId) want.add(po.taskId);
    for (const l of out.dailyLogs) for (const x of [...(l.attendance || []), ...(l.headcount || []), ...(l.materials || [])]) if (x.taskId) want.add(x.taskId);
    for (const d of out.drawings) for (const id of d.taskIds || []) want.add(id);
    for (const m of out.movements) if (m.ref?.type === 'tasks') want.add(m.ref.id);
    const byId = new Map(data.tasks.map((t) => [t.id, t]));
    const ctx = new Map();
    const stack = [...want].filter((id) => !taskIds.has(id));
    while (stack.length) {
      const id = stack.pop();
      if (ctx.has(id) || taskIds.has(id)) continue;
      const t = byId.get(id);
      if (!t) continue;
      ctx.set(id, Object.fromEntries(CTX_FIELDS.map((k) => [k, t[k]]).concat([['materials', []], ['budget', 0], ['ctx', true]])));
      for (const p of t.prerequisites) stack.push(p);
    }
    out.contextTasks = [...ctx.values()];
  }
  out.access = { scope: acc.scope, views: acc.views ? [...acc.views] : null };
  return out;
}
