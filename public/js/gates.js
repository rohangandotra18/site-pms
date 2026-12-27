// Start gates, shared by the server and the browser (pure functions, no DOM).
//
// Besides its prerequisites, a task can wait on three things before work starts (task.gates):
//   drawing    an approved-for-construction drawing linked to it (every linked drawing approved)
//   materials  the materials it lists are on site (in stock, or already issued to it)
//   workOrder  a work order raised for it (the crew / contractor is fixed)
// Each gate that isn't met has an "act by" date — when the drawing, the order or the work order has
// to be sorted for the task to start on time — worked back from its forecast start:
//   drawing    start − drawingDays
//   materials  start − (the vendor's lead time + orderBuffer days for indent, approval and ordering)
//   workOrder  start − woDays
// Project setting startGates.mode: 'block' (only a manager can start a task anyway, with a reason),
// 'warn' (shown, but anyone can start) or 'off'.

import { indentProgress } from './indents.js';

export const GATE_DEFAULTS = { mode: 'block', drawingDays: 7, orderBuffer: 3, woDays: 2 };
export const GATE_LABEL = { drawing: 'Approved drawing', materials: 'Materials on site', workOrder: 'Work order' };
export const GATE_SHORT = { drawing: 'drawing', materials: 'materials', workOrder: 'work order' };

export function gateSettings(project) {
  const g = project?.startGates || {};
  const days = (v, d) => (v === '' || v == null || !Number.isFinite(Number(v)) ? d : Math.max(0, Math.min(180, Math.round(Number(v)))));
  return {
    mode: ['block', 'warn', 'off'].includes(g.mode) ? g.mode : GATE_DEFAULTS.mode,
    drawingDays: days(g.drawingDays, GATE_DEFAULTS.drawingDays),
    orderBuffer: days(g.orderBuffer, GATE_DEFAULTS.orderBuffer),
    woDays: days(g.woDays, GATE_DEFAULTS.woDays),
  };
}

/** A task's gate switches, with defaults for tasks made before gates existed. */
export const taskGateFlags = (t) => ({ drawing: !!t.gates?.drawing, materials: t.gates?.materials !== false, workOrder: !!t.gates?.workOrder });

const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const r3 = (n) => Math.round(n * 1000) / 1000;

/** What every task's gates need to know, worked out once from the database. */
export function gateContext(db, today = new Date().toISOString().slice(0, 10)) {
  const drawingsOf = new Map();
  for (const dw of db.drawings || []) for (const id of dw.taskIds || []) {
    if (!drawingsOf.has(id)) drawingsOf.set(id, []);
    drawingsOf.get(id).push(dw);
  }
  const used = {};
  for (const l of db.dailyLogs || []) for (const m of l.materials || []) if (m.taskId) {
    used[m.taskId] ||= {};
    used[m.taskId][m.itemId] = (used[m.taskId][m.itemId] || 0) + m.qty;
  }
  // Coming: placed orders not yet received; asked for: open indents' quantities not yet placed.
  const onOrder = {};
  for (const p of db.purchaseOrders || []) if (['ordered', 'partially_received'].includes(p.status)) for (const l of p.lines) onOrder[l.itemId] = (onOrder[l.itemId] || 0) + Math.max(0, l.qty - (l.receivedQty || 0));
  const asked = {};
  for (const ind of db.indents || []) {
    const prog = indentProgress(ind, db.purchaseOrders, today);
    if (prog.open) for (const l of prog.lines) asked[l.itemId] = (asked[l.itemId] || 0) + Math.max(0, l.qty - l.placed);
  }
  const lead = {};
  for (const v of db.vendors || []) for (const c of v.catalog || []) if (lead[c.itemId] == null || c.leadTimeDays < lead[c.itemId]) lead[c.itemId] = c.leadTimeDays;
  const wos = new Map();
  for (const w of db.workOrders || []) if (w.status !== 'cancelled') {
    if (!wos.has(w.taskId)) wos.set(w.taskId, []);
    wos.get(w.taskId).push(w);
  }
  return { items: new Map((db.items || []).map((i) => [i.id, i])), drawingsOf, used, onOrder, asked, lead, wos, settings: gateSettings(db.project), today };
}

/**
 * The gates of one task. start: its forecast start (ISO), for the act-by dates; optional.
 * Returns { gates: [{ key, on, ok, state, text, actBy, late, detail }], blocking: [keys], open: [keys] }.
 *   on       the task requires it (else it is only shown as a warning when something's wrong)
 *   ok       met
 *   state    'ok' | 'in_hand' (ordered / under review — coming) | 'todo' (nobody has acted yet)
 *   late     its act-by date has passed and it isn't met or in hand
 */
export function taskGates(task, ctx, start = null) {
  const flags = taskGateFlags(task);
  const out = [];
  const s = ctx.settings;
  const actBy = (days) => (start ? addDays(start, -days) : null);
  const isLate = (by) => !!by && by < ctx.today;

  // Drawing
  const dws = ctx.drawingsOf.get(task.id) || [];
  {
    const statusOf = (dw) => dw.revisions?.at(-1)?.status || 'none';
    const notApproved = dws.filter((dw) => statusOf(dw) !== 'approved');
    const ok = dws.length > 0 && !notApproved.length;
    if (flags.drawing || (dws.length && notApproved.length)) {
      const by = ok ? null : actBy(s.drawingDays);
      const state = ok ? 'ok' : notApproved.some((dw) => statusOf(dw) === 'for_review') ? 'in_hand' : 'todo';
      out.push({
        key: 'drawing',
        on: flags.drawing,
        ok,
        state,
        actBy: by,
        // Under review still counts as late once the date has passed: the approval itself is due.
        late: !ok && isLate(by),
        text: ok ? `${dws.map((d) => d.no).join(', ')} approved` : !dws.length ? 'No drawing linked yet' : notApproved.map((dw) => `${dw.no} ${{ for_review: 'awaiting review', changes_requested: 'changes requested', none: 'no file yet' }[statusOf(dw)] || statusOf(dw)}`).join(', '),
        detail: dws.map((dw) => ({ id: dw.id, no: dw.no, title: dw.title, status: statusOf(dw) })),
      });
    }
  }

  // Materials
  if (task.materials?.length && !task.materialsIssued) {
    const lines = task.materials.map((m) => {
      const it = ctx.items.get(m.itemId);
      const need = r3(Math.max(0, m.qty - (ctx.used[task.id]?.[m.itemId] || 0)));
      const onHand = it?.onHand || 0;
      const coming = (ctx.onOrder[m.itemId] || 0) + (ctx.asked[m.itemId] || 0);
      const lead = ctx.lead[m.itemId] ?? 7;
      const st = need <= onHand + 1e-9 ? 'ok' : need <= onHand + coming + 1e-9 ? 'in_hand' : 'todo';
      return { itemId: m.itemId, name: it?.name || 'Item', unit: it?.unit || '', need, onHand, coming, short: r3(Math.max(0, need - onHand)), lead, actBy: st === 'ok' ? null : actBy(lead + s.orderBuffer), state: st };
    });
    const ok = lines.every((l) => l.state === 'ok');
    const todo = lines.filter((l) => l.state === 'todo');
    const by = todo.length ? todo.map((l) => l.actBy).filter(Boolean).sort()[0] || null : null;
    out.push({
      key: 'materials',
      on: flags.materials,
      ok,
      state: ok ? 'ok' : todo.length ? 'todo' : 'in_hand',
      actBy: by,
      late: !ok && isLate(by),
      text: ok ? 'All in stock' : `${lines.filter((l) => l.state !== 'ok').map((l) => `${l.name} short ${l.short} ${l.unit}${l.state === 'in_hand' ? ' (on order)' : ''}`).join(', ')}`,
      detail: lines,
    });
  }

  // Work order
  if (flags.workOrder) {
    const list = ctx.wos.get(task.id) || [];
    const ok = list.length > 0;
    const by = ok ? null : actBy(s.woDays);
    out.push({ key: 'workOrder', on: true, ok, state: ok ? 'ok' : 'todo', actBy: by, late: !ok && isLate(by), text: ok ? list.map((w) => w.no).join(', ') : 'No work order yet', detail: list.map((w) => ({ id: w.id, no: w.no, status: w.status })) });
  }

  const blocking = s.mode === 'block' ? out.filter((g) => g.on && !g.ok).map((g) => g.key) : [];
  const open = s.mode === 'off' ? [] : out.filter((g) => g.on && !g.ok).map((g) => g.key);
  return { gates: s.mode === 'off' ? [] : out, blocking, open };
}
