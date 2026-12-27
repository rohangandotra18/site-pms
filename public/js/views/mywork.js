// My work: one place for each person's day, and the manager's controls.
//   My day        what's waiting on me: decisions, my action items, tasks I own, work orders I supervise
//   Inbox         notifications sent to me
//   Action items  instructions handed to people, with due dates, followed up until done
//   Team          (manage) who is carrying what, work with no owner, and quick reassignment
import { html, raw, icon, pill, taskPill, woPill, poPill, priorityPill, actionPill, avatar, money, fmtDate, relDay, plural, timeAgo, field, input, select, textarea, emptyState, withOrig, revPill, actionWhen, fmtTime, dateLabel } from '../ui.js';
import { drawerLayout } from '../app.js';
import { addDays } from '../schedule.js';
import { qcPill } from './quality.js';
import { gatePill } from './gates.js';
import { QC_STEP } from '../qc.js';
import { qty as fmtQty } from '../ui.js';

/** The server refuses a second reminder within an hour, so the button says so instead. */
const remindedRecently = (a) => !!a.remindedAt && Date.now() - Date.parse(a.remindedAt) < 60 * 60 * 1000;

/**
 * The focused part of My day for people who only see their own work (site supervisors) or material
 * work (storekeeper, procurement): the materials and drawings their work needs, or the work orders
 * coming up that need stock.
 */
/** My day as a timeline: my assigned work, the tasks I own and the work orders I supervise that run today. */
function todaySchedule(app) {
  const { db, d } = app;
  const me = app.user?.id;
  const today = d.today;
  const items = [];
  for (const a of db.actions || []) {
    if (a.assigneeId !== me || a.status !== 'open') continue;
    const late = d.actionOverdue(a);
    if (!late && !(a.dueDate === today || (a.startDate && a.startDate <= today && a.dueDate >= today))) continue;
    const time = late && a.dueDate < today ? 'Overdue' : a.startTime && a.startDate === today ? fmtTime(a.startTime) : a.dueTime ? `by ${fmtTime(a.dueTime)}` : 'Today';
    items.push({ sort: late ? '00' : a.startTime && a.startDate === today ? a.startTime : a.dueTime || '98', time, late, title: a.title, meta: `${a.no} · ${actionWhen(a)}${a.createdBy !== me ? ` · from ${app.userName(a.createdBy)}` : ''}`, type: 'action', id: a.id, done: true });
  }
  for (const t of d.taskList) {
    const n = d.sched.byId[t.id];
    if (t.ownerId !== me || t.status === 'done' || !n || n.start > today || n.finish < today) continue;
    items.push({ sort: '99', time: n.overdue ? 'Late' : 'All day', late: n.overdue, title: t.name, meta: `${t.no} · task · ${Math.round(n.progress)}% · due ${fmtDate(n.baselineFinish)}`, type: 'task', id: t.id });
  }
  for (const w of db.workOrders) {
    if (w.supervisorId !== me || !['open', 'in_progress'].includes(w.status) || w.startDate > today || w.dueDate < today) continue;
    items.push({ sort: '99', time: d.woOverdue(w) ? 'Late' : 'All day', late: d.woOverdue(w), title: w.title, meta: `${w.no} · work order · due ${fmtDate(w.dueDate)}`, type: 'wo', id: w.id });
  }
  if (!items.length) return '';
  items.sort((a, b) => a.sort.localeCompare(b.sort));
  return html`<div class="card"><div class="card-head"><div><h2>My schedule today</h2><div class="sub">${dateLabel(new Date(`${today}T00:00:00`), { weekday: 'long', day: 'numeric', month: 'long' })}</div></div><a href="#/calendar" class="small">Calendar</a></div>
    <div class="card-body"><div class="day-line">${items.map((it) => html`<div class="dl-item ${it.late ? 'late' : ''}">
      <span class="dl-time">${it.time}</span><span class="dl-dot"></span>
      <div class="grow click" data-action="open" data-type="${it.type}" data-id="${it.id}"><div class="title">${it.title}</div><div class="meta">${it.meta}</div></div>
      ${it.done ? html`<button class="btn sm icon tick" data-action="ai-done" data-id="${it.id}" aria-label="Mark ${it.title} done" data-tip="Mark done">${icon('check')}</button>` : ''}
    </div>`)}</div></div></div>`;
}

function focusCards(app) {
  if (!app.scoped) return '';
  const { db, d } = app;
  const horizon = addDays(d.today, 14);
  const short = (m) => (d.items.get(m.itemId)?.onHand ?? 0) < m.qty;
  const matLine = (m) => {
    const it = d.items.get(m.itemId);
    return html`<span class="chip ${short(m) ? 'wait' : 'done'}" data-tip="${it?.name || ''}: need ${fmtQty(m.qty)} ${it?.unit || ''}, ${fmtQty(it?.onHand ?? 0)} in stock">${icon(short(m) ? 'alert' : 'check')}${it?.name || 'Item'} ${fmtQty(m.qty)} ${it?.unit || ''}</span>`;
  };
  if (app.role.scope === 'assigned') {
    if (!db.tasks.length && !db.workOrders.length) {
      return html`<div class="notice info">${icon('info')}<div><b>Nothing is assigned to you yet.</b> You see the tasks you own and the work orders you supervise. Ask a manager to make you owner or supervisor (My work → Team), and they'll appear here with their materials and drawings.</div></div>`;
    }
    const open = d.taskList.filter((t) => t.status !== 'done');
    const withMats = open.filter((t) => t.materials.length && !t.materialsIssued);
    const dwgs = [...db.drawings].sort((a, b) => a.no.localeCompare(b.no, undefined, { numeric: true }));
    return html`
      <div class="card"><div class="card-head"><div><h2>Materials for my work</h2><div class="sub">What your tasks and work orders need, against stock on site</div></div>${withMats.some((t) => t.materials.some(short)) ? html`<span class="badge alert">${withMats.filter((t) => t.materials.some(short)).length}</span>` : ''}</div>
        <div class="card-body"><div class="list">${withMats.length ? withMats.map((t) => html`<div class="list-item">
          <span class="mono muted">${t.no}</span>
          <div class="grow click" data-action="open" data-type="task" data-id="${t.id}"><div class="title">${t.name}</div><div class="chips" style="margin-top:4px">${t.materials.map(matLine)}</div></div>
          ${app.can('indent') && t.materials.some(short) ? html`<button class="btn sm" data-action="ind-for-task" data-id="${t.id}">${icon('inbox')}Indent</button>` : ''}
        </div>`) : html`<div class="empty">None of your open tasks need materials.</div>`}</div></div></div>
      <div class="card"><div class="card-head"><div><h2>Drawings for my work</h2><div class="sub">Only build from drawings marked approved</div></div></div>
        <div class="card-body"><div class="list">${dwgs.length ? dwgs.map((dw) => html`<div class="list-item click" data-action="go" data-href="#/drawings/${dw.id}"><span class="mono muted">${dw.no}</span><div class="grow"><div class="title">${dw.title}</div><div class="meta">Rev ${d.latestRev(dw)?.rev || '—'} · ${dw.discipline}${dw.sheetSize ? ` · ${dw.sheetSize}` : ''}${dw.scale ? ` ${dw.scale}` : ''}</div></div>${revPill(d.drawingStatus(dw), true)}</div>`) : html`<div class="empty">No drawings are linked to your tasks yet.</div>`}</div></div></div>`;
  }
  // Material work: work orders starting in the next two weeks, and what they still need.
  const wos = db.workOrders.filter((w) => ['open', 'in_progress'].includes(w.status) && w.startDate <= horizon).sort((a, b) => a.startDate.localeCompare(b.startDate));
  const rows = wos.map((w) => ({ w, t: d.tasks.get(w.taskId) })).filter(({ t }) => t && !t.ctx && t.materials.length && !t.materialsIssued);
  const indentsWaiting = (db.indents || []).filter((i) => i.status === 'approved' && d.indentProg.get(i.id)?.lines.some((l) => l.toOrder > 0)).length;
  return html`<div class="card"><div class="card-head"><div><h2>Work orders needing materials</h2><div class="sub">Starting in the next 14 days, with stock on hand${indentsWaiting ? ` · ${plural(indentsWaiting, 'approved indent')} to order` : ''}</div></div>${rows.some(({ t }) => t.materials.some(short)) ? html`<span class="badge alert">${rows.filter(({ t }) => t.materials.some(short)).length}</span>` : ''}</div>
    <div class="card-body"><div class="list">${rows.length ? rows.map(({ w, t }) => html`<div class="list-item">
      <span class="mono muted">${w.no}</span>
      <div class="grow click" data-action="open" data-type="wo" data-id="${w.id}"><div class="title">${w.title}</div><div class="meta">${t.no} · starts ${fmtDate(w.startDate)} (${relDay(w.startDate)})</div><div class="chips" style="margin-top:4px">${t.materials.map(matLine)}</div></div>
      ${app.can('inventory') && t.materials.every((m) => !short(m)) ? html`<button class="btn sm" data-action="task-issue" data-id="${t.id}">${icon('box')}Issue</button>` : ''}
    </div>`) : html`<div class="empty">No work orders in the next two weeks need materials.</div>`}</div>
    ${indentsWaiting ? html`<div class="small" style="padding-top:8px"><a href="#/indents">Open indents</a></div>` : ''}</div></div>`;
}

const PRIORITIES = [
  { value: 'low', label: 'Low' },
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
];
const PRIORITY_RANK = { urgent: 0, high: 1, normal: 2, low: 3 };
const byDue = (a, b) => a.dueDate.localeCompare(b.dueDate) || (a.dueTime || '99').localeCompare(b.dueTime || '99') || (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2);

function tabsFor(app) {
  return [
    ['today', 'My day', 'task'],
    ['inbox', 'Inbox', 'inbox'],
    ['actions', 'Action items', 'checkCircle'],
    ...(app.can('manage') ? [['team', 'Team', 'users']] : []),
  ];
}

// ---------------------------------------------------------------------------------------
// Building blocks

function refLink(app, ref) {
  if (!ref?.type) return '';
  const label = app.d.refLabel(ref);
  if (!label) return html`<span class="muted small">(linked record deleted)</span>`;
  return html`<a href="#" class="ref-link" data-action="open-ref" data-ref-type="${ref.type}" data-ref-id="${ref.id}">${icon('link')}${label}</a>`;
}

function noteRow(app, n) {
  const who = app.d.users.get(n.byUserId)?.name;
  return html`<div class="note-item ${n.read ? '' : 'unread'} ${who ? '' : 'system'}" data-action="note-open" data-id="${n.id}" tabindex="0" role="button">
    ${who ? avatar(who) : html`<span class="avatar sys" aria-hidden="true">${icon('clock')}</span>`}
    <div class="grow"><div>${who ? html`<b>${who}</b> ` : ''}${n.text}</div><div class="when">${timeAgo(n.at)}${n.ref && !app.d.refLabel(n.ref) ? ' · record since deleted' : ''}</div></div>
    ${n.read ? '' : html`<span class="dot-unread" aria-label="Unread"></span>`}
  </div>`;
}

function actionRow(app, a, { showAssignee = false, showFrom = true, remind = false } = {}) {
  const { d } = app;
  const mineToDo = a.assigneeId === app.user?.id && a.status === 'open';
  return html`<div class="list-item">
    ${mineToDo ? html`<button class="btn sm icon tick" data-action="ai-done" data-id="${a.id}" aria-label="Mark ${a.no} done" data-tip="Mark done">${icon('check')}</button>` : ''}
    <div class="grow click" data-action="open" data-type="action" data-id="${a.id}">
      <div class="title">${a.title}</div>
      <div class="meta">${a.no} · ${a.status === 'open' ? `${actionWhen(a)} (${relDay(a.dueDate)})` : a.status === 'done' ? `done ${fmtDate((a.doneAt || '').slice(0, 10))}` : 'cancelled'}${showAssignee ? ` · ${d.users.get(a.assigneeId)?.name || 'nobody'}` : ''}${showFrom && a.createdBy !== a.assigneeId ? ` · from ${app.userName(a.createdBy)}` : ''}</div>
    </div>
    ${a.priority === 'high' || a.priority === 'urgent' ? priorityPill(a.priority) : ''}
    ${actionPill(a, d.today)}
    ${remind && a.status === 'open' && a.assigneeId !== app.user?.id ? (remindedRecently(a) ? html`<button class="btn sm ghost" disabled data-tip="Reminded ${timeAgo(a.remindedAt)} — you can remind again an hour after that">${icon('check')}Reminded</button>` : html`<button class="btn sm ghost" data-action="ai-remind" data-id="${a.id}" data-tip="${a.remindedAt ? `Last reminded ${timeAgo(a.remindedAt)}` : 'Send them a reminder'}">${icon('bell')}Remind</button>`) : ''}
  </div>`;
}

function taskRow(app, t) {
  const { d } = app;
  const n = d.sched.byId[t.id];
  const can = app.can('schedule');
  return html`<div class="list-item">
    <span class="mono muted">${t.no}</span>
    <div class="grow click" data-action="open" data-type="task" data-id="${t.id}"><div class="title">${t.name}</div><div class="meta">${fmtDate(n.start)} – ${fmtDate(n.finish)}${t.status === 'in_progress' ? ` · ${n.progress}% done` : ''}${n.critical ? ' · critical path' : ''}${n.state === 'blocked' ? ` · waiting on ${n.blockedBy.map((b) => d.tasks.get(b)?.no).join(', ')}` : ''}</div></div>
    ${n.overdue ? pill('serious', 'Overdue', 'clock') : ''}${taskPill(n.state)}${gatePill(app, t)}
    ${can && n.state === 'ready' ? html`<button class="btn sm" data-action="task-status" data-id="${t.id}" data-status="in_progress">${icon('play')}Start</button>` : ''}
    ${can && t.status === 'in_progress' ? html`<button class="btn sm" data-action="task-status" data-id="${t.id}" data-status="done">${icon('check')}Complete</button>` : ''}
  </div>`;
}

function woRow(app, w) {
  const { d } = app;
  const t = d.tasks.get(w.taskId);
  return html`<div class="list-item click" data-action="open" data-type="wo" data-id="${w.id}">
    <span class="mono muted">${w.no}</span>
    <div class="grow"><div class="title">${w.title}</div><div class="meta">${t?.no || ''} · ${fmtDate(w.startDate)} – ${fmtDate(w.dueDate)} · ${plural(w.assigneeIds.length, 'worker')}</div></div>
    ${d.woOverdue(w) ? pill('serious', 'Overdue', 'clock') : ''}${woPill(w.status)}
  </div>`;
}

/** Things that need this person to decide or act, beyond their own lists. */
function decisions(app) {
  const { db, d } = app;
  const me = app.user?.id;
  const out = [];
  for (const a of (db.actions || []).filter((x) => x.extendRequest && x.status === 'open' && (x.createdBy === me || (app.can('manage') && x.assigneeId !== me)))) {
    const r = a.extendRequest;
    out.push(html`<div class="list-item">${pill('warning', 'More time', 'clock')}<div class="grow click" data-action="open" data-type="action" data-id="${a.id}"><div class="title">${a.no} · ${a.title}</div><div class="meta">${app.userName(r.by)} asks to move it from ${fmtDate(a.dueDate)}${a.dueTime ? `, ${fmtTime(a.dueTime)}` : ''} to ${fmtDate(r.dueDate)}${r.dueTime ? `, ${fmtTime(r.dueTime)}` : ''} — “${r.reason}”</div></div><button class="btn sm primary" data-action="ai-ext-answer" data-id="${a.id}" data-approve="1">${icon('check')}Approve</button><button class="btn sm" data-action="ai-ext-answer" data-id="${a.id}">Decline</button></div>`);
  }
  if (app.can('manage')) {
    for (const p of db.purchaseOrders.filter((x) => x.status === 'pending_approval')) {
      const ev = [...(p.approvals || [])].reverse().find((e) => e.action === 'submitted');
      out.push(html`<div class="list-item">
        ${pill('warning', 'Approve', 'coins')}
        <div class="grow click" data-action="open" data-type="po" data-id="${p.id}"><div class="title">${p.no} · ${d.vendors.get(p.vendorId)?.name || 'Vendor'} · ${money(d.poTotal(p))}</div><div class="meta">from ${app.userName(d.poRequester(p))} ${ev ? timeAgo(ev.at) : ''}${ev?.note ? ` — “${ev.note}”` : ''}${p.taskId ? ` · for ${d.tasks.get(p.taskId)?.no}` : ''}</div></div>
        <button class="btn sm primary" data-action="po-approve" data-id="${p.id}">${icon('check')}Approve</button>
        <button class="btn sm" data-action="po-reject" data-id="${p.id}">Send back</button>
      </div>`);
    }
  }
  // Indents: approve (managers), order (procurement), or fix one that was sent back (whoever raised it).
  for (const ind of db.indents || []) {
    const prog = d.indentProg.get(ind.id);
    const items = ind.lines.map((l) => d.items.get(l.itemId)?.name).filter(Boolean);
    const title = `${ind.no} · ${items.slice(0, 2).join(', ')}${items.length > 2 ? ` +${items.length - 2}` : ''}`;
    if (prog.stage === 'submitted' && app.can('manage')) {
      out.push(html`<div class="list-item">${pill('warning', 'Approve', 'inbox')}<div class="grow click" data-action="open" data-type="indent" data-id="${ind.id}"><div class="title">${title}</div><div class="meta">from ${app.userName(ind.requestedBy)} ${timeAgo(ind.events?.[0]?.at)} · needed by ${fmtDate(ind.neededBy)}${ind.purpose ? ` · ${ind.purpose}` : ''}</div></div><button class="btn sm primary" data-action="ind-approve" data-id="${ind.id}">${icon('check')}Approve</button><button class="btn sm" data-action="ind-reject" data-id="${ind.id}">Send back</button></div>`);
    } else if (ind.status === 'approved' && ['approved', 'po_draft', 'part_ordered'].includes(prog.stage) && prog.lines.some((l) => l.toOrder > 0) && app.can('purchasing')) {
      // Still something on it with no purchase order yet (also when only part of it has been ordered).
      const part = prog.stage !== 'approved';
      out.push(html`<div class="list-item">${pill('info', 'Order', 'purchasing')}<div class="grow click" data-action="open" data-type="indent" data-id="${ind.id}"><div class="title">${title}</div><div class="meta">${part ? `Partly ordered — ${plural(prog.lines.filter((l) => l.toOrder > 0).length, 'item')} still to order` : 'Approved indent'} from ${app.userName(ind.requestedBy)} · needed by ${fmtDate(ind.neededBy)} (${relDay(ind.neededBy)})</div></div><button class="btn sm primary" data-action="ind-order" data-id="${ind.id}">${icon('purchasing')}Make POs</button></div>`);
    } else if (ind.status === 'rejected' && ind.requestedBy === me) {
      const ev = [...(ind.events || [])].reverse().find((e) => e.action === 'rejected');
      out.push(html`<div class="list-item click" data-action="open" data-type="indent" data-id="${ind.id}">${pill('critical', 'Sent back', 'alertCircle')}<div class="grow"><div class="title">${title}</div><div class="meta">${app.userName(ev?.by)}: ${ev?.note || ''}</div></div></div>`);
    }
  }
  if (app.can('drawings_review')) {
    for (const dw of db.drawings.filter((x) => d.drawingStatus(x) === 'for_review')) {
      const rev = d.latestRev(dw);
      out.push(html`<div class="list-item click" data-action="open-ref" data-ref-type="drawings" data-ref-id="${dw.id}">${pill('warning', 'Review', 'drawings')}<div class="grow"><div class="title">${dw.no} rev ${rev.rev} · ${dw.title}</div><div class="meta">uploaded by ${app.userName(rev.uploadedBy)} ${timeAgo(rev.uploadedAt)}</div></div></div>`);
    }
  }
  for (const dw of db.drawings.filter((x) => d.drawingStatus(x) === 'changes_requested' && d.latestRev(x)?.uploadedBy === me)) {
    const rev = d.latestRev(dw);
    out.push(html`<div class="list-item click" data-action="open-ref" data-ref-type="drawings" data-ref-id="${dw.id}">${pill('critical', 'Revise', 'alertCircle')}<div class="grow"><div class="title">${dw.no} · ${dw.title}</div><div class="meta">${app.userName(rev.reviewedBy)} asked for changes: ${rev.reviewNote}</div></div></div>`);
  }
  if (app.can('purchasing')) {
    for (const p of db.purchaseOrders.filter((x) => x.status === 'approved')) {
      out.push(html`<div class="list-item">${pill('info', 'Place', 'truck')}<div class="grow click" data-action="open" data-type="po" data-id="${p.id}"><div class="title">${p.no} · ${d.vendors.get(p.vendorId)?.name || 'Vendor'} · ${money(d.poTotal(p))}</div><div class="meta">Approved — send it to the vendor</div></div><button class="btn sm primary" data-action="po-place" data-id="${p.id}">${icon('truck')}Place order</button></div>`);
    }
    for (const p of db.purchaseOrders.filter((x) => x.status === 'draft' && (x.approvals || []).at(-1)?.action === 'rejected' && d.poRequester(x) === me)) {
      const ev = p.approvals.at(-1);
      out.push(html`<div class="list-item click" data-action="open" data-type="po" data-id="${p.id}">${pill('critical', 'Sent back', 'alertCircle')}<div class="grow"><div class="title">${p.no} · ${d.vendors.get(p.vendorId)?.name || 'Vendor'}</div><div class="meta">${app.userName(ev.by)}: ${ev.note}</div></div></div>`);
    }
    // Drafts made from an indent (or by me) that haven't gone to the vendor yet: without this they sit unnoticed.
    for (const p of db.purchaseOrders.filter((x) => x.status === 'draft' && (x.approvals || []).at(-1)?.action !== 'rejected' && (x.indentId || x.createdBy === me))) {
      const ind = p.indentId && (db.indents || []).find((x) => x.id === p.indentId);
      const needs = d.poNeedsApproval(p) && !app.can('manage');
      out.push(html`<div class="list-item">${pill('info', 'Place', 'truck')}<div class="grow click" data-action="open" data-type="po" data-id="${p.id}"><div class="title">${p.no} · ${d.vendors.get(p.vendorId)?.name || 'Vendor'} · ${money(d.poTotal(p))}</div><div class="meta">Draft${ind ? ` for indent ${ind.no}, needed by ${fmtDate(ind.neededBy)} (${relDay(ind.neededBy)})` : ''} — not sent to the vendor yet</div></div>${needs ? html`<button class="btn sm primary" data-action="po-submit" data-id="${p.id}">${icon('send')}Send for approval</button>` : html`<button class="btn sm primary" data-action="po-place" data-id="${p.id}">${icon('truck')}Place order</button>`}</div>`);
    }
  }
  // Deliveries due (or late) for whoever receives them at the store.
  if (app.can('receive')) {
    const soon = addDays(d.today, 2);
    for (const p of db.purchaseOrders.filter((x) => ['ordered', 'partially_received'].includes(x.status) && x.expectedDate <= soon).sort((a, b) => a.expectedDate.localeCompare(b.expectedDate))) {
      const late = d.poLate(p);
      out.push(html`<div class="list-item">${pill(late ? 'serious' : 'info', late ? 'Late' : 'Delivery', 'truck')}<div class="grow click" data-action="open" data-type="po" data-id="${p.id}"><div class="title">${p.no} · ${d.vendors.get(p.vendorId)?.name || 'Vendor'}</div><div class="meta">${p.lines.map((l) => d.items.get(l.itemId)?.name).filter(Boolean).slice(0, 3).join(', ')} · expected ${fmtDate(p.expectedDate)} (${relDay(p.expectedDate)})${p.status === 'partially_received' ? ' · part received' : ''}</div></div><button class="btn sm primary" data-action="po-receive" data-id="${p.id}">Receive</button></div>`);
    }
  }
  if (app.can('sitelog') && (d.taskList.length || app.db.dailyLogs.length) && !d.logByDate.get(d.today)) {
    out.push(html`<div class="list-item click" data-action="go" data-href="#/diary">${pill('warning', 'Diary', 'diary')}<div class="grow"><div class="title">Today's site diary hasn't been written</div><div class="meta">Attendance, materials used, weather and progress</div></div></div>`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// Tabs

function todayTab(app) {
  const { db, d } = app;
  const me = app.user?.id;
  const myActions = (db.actions || []).filter((a) => a.assigneeId === me && a.status === 'open').sort(byDue);
  const following = (db.actions || []).filter((a) => a.createdBy === me && a.assigneeId !== me && a.status === 'open').sort(byDue);
  const myTasks = d.taskList.filter((t) => t.ownerId === me && t.status !== 'done');
  const rank = (t) => {
    const n = d.sched.byId[t.id];
    return n.overdue ? 0 : t.status === 'in_progress' ? 1 : n.state === 'ready' ? 2 : t.status === 'on_hold' ? 3 : 4;
  };
  myTasks.sort((a, b) => rank(a) - rank(b) || d.sched.byId[a.id].fES - d.sched.byId[b.id].fES);
  const myWos = db.workOrders.filter((w) => w.supervisorId === me && ['open', 'in_progress'].includes(w.status)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const dec = decisions(app);
  const notes = (db.notifications || []).slice(0, 8);
  const overdueMine = myActions.filter(d.actionOverdue).length;
  const shownTasks = myTasks.slice(0, 12);
  // Quality checks waiting on me: inspections and re-checks (if I inspect), repairs on tasks I own.
  const myQc = d.taskList
    .map((t) => ({ t, q: d.qc.get(t.id) }))
    .filter(({ t, q }) => q?.next && (q.next.kind === 'repair' ? t.ownerId === me && ['qc', 'sitelog', 'schedule'].some((p) => app.can(p)) : app.can('qc')))
    .sort((a, b) => a.q.next.due.localeCompare(b.q.next.due));
  const qcRow = ({ t, q }) => html`<div class="list-item">
    <span class="mono muted">${t.no}</span>
    <div class="grow click" data-action="open" data-type="task" data-id="${t.id}"><div class="title">${t.name}</div><div class="meta">${QC_STEP[q.next.kind]} due ${fmtDate(q.next.due)}${q.next.lateBy ? ` · ${plural(q.next.lateBy, 'day')} late` : ''}</div></div>
    ${qcPill(q.state)}
    ${q.next.kind === 'repair' ? html`<button class="btn sm" data-action="qc-repair" data-id="${t.id}">${icon('check')}Repair done</button>` : html`<button class="btn sm" data-action="qc-inspect" data-id="${t.id}">${icon('shield')}Record</button>`}
  </div>`;

  return html`
    <div class="tiles">
      <div class="tile"><div class="label">${icon('alertCircle')}Waiting on me</div><div class="value">${dec.length}</div><div class="foot">approvals, reviews and other decisions</div></div>
      <div class="tile clickable" data-action="mw-tab" data-tab="actions" data-who="me" tabindex="0" role="link"><div class="label">${icon('checkCircle')}My action items</div><div class="value">${myActions.length}</div><div class="foot">${overdueMine ? raw(String(pill('serious', `${overdueMine} overdue`, 'clock'))) : 'Nothing overdue'}</div></div>
      <div class="tile"><div class="label">${icon('task')}Tasks I own</div><div class="value">${myTasks.length}</div><div class="foot">${myTasks.filter((t) => t.status === 'in_progress').length} running · ${myTasks.filter((t) => d.sched.byId[t.id].state === 'ready').length} ready · ${myTasks.filter((t) => d.sched.byId[t.id].overdue).length} overdue</div></div>
      <div class="tile clickable" data-action="mw-tab" data-tab="inbox" tabindex="0" role="link"><div class="label">${icon('bell')}Unread notifications</div><div class="value">${d.unread}</div><div class="foot">${notes[0] ? `latest ${timeAgo(notes[0].at)}` : 'Nothing yet'}</div></div>
    </div>
    <div class="grid side">
      <div class="stack">
        ${todaySchedule(app)}
        ${focusCards(app)}
        ${dec.length ? html`<div class="card"><div class="card-head"><div><h2>Needs my decision</h2><div class="sub">Others are waiting on these</div></div><span class="badge alert">${dec.length}</span></div><div class="card-body"><div class="list">${dec}</div></div></div>` : ''}
        ${myQc.length ? html`<div class="card"><div class="card-head"><div><h2>Quality checks for me</h2><div class="sub">${app.can('qc') ? 'Inspections and re-checks due, and repairs on your tasks' : 'Your tasks that failed QC and need repair'}</div></div><span class="badge ${myQc.some((x) => x.q.next.lateBy) ? 'alert' : ''}">${myQc.length}</span></div><div class="card-body"><div class="list">${myQc.slice(0, 10).map(qcRow)}</div>${myQc.length > 10 ? html`<div class="small muted" style="padding-top:8px"><a href="#/quality">+ ${myQc.length - 10} more in Quality checks</a></div>` : ''}</div></div>` : ''}
        <div class="card"><div class="card-head"><div><h2>My action items</h2><div class="sub">Tick them off as you finish</div></div>${app.readOnly ? '' : html`<button class="btn sm" data-action="ai-new" data-assignee="${me}">${icon('plus')}Add</button>`}</div>
          <div class="card-body"><div class="list">${myActions.length ? myActions.map((a) => actionRow(app, a)) : html`<div class="empty">Nothing assigned to you.</div>`}</div></div></div>
        <div class="card"><div class="card-head"><div><h2>Tasks I own</h2><div class="sub">You're responsible for these getting done</div></div><a href="#/schedule" class="small" data-action="mw-my-tasks">Open in schedule</a></div>
          <div class="card-body"><div class="list">${shownTasks.length ? shownTasks.map((t) => taskRow(app, t)) : html`<div class="empty">You don't own any open tasks.${app.can('manage') ? ' Assign owners under Team.' : ''}</div>`}</div>
          ${myTasks.length > shownTasks.length ? html`<div class="small muted" style="padding-top:8px">+ ${myTasks.length - shownTasks.length} more later in the programme</div>` : ''}</div></div>
        ${myWos.length ? html`<div class="card"><div class="card-head"><h2>Work orders I supervise</h2></div><div class="card-body"><div class="list">${myWos.map((w) => woRow(app, w))}</div></div></div>` : ''}
      </div>
      <div class="stack">
        <div class="card"><div class="card-head"><h2>Inbox</h2>${d.unread ? html`<button class="btn sm ghost" data-action="note-read-all">Mark all read</button>` : html`<span class="sub">All read</span>`}</div>
          <div class="card-body">${notes.length ? html`<div class="notes">${notes.map((n) => noteRow(app, n))}</div><div style="padding-top:10px"><a href="#" class="small" data-action="mw-tab" data-tab="inbox">See all notifications</a></div>` : emptyState('No notifications yet.', 'You’ll be told here when something needs you.')}</div></div>
        ${following.length ? html`<div class="card"><div class="card-head"><div><h2>I'm following up</h2><div class="sub">Action items you handed to others</div></div></div><div class="card-body"><div class="list">${following.map((a) => actionRow(app, a, { showAssignee: true, showFrom: false, remind: true }))}</div></div></div>` : ''}
      </div>
    </div>`;
}

function inboxTab(app) {
  const { db, d } = app;
  const u = app.ui.mywork;
  const list = (db.notifications || []).filter((n) => u.inbox !== 'unread' || !n.read);
  return html`<div class="card">
    <div class="card-head"><div><h2>Notifications</h2><div class="sub">Sent to you when something needs you or affects your work. The last 300 are kept.</div></div>
      <div style="display:flex;gap:8px;align-items:center;flex:none;flex-wrap:wrap;justify-content:flex-end">
        <div class="seg" style="flex-wrap:nowrap">${[['unread', `Unread (${d.unread})`], ['all', 'All']].map(([k, l]) => html`<button class="${(u.inbox || 'all') === k ? 'on' : ''}" data-action="ui-set" data-key="mywork.inbox" data-value="${k}">${l}</button>`)}</div>
        ${d.unread ? html`<button class="btn sm" data-action="note-read-all">${icon('check')}Mark all read</button>` : ''}
      </div></div>
    <div class="card-body">${list.length ? html`<div class="notes">${list.map((n) => noteRow(app, n))}</div>` : emptyState(u.inbox === 'unread' ? 'No unread notifications.' : 'No notifications yet.')}</div>
  </div>`;
}

function actionsTab(app) {
  const { db, d } = app;
  const u = app.ui.mywork;
  const me = app.user?.id;
  const who = u.who === 'me' ? me : u.who;
  const q = (u.q || '').trim().toLowerCase();
  const STATUS = [
    ['open', 'Open', (a) => a.status === 'open'],
    ['overdue', 'Overdue', (a) => d.actionOverdue(a)],
    ['done', 'Done', (a) => a.status === 'done'],
    ['all', 'All', () => true],
  ];
  const fWho = (a) => !who || a.assigneeId === who || (u.who === 'from-me' && a.createdBy === me);
  const base = (db.actions || []).filter((a) => (u.who === 'from-me' ? a.createdBy === me && a.assigneeId !== me : fWho(a))).filter((a) => !q || `${a.no} ${a.title} ${a.details} ${d.users.get(a.assigneeId)?.name || ''}`.toLowerCase().includes(q));
  const test = STATUS.find(([k]) => k === u.ast)?.[2] || STATUS[0][2];
  const rows = base.filter(test).sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || byDue(a, b));
  const people = [
    { value: '', label: 'Everyone' },
    { value: 'me', label: 'Assigned to me' },
    { value: 'from-me', label: 'I handed out' },
    ...d.activeUsers.filter((x) => x.id !== me).map((x) => ({ value: x.id, label: x.name })),
  ];
  return html`
    <div class="toolbar">
      <div class="seg">${STATUS.map(([k, l, f]) => html`<button class="${(u.ast || 'open') === k ? 'on' : ''}" data-action="ui-set" data-key="mywork.ast" data-value="${k}">${l} <span class="count">${base.filter(f).length}</span></button>`)}</div>
      ${select('who', people, u.who || '', { attrs: 'data-change="ui-set" data-key="mywork.who" aria-label="Whose action items"' })}
      <label class="search">${icon('search')}<input type="search" placeholder="Search action items" value="${u.q || ''}" data-input="ui-set" data-key="mywork.q" aria-label="Search action items"></label>
      <div class="spacer" style="flex:1"></div>
      ${app.readOnly ? '' : html`<button class="btn primary" data-action="ai-new" data-assignee="${who && who !== 'from-me' ? who : ''}">${icon('plus')}New action item</button>`}
    </div>
    <div class="card flush">${rows.length
      ? html`<div class="table-wrap"><table class="t">
        <thead><tr><th>No.</th><th>Action item</th><th>Assigned to</th><th>Due</th><th>Priority</th><th>Status</th><th>From</th></tr></thead>
        <tbody>${rows.map((a) => html`<tr class="click" data-action="open" data-type="action" data-id="${a.id}">
          <td class="mono">${a.no}</td>
          <td class="title"><b>${a.title}</b>${a.ref ? html`<span class="sub">${d.refLabel(a.ref) || 'linked record deleted'}</span>` : ''}</td>
          <td class="nowrap">${a.assigneeId ? html`<span style="display:inline-flex;align-items:center;gap:6px">${avatar(app.userName(a.assigneeId))}${app.userName(a.assigneeId)}</span>` : '—'}</td>
          <td class="nowrap">${fmtDate(a.dueDate)}${a.dueTime ? `, ${fmtTime(a.dueTime)}` : ''}${a.status === 'open' ? html`<span class="sub">${relDay(a.dueDate)}${a.startDate && a.startDate !== a.dueDate ? ` · from ${fmtDate(a.startDate)}` : ''}</span>` : ''}</td>
          <td>${priorityPill(a.priority)}</td>
          <td>${actionPill(a, d.today)}</td>
          <td class="nowrap">${app.userName(a.createdBy)}</td>
        </tr>`)}</tbody></table></div>`
      : emptyState('No action items here.', app.can('manage') ? 'Hand someone a job with “New action item” — they’re notified straight away and it stays on their list until it’s done.' : '')}</div>`;
}

function teamTab(app) {
  const { db, d } = app;
  const lastSeen = new Map();
  for (const a of db.activity) if (!lastSeen.has(a.userId)) lastSeen.set(a.userId, a.at);
  const rows = d.activeUsers.map((u) => {
    const acts = (db.actions || []).filter((a) => a.assigneeId === u.id && a.status === 'open');
    const tasks = db.tasks.filter((t) => t.ownerId === u.id && t.status !== 'done');
    const wos = db.workOrders.filter((w) => w.supervisorId === u.id && ['open', 'in_progress'].includes(w.status));
    return {
      u,
      role: d.roles.get(u.roleId)?.name || '—',
      acts: acts.length,
      actsLate: acts.filter(d.actionOverdue).length,
      running: tasks.filter((t) => t.status === 'in_progress').length,
      ready: tasks.filter((t) => d.sched.byId[t.id].state === 'ready').length,
      late: tasks.filter((t) => d.sched.byId[t.id].overdue).length,
      tasks: tasks.length,
      wos: wos.length,
      wosLate: wos.filter(d.woOverdue).length,
      seen: lastSeen.get(u.id),
    };
  });
  const load = (r) => r.acts + r.running + r.ready + r.wos;
  rows.sort((a, b) => load(b) - load(a) || a.u.name.localeCompare(b.u.name));

  // Work that nobody is responsible for: unfinished tasks starting within 30 days, and active work orders.
  const ownerless = (id) => !id || !d.activeUsers.some((u) => u.id === id);
  const soon = d.sched.nowOffset + 30;
  const loose = d.taskList.filter((t) => t.status !== 'done' && ownerless(t.ownerId) && d.sched.byId[t.id].fES <= soon);
  const looseWos = db.workOrders.filter((w) => ['open', 'in_progress'].includes(w.status) && ownerless(w.supervisorId));
  const people = d.activeUsers.filter((u) => (d.roles.get(u.roleId)?.permissions || []).length).map((u) => ({ value: u.id, label: `${u.name} — ${d.roles.get(u.roleId)?.name || ''}` }));

  const pendingPos = db.purchaseOrders.filter((p) => p.status === 'pending_approval');
  const lateActs = (db.actions || []).filter(d.actionOverdue);
  const onHold = db.tasks.filter((t) => t.status === 'on_hold');
  const forReview = db.drawings.filter((dw) => d.drawingStatus(dw) === 'for_review');

  const cell = (n, late, lateLabel) => html`${n || html`<span class="muted">0</span>`}${late ? html` <span class="pill serious mini">${late} ${lateLabel}</span>` : ''}`;
  return html`
    <div class="tiles">
      <div class="tile clickable" data-action="mw-tab" data-tab="actions" data-ast="overdue" data-who="" tabindex="0" role="link"><div class="label">${icon('clock')}Action items overdue</div><div class="value">${lateActs.length}</div><div class="foot">${plural((db.actions || []).filter((a) => a.status === 'open').length, 'open item')} across the team</div></div>
      <div class="tile clickable" data-action="mw-pos-pending" tabindex="0" role="link"><div class="label">${icon('coins')}Orders awaiting approval</div><div class="value">${pendingPos.length}</div><div class="foot">${pendingPos.length ? money(pendingPos.reduce((a, p) => a + d.poTotal(p), 0)) : 'Nothing waiting'} · ${d.approvalLimit ? `limit ${money(d.approvalLimit)}` : 'approval is off'}</div></div>
      <div class="tile"><div class="label">${icon('user')}Work with no owner</div><div class="value">${loose.length + looseWos.length}</div><div class="foot">${plural(loose.length, 'task')} due to start within 30 days · ${plural(looseWos.length, 'work order')}</div></div>
      <div class="tile"><div class="label">${icon('pause')}Tasks on hold</div><div class="value">${onHold.length}</div><div class="foot">${forReview.length} drawing(s) awaiting review</div></div>
    </div>
    ${!d.approvalLimit && app.can('admin') ? html`<div class="notice info" style="margin-bottom:16px">${icon('info')}<div><b>Purchase order approval is off.</b> Set a limit under <a href="#" data-action="go" data-href="#/admin" data-tab="project">Admin → Project settings</a> and orders above it will need a manager's approval before procurement can place them.</div></div>` : ''}
    <div class="card flush" style="margin-bottom:16px">
      <div class="card-head"><div><h2>Who's carrying what</h2><div class="sub">Open action items, tasks owned and work orders supervised, busiest first</div></div></div>
      <div class="table-wrap"><table class="t">
        <thead><tr><th>Person</th><th>Role</th><th class="num">Action items</th><th class="num">Tasks running</th><th class="num">Ready to start</th><th class="num">Tasks owned</th><th class="num">Work orders</th><th>Last active</th><th></th></tr></thead>
        <tbody>${rows.map((r) => html`<tr>
          <td><span style="display:inline-flex;align-items:center;gap:8px">${avatar(r.u.name)}<b style="font-weight:560">${r.u.name}</b></span></td>
          <td>${r.role}</td>
          <td class="num"><a href="#" data-action="mw-tab" data-tab="actions" data-who="${r.u.id}" data-ast="open">${cell(r.acts, r.actsLate, 'late')}</a></td>
          <td class="num">${cell(r.running, 0)}</td>
          <td class="num">${cell(r.ready, 0)}</td>
          <td class="num"><a href="#" data-action="mw-owner-tasks" data-id="${r.u.id}">${cell(r.tasks, r.late, 'overdue')}</a></td>
          <td class="num">${cell(r.wos, r.wosLate, 'late')}</td>
          <td class="nowrap small">${r.seen ? timeAgo(r.seen) : html`<span class="muted">—</span>`}</td>
          <td class="nowrap" style="text-align:right"><button class="btn sm" data-action="ai-new" data-assignee="${r.u.id}">${icon('plus')}Action item</button></td>
        </tr>`)}</tbody>
      </table></div>
    </div>
    <div class="card">
      <div class="card-head"><div><h2>Work with no owner</h2><div class="sub">Tick what to hand over, choose who is responsible, and assign. They're notified straight away.</div></div></div>
      <div class="card-body">${loose.length || looseWos.length
        ? html`<form class="assign-form" data-assign-form>
          <div class="list">
            ${loose.map((t) => {
              const n = d.sched.byId[t.id];
              return html`<label class="list-item assign-row"><input type="checkbox" name="taskIds" value="${t.id}"><span class="mono muted">${t.no}</span><div class="grow"><div class="title">${t.name}</div><div class="meta">${fmtDate(n.start)} – ${fmtDate(n.finish)}${t.ownerId ? ` · owner ${app.userName(t.ownerId)} is deactivated` : ''}</div></div>${taskPill(n.state)}</label>`;
            })}
            ${looseWos.map((w) => html`<label class="list-item assign-row"><input type="checkbox" name="workOrderIds" value="${w.id}"><span class="mono muted">${w.no}</span><div class="grow"><div class="title">${w.title}</div><div class="meta">work order · due ${fmtDate(w.dueDate)}${w.supervisorId ? ` · supervisor ${app.userName(w.supervisorId)} is deactivated` : ''}</div></div>${woPill(w.status)}</label>`)}
          </div>
          <div class="assign-bar">
            <button type="button" class="btn sm ghost" data-action="assign-all">Select all</button>
            ${select('userId', people, '', { placeholder: 'Make responsible…', attrs: 'aria-label="Person to make responsible"' })}
            <button type="button" class="btn primary" data-action="assign-go">${icon('user')}Assign</button>
          </div>
        </form>`
        : emptyState('Everything has an owner.', 'Unfinished tasks starting in the next 30 days and active work orders all have someone responsible.')}</div>
    </div>`;
}

function render(app) {
  const u = app.ui.mywork;
  const tabs = tabsFor(app);
  if (!tabs.some(([k]) => k === u.tab)) u.tab = 'today';
  const body = { today: todayTab, inbox: inboxTab, actions: actionsTab, team: teamTab }[u.tab];
  const first = (app.user?.name || '').split(/\s+/)[0];
  return html`<div class="mywork">
    <div class="page-head"><div><h1>${u.tab === 'team' ? 'Team' : `My work${first ? ` — ${first}` : ''}`}</h1><p>${u.tab === 'team' ? 'See who is carrying what, hand over work, and follow it up.' : 'What needs you today: decisions, action items, the tasks you own and your notifications.'}</p></div></div>
    <div class="toolbar"><div class="seg">${tabs.map(([k, l, ic]) => html`<button class="${u.tab === k ? 'on' : ''}" data-action="ui-set" data-key="mywork.tab" data-value="${k}">${icon(ic)}${l}${k === 'inbox' && app.d.unread ? html` <span class="count">${app.d.unread}</span>` : ''}</button>`)}</div></div>
    ${body(app)}</div>`;
}

// ---------------------------------------------------------------------------------------
// Action item drawer and form

function actionDrawer(app, id) {
  const { d } = app;
  const a = d.actions.get(id);
  const me = app.user?.id;
  const owner = app.can('manage') || a.createdBy === me;
  const assignee = a.assigneeId === me;
  const acts = [];
  if (a.status === 'open' && (assignee || owner)) acts.push(html`<button class="btn primary" data-action="ai-done" data-id="${id}">${icon('check')}Mark done</button>`);
  if (a.status !== 'open' && (assignee || owner)) acts.push(html`<button class="btn" data-action="ai-status" data-id="${id}" data-status="open">${icon('refresh')}Reopen</button>`);
  if (assignee && !owner && a.status === 'open' && !a.extendRequest) acts.push(html`<button class="btn" data-action="ai-ext-ask" data-id="${id}">${icon('clock')}Ask for more time</button>`);
  if (owner && a.extendRequest) acts.unshift(html`<button class="btn primary" data-action="ai-ext-answer" data-id="${id}" data-approve="1">${icon('check')}Approve new date</button>`, html`<button class="btn" data-action="ai-ext-answer" data-id="${id}">Decline</button>`);
  if (owner && a.status === 'open' && a.assigneeId !== me) acts.push(remindedRecently(a) ? html`<button class="btn" disabled title="Reminded ${timeAgo(a.remindedAt)}; you can remind again an hour after that">${icon('check')}Reminded ${timeAgo(a.remindedAt)}</button>` : html`<button class="btn" data-action="ai-remind" data-id="${id}">${icon('bell')}Remind</button>`);
  if (owner) acts.push(html`<button class="btn" data-action="ai-edit" data-id="${id}">${icon('edit')}Edit</button>`);
  if (owner && a.status === 'open') acts.push(html`<span class="btn-group" role="group" aria-label="Postpone"><button class="btn" data-action="ai-postpone" data-id="${id}" data-days="1" data-tip="Move start and due one day later">${icon('clock')}+1 day</button><button class="btn" data-action="ai-postpone" data-id="${id}" data-days="7" data-tip="Move start and due one week later">+1 week</button></span>`);
  if (owner && a.status === 'open') acts.push(html`<button class="btn ghost" data-action="ai-status" data-id="${id}" data-status="cancelled">${icon('x')}Cancel</button>`);
  if (owner) acts.push(html`<button class="btn ghost danger" data-action="ai-delete" data-id="${id}">${icon('trash')}Delete</button>`);
  if (owner && a.seriesId && a.status === 'open') acts.push(html`<button class="btn ghost danger" data-action="ai-stop-series" data-id="${id}">${icon('x')}Stop repeating</button>`);
  const body = html`
    ${a.extendRequest ? html`<div class="notice info" style="margin-bottom:12px">${icon('clock')}<div><b>${app.userName(a.extendRequest.by)} asked for more time</b> — to ${fmtDate(a.extendRequest.dueDate)}${a.extendRequest.dueTime ? `, ${fmtTime(a.extendRequest.dueTime)}` : ''} (${timeAgo(a.extendRequest.at)}): “${a.extendRequest.reason}”${owner ? '' : ' Waiting for an answer.'}</div></div>` : ''}
    ${d.actionOverdue(a) ? html`<div class="notice warn">${icon('clock')}<div><b>Overdue.</b> It was due ${fmtDate(a.dueDate)} (${relDay(a.dueDate)}).${a.remindedAt ? ` Last reminder ${timeAgo(a.remindedAt)}.` : ''}</div></div>` : ''}
    <div class="section"><h3>Details</h3><dl class="kv">
      <dt>Assigned to</dt><dd>${a.assigneeId ? app.userName(a.assigneeId) : '—'}</dd>
      <dt>From</dt><dd>${app.userName(a.createdBy)} · ${timeAgo(a.createdAt)}</dd>
      <dt>When</dt><dd>${actionWhen(a)}${a.status === 'open' ? ` (${relDay(a.dueDate)})` : ''}</dd>
      ${a.estHours ? html`<dt>Estimated</dt><dd>${a.estHours} h</dd>` : ''}
      ${a.seriesId ? html`<dt>Repeats</dt><dd>${a.seriesIndex} of ${a.seriesCount} · ${(() => { const all = app.db.actions.filter((x) => x.seriesId === a.seriesId); return `${all.filter((x) => x.status === 'done').length} done, ${all.filter((x) => x.status === 'open').length} still open`; })()}</dd>` : ''}
      <dt>Priority</dt><dd>${priorityPill(a.priority)}</dd>
      ${a.ref ? html`<dt>About</dt><dd>${refLink(app, a.ref)}</dd>` : ''}
      ${a.status === 'done' ? html`<dt>Done</dt><dd>${app.userName(a.doneBy)} · ${fmtDate((a.doneAt || '').slice(0, 10), { year: true })}</dd>` : ''}
      ${a.remindedAt ? html`<dt>Reminded</dt><dd>${timeAgo(a.remindedAt)}</dd>` : ''}
    </dl></div>
    ${a.details ? html`<div class="section"><h3>What's needed</h3><div style="white-space:pre-wrap">${a.details}</div></div>` : ''}
    ${a.doneNote ? html`<div class="section"><h3>Outcome</h3><div style="white-space:pre-wrap">${a.doneNote}</div></div>` : ''}`;
  return drawerLayout(app, { eyebrow: `${a.no} · action item`, title: a.title, pills: [actionPill(a, d.today), priorityPill(a.priority)].join(''), actions: acts.join(''), body });
}

/** Records an action item can be about, grouped for a select. */
function linkOptions(app, current) {
  const { db, d } = app;
  const keep = (type, x) => current && current.type === type && current.id === x.id;
  return [
    { group: 'Tasks', options: d.taskList.filter((t) => t.status !== 'done' || keep('tasks', t)).map((t) => ({ value: `tasks:${t.id}`, label: `${t.no} ${t.name}` })) },
    { group: 'Work orders', options: db.workOrders.filter((w) => ['open', 'in_progress'].includes(w.status) || keep('workOrders', w)).map((w) => ({ value: `workOrders:${w.id}`, label: `${w.no} ${w.title}` })) },
    { group: 'Purchase orders', options: db.purchaseOrders.filter((p) => !['received', 'cancelled'].includes(p.status) || keep('purchaseOrders', p)).map((p) => ({ value: `purchaseOrders:${p.id}`, label: `${p.no} ${d.vendors.get(p.vendorId)?.name || ''}` })) },
    { group: 'Drawings', options: db.drawings.map((dw) => ({ value: `drawings:${dw.id}`, label: `${dw.no} ${dw.title}` })) },
  ].filter((g) => g.options.length);
}

/** preset: { assigneeId, ref: { type, id }, title, dueDate, priority, startDate, startTime, dueTime, stay } */
export function actionForm(app, id, preset = {}) {
  const { d } = app;
  const a = id ? d.actions.get(id) : null;
  const me = app.user?.id;
  const manager = app.can('manage');
  const people = manager ? d.activeUsers : d.activeUsers.filter((u) => u.id === me || u.id === a?.assigneeId);
  const ref = a ? a.ref : preset.ref || null;
  const refValue = ref ? `${ref.type}:${ref.id}` : '';
  const opts = linkOptions(app, ref);
  if (ref && !opts.some((g) => g.options.some((o) => o.value === refValue))) opts.unshift({ group: 'Linked', options: [{ value: refValue, label: d.refLabel(ref) || 'Linked record' }] });
  const body = html`<div class="form">
    ${field('What needs doing', input('title', a?.title || preset.title || '', { required: true, placeholder: 'e.g. Get the cube test report from the lab' }), { full: true })}
    ${field('Assign to', select('assigneeId', people.map((u) => ({ value: u.id, label: `${u.name}${u.id === me ? ' (me)' : ''} — ${d.roles.get(u.roleId)?.name || ''}` })), a?.assigneeId || preset.assigneeId || me, { required: true }), { hint: manager ? 'They’re notified straight away and it stays on their list until it’s done.' : 'You can keep action items for yourself. Managers can assign them to others.' })}
    ${field('Priority', select('priority', PRIORITIES, a?.priority || preset.priority || 'normal'))}
    ${field('Start date', input('startDate', a ? a.startDate || '' : preset.startDate || '', { type: 'date' }), { hint: 'Optional. Shows on the calendar from this day.' })}
    ${field('Start time', input('startTime', a ? a.startTime || '' : preset.startTime || '', { type: 'time' }))}
    ${field('Due date', input('dueDate', a?.dueDate || preset.dueDate || addDays(d.today, 2), { type: 'date', required: true }))}
    ${field('Due time', input('dueTime', a ? a.dueTime || '' : preset.dueTime || '', { type: 'time' }), { hint: 'Optional. Once it passes it counts as overdue.' })}
    ${field('Estimated hours', input('estHours', a?.estHours ?? '', { type: 'number', min: 0, step: '0.5', placeholder: 'e.g. 4' }), { hint: 'Optional. Adds up per person on the calendar.' })}
    ${a ? '' : html`${field('Repeat', select('repeatEvery', [{ value: '', label: 'Does not repeat' }, { value: 'day', label: 'Every day' }, { value: 'workday', label: 'Every working day (skips offs & holidays)' }, { value: 'week', label: 'Every week' }], ''), { hint: 'For routine jobs like a daily safety walk or weekly progress report.' })}
    ${field('Repeat until', input('repeatUntil', addDays(d.today, 30), { type: 'date' }), { hint: 'One item is created per day or week, up to 60.' })}`}
    ${field('About (optional)', select('ref', opts, refValue, { placeholder: '— not linked —' }), { hint: 'Links it to a task, work order, purchase order or drawing.' })}
    ${field('Details', textarea('details', a?.details, { placeholder: 'What exactly is needed, who to call, what to bring back…' }), { full: true })}
  </div>`;
  app.modal({
    title: a ? `Edit ${a.no}` : manager ? 'Assign work' : 'New action item',
    wide: true,
    body: String(body),
    submitLabel: a ? 'Save changes' : 'Assign',
    onSubmit: async (form, data) => {
      const [type, rid] = (data.ref || '').split(':');
      const repeat = !a && data.repeatEvery ? { every: data.repeatEvery, until: data.repeatUntil } : null;
      const payload = { ...(repeat ? { repeat } : {}), title: data.title, assigneeId: data.assigneeId, dueDate: data.dueDate, dueTime: data.dueTime || null, startDate: data.startDate || null, startTime: data.startTime || null, estHours: data.estHours === '' ? null : data.estHours, priority: data.priority, details: data.details, ref: type && rid ? { type, id: rid } : null };
      if (a) {
        await app.call('PATCH', `/actions/${a.id}`, withOrig(a, payload));
        app.toast(`${a.no} saved.`);
      } else {
        const r = await app.call('POST', '/actions', payload);
        const who = data.assigneeId === me ? 'your list' : app.userName(data.assigneeId);
        app.toast(r.series ? `${r.series.length} repeating items added to ${who}.` : `Action item added to ${who}.`);
        if (!preset.ref && !preset.stay) app.openDrawer('action', r.created, { replace: true });
      }
    },
  });
}

function doneForm(app, id) {
  const a = app.d.actions.get(id);
  app.modal({
    title: `Done: ${a.no}`,
    body: String(html`<p class="ink2" style="margin-top:0">${a.title}</p><div class="form">${field('Outcome (optional)', textarea('doneNote', '', { placeholder: 'What was done, results, anything to follow up…' }), { full: true, hint: a.createdBy !== app.user?.id ? `${app.userName(a.createdBy)} is told it's done, with this note.` : '' })}</div>`),
    submitLabel: 'Mark done',
    onSubmit: async (form, data) => {
      await app.call('PATCH', `/actions/${id}`, { status: 'done', doneNote: data.doneNote });
      app.toast(`${a.no} done.`);
    },
  });
}

export default {
  id: 'mywork',
  label: 'My work',
  icon: 'task',
  defaults: { tab: 'today', inbox: 'all', ast: 'open', who: '', q: '' },
  badge: (app) => {
    const { db, d } = app;
    const me = app.user?.id;
    // Everything in "Needs my decision": approvals, indents to order, drafts to place, deliveries to receive…
    const pend = decisions(app).length;
    const late = (db.actions || []).filter((a) => a.assigneeId === me && d.actionOverdue(a)).length;
    const n = d.unread + pend + late;
    return n ? { n, kind: pend || late ? 'alert' : '', title: [d.unread && `${d.unread} unread`, pend && `${pend} waiting on you`, late && `${late} overdue action items`].filter(Boolean).join(' · ') } : null;
  },
  render,
  drawers: { action: actionDrawer },
  actions: {
    'mw-tab': (app, el) => {
      const u = app.ui.mywork;
      u.tab = el.dataset.tab;
      if (el.dataset.who != null) u.who = el.dataset.who;
      if (el.dataset.ast) u.ast = el.dataset.ast;
      if (app.route.view !== 'mywork') app.go('#/mywork');
      else app.render();
    },
    'mw-pos-pending': (app) => {
      app.ui.purchasing.tab = 'pending_approval';
      app.go('#/purchasing');
    },
    'mw-my-tasks': (app) => {
      Object.assign(app.ui.schedule, { owner: 'me', state: 'all', mode: 'list' });
      app.go('#/schedule');
    },
    'mw-owner-tasks': (app, el) => {
      Object.assign(app.ui.schedule, { owner: el.dataset.id, state: 'all', mode: 'list' });
      app.go('#/schedule');
    },
    'note-open': async (app, el) => {
      const n = (app.db.notifications || []).find((x) => x.id === el.dataset.id);
      if (!n) return;
      if (!n.read) app.call('POST', '/notifications/read', { ids: [n.id] }).catch(() => {});
      if (n.ref && app.d.refLabel(n.ref)) app.openRef(n.ref);
    },
    'note-read-all': (app) => app.mutate('POST', '/notifications/read', { all: true }),
    'ai-new': (app, el) => actionForm(app, null, { assigneeId: el.dataset.assignee || undefined, ref: el.dataset.refType ? { type: el.dataset.refType, id: el.dataset.refId } : null, title: el.dataset.title || '' }),
    'ai-edit': (app, el) => actionForm(app, el.dataset.id),
    'ai-done': (app, el) => doneForm(app, el.dataset.id),
    'ai-status': async (app, el) => {
      const a = app.d.actions.get(el.dataset.id);
      const status = el.dataset.status;
      if (status === 'cancelled' && !(await app.confirm({ title: `Cancel ${a.no}?`, message: `${app.userName(a.assigneeId)} is told it's no longer needed. It stays on record as cancelled.`, confirmLabel: 'Cancel action item' }))) return;
      await app.mutate('PATCH', `/actions/${a.id}`, { status }, `${a.no} ${status === 'open' ? 'reopened' : 'cancelled'}.`);
    },
    'ai-remind': (app, el) => {
      const a = app.d.actions.get(el.dataset.id);
      app.mutate('POST', `/actions/${a.id}/remind`, {}, `Reminder sent to ${app.userName(a.assigneeId)}.`);
    },
    'ai-delete': async (app, el) => {
      const a = app.d.actions.get(el.dataset.id);
      if (!(await app.confirm({ title: `Delete ${a.no}?`, message: 'It is removed for good. To keep it on record, cancel it instead.', confirmLabel: 'Delete', danger: true }))) return;
      if (await app.mutate('DELETE', `/actions/${a.id}`, undefined, `${a.no} deleted.`)) app.closeDrawer();
    },
    'ai-ext-ask': (app, el) => {
      const a = app.d.actions.get(el.dataset.id);
      app.modal({
        title: `More time for ${a.no}`,
        body: String(html`<p class="ink2" style="margin-top:0">${a.title} — now due ${actionWhen(a).replace(/^due /, '')}. ${app.userName(a.createdBy)} is asked to approve the new date.</p><div class="form">
          ${field('New due date', input('dueDate', addDays(a.dueDate < app.d.today ? app.d.today : a.dueDate, 1), { type: 'date', required: true }))}
          ${field('New due time', input('dueTime', a.dueTime || '', { type: 'time' }))}
          ${field('Why', textarea('reason', '', { placeholder: 'e.g. Pump breakdown — pour moved to tomorrow morning' }), { full: true })}
        </div>`),
        submitLabel: 'Send request',
        onSubmit: async (form, data) => {
          if (!data.reason.trim()) throw new Error('Say briefly why more time is needed.');
          await app.call('POST', `/actions/${a.id}/extend`, { dueDate: data.dueDate, dueTime: data.dueTime || null, reason: data.reason });
          app.toast(`Request sent to ${app.userName(a.createdBy)}.`);
        },
      });
    },
    'ai-ext-answer': async (app, el) => {
      const a = app.d.actions.get(el.dataset.id);
      const r = a.extendRequest;
      if (el.dataset.approve) {
        await app.mutate('POST', `/actions/${a.id}/extend/answer`, { approve: true }, `${a.no} now due ${fmtDate(r.dueDate)}${r.dueTime ? `, ${fmtTime(r.dueTime)}` : ''} — ${app.userName(r.by)} is told.`);
        return;
      }
      app.modal({
        title: `Decline more time for ${a.no}?`,
        body: String(html`<p class="ink2" style="margin-top:0">${app.userName(r.by)} asked to move it to ${fmtDate(r.dueDate)}: “${r.reason}”</p><div class="form">${field('Note to them (optional)', textarea('note', '', { placeholder: 'e.g. The slab pour can’t move — let’s talk at 4 pm' }), { full: true })}</div>`),
        submitLabel: 'Decline',
        danger: true,
        onSubmit: async (form, data) => {
          await app.call('POST', `/actions/${a.id}/extend/answer`, { approve: false, note: data.note });
          app.toast(`${app.userName(r.by)} is told it stays due ${fmtDate(a.dueDate)}.`);
        },
      });
    },
    'ai-postpone': async (app, el) => {
      const a = app.d.actions.get(el.dataset.id);
      const n = Number(el.dataset.days);
      // Overdue work moves from today rather than from its old due date.
      const base = a.dueDate < app.d.today ? app.d.today : a.dueDate;
      const shift = (Date.parse(base) - Date.parse(a.dueDate)) / 86400000 + n;
      const payload = { dueDate: addDays(a.dueDate, shift), ...(a.startDate ? { startDate: addDays(a.startDate, shift) } : {}) };
      await app.mutate('PATCH', `/actions/${a.id}`, withOrig(a, payload), `${a.no} moved to ${fmtDate(payload.dueDate)}${a.assigneeId !== app.user?.id ? ` — ${app.userName(a.assigneeId)} is told` : ''}.`);
    },
    'ai-stop-series': async (app, el) => {
      const a = app.d.actions.get(el.dataset.id);
      const n = app.db.actions.filter((x) => x.seriesId === a.seriesId && (x.id === a.id || (x.status === 'open' && x.dueDate >= a.dueDate))).length;
      if (!(await app.confirm({ title: `Stop repeating “${a.title}”?`, message: `This one and the ${n - 1} after it that aren't done yet are removed. Earlier ones stay on record.`, confirmLabel: `Remove ${n}`, danger: true }))) return;
      if (await app.mutate('DELETE', `/actions/${a.id}?series=1`, undefined, `Repeating job stopped — ${n} removed.`)) app.closeDrawer();
    },
    'po-approve': async (app, el) => {
      const p = app.d.pos.get(el.dataset.id);
      if (!(await app.confirm({ title: `Approve ${p.no}?`, message: `${money(app.d.poTotal(p))} with ${app.d.vendors.get(p.vendorId)?.name}. ${app.userName(app.d.poRequester(p))} is told it can be placed with the vendor.`, confirmLabel: 'Approve' }))) return;
      await app.mutate('POST', `/purchaseOrders/${p.id}/status`, { status: 'approved' }, `${p.no} approved.`);
    },
    'po-reject': (app, el) => {
      const p = app.d.pos.get(el.dataset.id);
      app.modal({
        title: `Send back ${p.no}`,
        body: String(html`<p class="ink2" style="margin-top:0">${app.d.vendors.get(p.vendorId)?.name} · ${money(app.d.poTotal(p))}. It goes back to draft and ${app.userName(app.d.poRequester(p))} is told why.</p><div class="form">${field('Reason', textarea('note', '', { placeholder: 'e.g. Get a second quote; split into two deliveries' }), { full: true })}</div>`),
        submitLabel: 'Send back',
        onSubmit: async (form, data) => {
          if (!String(data.note || '').trim()) throw new Error('Say why, so they know what to change.');
          await app.call('POST', `/purchaseOrders/${p.id}/status`, { status: 'draft', note: data.note });
          app.toast(`${p.no} sent back.`);
        },
      });
    },
    'assign-all': (app, el) => {
      const boxes = [...el.closest('form').querySelectorAll('input[type=checkbox]')];
      const all = boxes.every((b) => b.checked);
      boxes.forEach((b) => (b.checked = !all));
    },
    'assign-go': async (app, el) => {
      const form = el.closest('form');
      const taskIds = [...form.querySelectorAll('input[name=taskIds]:checked')].map((b) => b.value);
      const workOrderIds = [...form.querySelectorAll('input[name=workOrderIds]:checked')].map((b) => b.value);
      const userId = form.querySelector('[name=userId]').value;
      if (!taskIds.length && !workOrderIds.length) return app.toast('Tick the work to hand over first.', 'error');
      if (!userId) return app.toast('Choose who to make responsible.', 'error');
      await app.mutate('POST', '/assign', { userId, taskIds, workOrderIds }, `${app.userName(userId)} is now responsible for ${plural(taskIds.length + workOrderIds.length, 'item')}.`);
    },
  },
};
