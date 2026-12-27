// Data check: every link between records points at something that exists, stock agrees with its
// movement history, and statuses agree with the numbers behind them. Read-only — it reports, it
// never changes anything. Used at startup and by Admin → Data → Check data.

import { topoOrder } from '../public/js/schedule.js';

const r3 = (n) => Math.round(n * 1000) / 1000;

/** @returns {{ area: string, text: string }[]} */
export function integrityIssues(db, { fileExists = null } = {}) {
  const out = [];
  const add = (area, text) => out.push({ area, text });
  const byId = (col) => new Map((db[col] || []).map((x) => [x.id, x]));
  const M = Object.fromEntries(
    ['tasks', 'items', 'vendors', 'workers', 'users', 'roles', 'phases', 'purchaseOrders', 'workOrders', 'dailyLogs', 'drawings', 'labourContractors', 'labourPayments', 'subcontracts', 'measurements', 'raBills', 'actions'].map((c) => [c, byId(c)]),
  );
  const has = (col, id) => M[col].has(id);
  const user = (id) => !id || has('users', id);

  // Every record has a unique id.
  for (const [col, docs] of Object.entries(db)) {
    if (!Array.isArray(docs)) continue;
    const seen = new Set();
    for (const d of docs) {
      if (!d || d.id == null) add(col, `A record in ${col} has no id.`);
      else if (seen.has(d.id)) add(col, `Two records in ${col} share the id ${d.id}.`);
      else seen.add(d.id);
    }
  }

  for (const t of db.tasks || []) {
    if (!has('phases', t.phaseId)) add('Schedule', `${t.no} belongs to a phase that no longer exists.`);
    for (const p of t.prerequisites || []) if (!has('tasks', p)) add('Schedule', `${t.no} waits on a task that no longer exists.`);
    for (const m of t.materials || []) if (!has('items', m.itemId)) add('Schedule', `${t.no} lists a material that no longer exists.`);
    if (t.locationId && !(db.locations || []).some((l) => l.id === t.locationId)) add('Schedule', `${t.no} is at a location that no longer exists.`);
    if (t.templateId && !(db.templates || []).some((x) => x.id === t.templateId)) add('Schedule', `${t.no} was made from a template that no longer exists.`);
    if (t.ownerId && !has('users', t.ownerId)) add('Schedule', `${t.no} is owned by someone who is no longer on the team.`);
    if (t.status === 'in_progress' || t.status === 'done') {
      for (const p of t.prerequisites || []) {
        const pt = M.tasks.get(p);
        if (pt && pt.status !== 'done') add('Schedule', `${t.no} is ${t.status.replace('_', ' ')} but its prerequisite ${pt.no} isn't finished.`);
      }
    }
  }
  if (topoOrder(db.tasks || []).hasCycle) add('Schedule', 'The task network has a dependency loop.');

  for (const ind of db.indents || []) {
    for (const l of ind.lines || []) if (!has('items', l.itemId)) add('Indents', `${ind.no} has an item that no longer exists.`);
    if (ind.taskId && !has('tasks', ind.taskId)) add('Indents', `${ind.no} is for a task that no longer exists.`);
    if (!user(ind.requestedBy)) add('Indents', `${ind.no} was raised by someone who is no longer on the team.`);
  }
  for (const p of db.purchaseOrders || []) {
    if (!p.indentId) continue;
    const ind = (db.indents || []).find((x) => x.id === p.indentId);
    if (!ind) add('Purchasing', `${p.no} is against an indent that no longer exists.`);
    else if (p.lines.some((l) => !ind.lines.some((x) => x.itemId === l.itemId))) add('Purchasing', `${p.no} has an item that isn't on its indent ${ind.no}.`);
  }

  for (const tpl of db.templates || []) {
    for (const [i, st] of (tpl.steps || []).entries()) {
      if (!has('phases', st.phaseId)) add('Templates', `${tpl.no} activity ${i + 1} belongs to a phase that no longer exists.`);
      if ((st.after || []).some((n) => n >= i + 1)) add('Templates', `${tpl.no} activity ${i + 1} waits on an activity listed after it.`);
    }
  }

  for (const r of db.inspections || []) {
    const t = M.tasks.get(r.taskId);
    if (!t) add('Quality checks', `${r.no} is for a task that no longer exists.`);
    else if (t.status !== 'done') add('Quality checks', `${r.no} is a QC record on ${t.no}, which isn't complete.`);
    if (!user(r.by)) add('Quality checks', `${r.no} was recorded by someone who is no longer on the team.`);
  }

  for (const w of db.workOrders || []) {
    if (!has('tasks', w.taskId)) add('Work orders', `${w.no} is for a task that no longer exists.`);
    for (const a of w.assigneeIds || []) if (!has('workers', a)) add('Work orders', `${w.no} has a crew member who is no longer in the workforce.`);
    if (!user(w.supervisorId)) add('Work orders', `${w.no} is supervised by someone who is no longer on the team.`);
  }

  for (const p of db.purchaseOrders || []) {
    if (!has('vendors', p.vendorId)) add('Purchasing', `${p.no} is with a vendor that no longer exists.`);
    if (p.taskId && !has('tasks', p.taskId)) add('Purchasing', `${p.no} is for a task that no longer exists.`);
    for (const l of p.lines || []) {
      if (!has('items', l.itemId)) add('Purchasing', `${p.no} has a line for an item that no longer exists.`);
      if (l.receivedQty > l.qty + 1e-9) add('Purchasing', `${p.no}: more received than ordered for ${M.items.get(l.itemId)?.name || l.itemId}.`);
    }
    const anyIn = (p.lines || []).some((l) => l.receivedQty > 0);
    const allIn = (p.lines || []).every((l) => l.receivedQty >= l.qty - 1e-9);
    if (p.status === 'received' && !allIn) add('Purchasing', `${p.no} is marked received but some lines are still due.`);
    if (['draft', 'pending_approval', 'approved', 'cancelled'].includes(p.status) && anyIn) add('Purchasing', `${p.no} is ${p.status.replace('_', ' ')} but has deliveries recorded.`);
  }
  for (const v of db.vendors || []) for (const c of v.catalog || []) if (!has('items', c.itemId)) add('Vendors', `${v.name}'s price list has an item that no longer exists.`);
  for (const u of db.users || []) if (!has('roles', u.roleId)) add('Team', `${u.name} has a role that no longer exists.`);

  const dates = new Set();
  for (const l of db.dailyLogs || []) {
    if (dates.has(l.date)) add('Site diary', `There are two diary entries for ${l.date}.`);
    dates.add(l.date);
    for (const a of l.attendance || []) {
      if (!has('workers', a.workerId)) add('Site diary', `${l.date}: hours logged for a worker who no longer exists.`);
      if (a.taskId && !has('tasks', a.taskId)) add('Site diary', `${l.date}: hours logged against a task that no longer exists.`);
    }
    for (const m of l.materials || []) {
      if (!has('items', m.itemId)) add('Site diary', `${l.date}: material used that no longer exists.`);
      if (m.taskId && !has('tasks', m.taskId)) add('Site diary', `${l.date}: material used on a task that no longer exists.`);
    }
    for (const h of l.headcount || []) if (!has('labourContractors', h.contractorId)) add('Site diary', `${l.date}: headcount for a labour contractor who no longer exists.`);
  }

  for (const d of db.drawings || []) {
    for (const t of d.taskIds || []) if (!has('tasks', t)) add('Drawings', `${d.no} is linked to a task that no longer exists.`);
    if (fileExists) for (const r of d.revisions || []) if (!fileExists(r.fileId)) add('Drawings', `${d.no} rev ${r.rev}: the uploaded file is missing from data/uploads.`);
  }
  for (const c of db.drawingComments || []) if (!has('drawings', c.drawingId)) add('Drawings', 'A drawing comment belongs to a drawing that no longer exists.');
  if (fileExists) for (const p of db.photos || []) if (!fileExists(p.file)) add('Photos', 'A photo file is missing from data/uploads.');

  for (const m of db.measurements || []) {
    if (!has('subcontracts', m.subcontractId)) add('Billing', 'A measurement belongs to a subcontract that no longer exists.');
    if (m.raBillId && !has('raBills', m.raBillId)) add('Billing', 'A measurement points at an RA bill that no longer exists.');
  }
  for (const b of db.raBills || []) if (!has('subcontracts', b.subcontractId)) add('Billing', `${b.no} belongs to a subcontract that no longer exists.`);
  for (const p of db.labourPayments || []) {
    if (!has('labourContractors', p.contractorId)) add('Labour', `${p.no} is for a labour contractor who no longer exists.`);
    if (p.settlementId && !has('labourPayments', p.settlementId)) add('Labour', `${p.no} points at a settlement that no longer exists.`);
  }

  for (const a of db.actions || []) {
    if (a.status === 'open' && !has('users', a.assigneeId)) add('Action items', `${a.no} is open but assigned to someone who is no longer on the team.`);
  }
  for (const n of db.notifications || []) if (!has('users', n.userId)) { add('Notifications', 'Some notifications belong to people who are no longer on the team.'); break; }

  // Stock: what's on hand must equal the sum of its movements (opening, receipts, issues, diary use, adjustments).
  const moved = new Map();
  for (const mv of db.movements || []) {
    if (!has('items', mv.itemId)) {
      add('Inventory', 'A stock movement belongs to an item that no longer exists.');
      continue;
    }
    moved.set(mv.itemId, r3((moved.get(mv.itemId) || 0) + mv.qty));
    if (mv.ref?.type === 'dailyLogs' && !has('dailyLogs', mv.ref.id)) add('Inventory', `A stock movement on ${mv.date} belongs to a diary entry that no longer exists.`);
  }
  for (const it of db.items || []) {
    if (it.onHand < -1e-9) add('Inventory', `${it.no} ${it.name} shows negative stock (${it.onHand} ${it.unit}).`);
    const sum = moved.get(it.id) || 0;
    if (Math.abs(sum - it.onHand) > 1e-6) add('Inventory', `${it.no} ${it.name}: ${it.onHand} ${it.unit} on hand, but its movements add up to ${sum}.`);
  }
  return out;
}

/** The checks that ran, for the "all clear" message. */
export const CHECKS = [
  'unique record ids',
  'tasks, prerequisites, owners and materials',
  'dependency loops',
  'quality check records',
  'locations and activity templates',
  'indents and the purchase orders made from them',
  'work orders, crews and supervisors',
  'purchase orders, receipts and statuses',
  'vendor price lists',
  'site diary references and duplicate dates',
  'drawings, comments and uploaded files',
  'measurements, RA bills and labour payments',
  'action items and notifications',
  'stock on hand against its movement history',
];
