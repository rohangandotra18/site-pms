import { html, raw, icon, pill, taskPill, meter, pct, money, fmtDate, relDay, plural, timeAgo, qty, poPill, dateLabel } from '../ui.js';
import { lineChart, barChart, ring, legend, sparkline } from '../charts.js';
import { fromDays } from '../schedule.js';
import { weatherLabel } from '../weather.js';
import { forecastStrip } from './weather.js';
import { computePace } from '../pace.js';
import { fmtTime, actionWhen, avatar } from '../ui.js';
import { diffDays } from '../schedule.js';
import { progressCurves } from '../progress.js';
import { lookahead, LA_STATE, needsText } from '../lookahead.js';
import { openProgressReport } from '../progress-report.js';
import { actionForm } from './mywork.js';
import { costReport, paymentsDue, cashForecast, spentBetween } from '../cost.js';
import { addDays } from '../schedule.js';
import { usageRate } from './inventory.js';

// ---------------------------------------------------------------------------------------
// The overview is made of cards. Each person can hide cards and change their order (Customise);
// that choice is kept on this device. 'top' cards span the page; the others sit in two columns.

export const SECTIONS = [
  { id: 'hero', label: 'Project banner', col: 'top', hint: 'Progress ring, handover date, people on site and today’s weather' },
  { id: 'tiles', label: 'Key figures', col: 'top', hint: 'Progress, handover, cost, tasks running, shortfalls, drawings' },
  { id: 'scurve', label: 'Progress — planned vs actual', col: 'main' },
  { id: 'stock', label: 'Store stock', col: 'main', hint: 'What to reorder, days of stock left, most-used items and monthly in/out', avail: (app) => app.canView('inventory') && app.db.items.length > 0 },
  { id: 'today', label: 'Today’s work', col: 'main', hint: 'Assigned work due or scheduled today' },
  { id: 'lookahead', label: 'Look-ahead — next 3 weeks', col: 'main', hint: 'Work starting soon and what it still needs' },
  { id: 'phases', label: 'Phase progress', col: 'main' },
  { id: 'active', label: 'Running & ready to start', col: 'main' },
  { id: 'critical', label: 'Critical path — next up', col: 'main' },
  { id: 'crew', label: 'Crew hours — 3 weeks', col: 'side' },
  { id: 'weather', label: 'Weather — next 7 days', col: 'side' },
  { id: 'alerts', label: 'Needs attention', col: 'side' },
  { id: 'deliveries', label: 'Deliveries due', col: 'side' },
  { id: 'money', label: 'Money', col: 'side', hint: 'Spent, on order, payments due and forecast final cost', avail: (app) => app.canView('cost') && !app.scoped },
  { id: 'activity', label: 'Recent activity', col: 'side' },
];
const COLS = [
  ['top', 'Across the top'],
  ['main', 'Left column'],
  ['side', 'Right column'],
];

/** Store stock: what needs ordering (with days of stock left at the recent rate of use), the most-used
 * items over the last 30 days and 12 months of stock in vs out (number of entries, since units differ). */
function stockCard(app) {
  const { db, d } = app;
  const today = d.today;
  const since = (n) => addDays(today, -n);
  const rates = new Map(db.items.map((it) => [it.id, usageRate(db.movements, it.id, today)]));
  const daysLeft = (it) => {
    const u = rates.get(it.id);
    return u && u.perDay > 0 ? it.onHand / u.perDay : null;
  };
  const reorder = db.items
    .filter((it) => ['short', 'low'].includes(d.stock[it.id]?.status))
    .sort((a, b) => (a.onHand > 0) - (b.onHand > 0) || (daysLeft(a) ?? 1e9) - (daysLeft(b) ?? 1e9) || a.onHand - b.onHand);
  const empty = db.items.filter((it) => it.onHand <= 0 && it.reorderLevel > 0).length;
  const from30 = since(29);
  const used = new Map();
  let outs30 = 0;
  for (const m of db.movements) {
    if (m.qty >= 0 || m.date < from30 || m.date > today) continue;
    outs30++;
    used.set(m.itemId, (used.get(m.itemId) || 0) - m.qty);
  }
  const top = [...used].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const topMax = top[0]?.[1] || 1;
  // Months: entries in vs out.
  const months = [];
  const start = new Date(`${today.slice(0, 7)}-01T00:00:00`);
  for (let i = 11; i >= 0; i--) {
    const dt = new Date(start.getFullYear(), start.getMonth() - i, 1);
    months.push({ key: `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`, dt, in: 0, out: 0 });
  }
  const mIdx = new Map(months.map((m, i) => [m.key, i]));
  for (const m of db.movements) {
    const i = mIdx.get(m.date.slice(0, 7));
    if (i == null || m.type === 'opening') continue;
    if (m.qty > 0) months[i].in++;
    else if (m.qty < 0) months[i].out++;
  }
  const hasMonths = months.some((m) => m.in || m.out);
  const bars = months.map((m) => {
    const label = dateLabel(m.dt, { month: 'short' });
    return { label, value: m.in + m.out, tip: `${dateLabel(m.dt, { month: 'long', year: 'numeric' })}: ${m.out} issued, ${m.in} received`, segments: [{ value: m.out, color: 'var(--series-1)' }, { value: m.in, color: 'var(--series-2)' }] };
  });
  const LIMIT = 8;
  const left = (it) => {
    const n = daysLeft(it);
    if (it.onHand <= 0) return pill('critical', 'Out of stock', 'alert');
    if (n == null) return html`<span class="small muted">no recent use</span>`;
    return n < 7 ? pill('serious', `~${Math.max(0, Math.floor(n))} days left`, 'clock') : html`<span class="small muted">~${Math.floor(n)} days left</span>`;
  };
  return html`<div class="card">
    <div class="card-head"><h2>Store stock</h2><a href="#/inventory" class="small">Inventory</a></div>
    <div class="card-body">
      <div class="mini-stats" style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-bottom:12px">
        <div><div class="small muted">Items</div><b style="font-size:1.25rem">${db.items.length}</b></div>
        <div class="click" data-action="go" data-href="#/inventory" role="link" tabindex="0"><div class="small muted">To reorder</div><b style="font-size:1.25rem;${reorder.length ? 'color:var(--serious-ink)' : ''}">${reorder.length}</b></div>
        <div><div class="small muted">Out of stock</div><b style="font-size:1.25rem;${empty ? 'color:var(--critical-ink)' : ''}">${empty}</b></div>
        <div><div class="small muted">Issued, 30 days</div><b style="font-size:1.25rem">${outs30}</b></div>
      </div>
      <h3 class="small" style="margin:4px 0 6px">Reorder now</h3>
      <div class="list">${reorder.length
        ? reorder.slice(0, LIMIT).map((it) => html`<div class="list-item click" data-action="open" data-type="item" data-id="${it.id}">
            <div class="grow"><div class="title">${it.name}</div><div class="meta">${qty(it.onHand)} ${it.unit} on hand · reorder at ${qty(it.reorderLevel)}${rates.get(it.id) ? ` · uses ${qty(rates.get(it.id).perDay)}/day` : ''}</div></div>${left(it)}</div>`)
        : html`<div class="empty">Everything is above its reorder level.</div>`}</div>
      ${reorder.length > LIMIT ? html`<a href="#/inventory" class="small" data-action="go" data-href="#/inventory">+ ${reorder.length - LIMIT} more in Inventory</a>` : ''}
      ${top.length ? html`<h3 class="small" style="margin:14px 0 6px">Most used — last 30 days</h3>
        <div class="list">${top.map(([id, q]) => {
          const it = d.items.get(id);
          return html`<div class="list-item click" data-action="open" data-type="item" data-id="${id}"><div class="grow"><div class="title">${it?.name}</div>${meter((q / topMax) * 100)}</div><b class="num">${qty(q)} ${it?.unit}</b></div>`;
        })}</div>` : ''}
      ${hasMonths ? html`<h3 class="small" style="margin:14px 0 6px">Entries per month</h3>${raw(barChart(bars, { height: 150, yFmt: (v) => String(Math.round(v)) }))}${raw(legend([{ name: 'Issued', color: 'var(--series-1)' }, { name: 'Received', color: 'var(--series-2)' }]))}` : ''}
    </div>
  </div>`;
}

const layoutKey = (app) => `pms.overview.${app.user?.id || 'anon'}`;
/** This person's layout on this device: { order: [ids], hidden: [ids] } (missing when never customised). */
export function overviewLayout(app) {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(layoutKey(app)) || 'null');
  } catch {
    saved = null;
  }
  const known = new Set(SECTIONS.map((x) => x.id));
  const order = (Array.isArray(saved?.order) ? saved.order : []).filter((id) => known.has(id));
  // Cards added since the layout was saved go after the cards before them in the default order.
  for (const [i, sec] of SECTIONS.entries()) {
    if (order.includes(sec.id)) continue;
    const prev = SECTIONS.slice(0, i).reverse().find((x) => order.includes(x.id));
    order.splice(prev ? order.indexOf(prev.id) + 1 : 0, 0, sec.id);
  }
  const hidden = new Set((Array.isArray(saved?.hidden) ? saved.hidden : []).filter((id) => known.has(id)));
  return { order, hidden, custom: !!saved };
}
function saveLayout(app, layout) {
  try {
    if (layout) localStorage.setItem(layoutKey(app), JSON.stringify(layout));
    else localStorage.removeItem(layoutKey(app));
    return true;
  } catch {
    return false;
  }
}

function tile({ label, ic, value, foot, href, meterValue, meterCls, spark = '' }) {
  return html`<div class="tile ${href ? 'clickable' : ''}" ${raw(href ? `data-action="go" data-href="${href}" tabindex="0" role="link"` : '')}>
    <div class="label">${icon(ic)}${label}</div>
    <div class="value">${raw(value)}${spark ? raw(`<span class="tile-spark">${spark}</span>`) : ''}</div>
    ${meterValue != null ? meter(meterValue, { cls: meterCls || '' }) : ''}
    <div class="foot">${raw(foot)}</div>
  </div>`;
}

/** Today's scheduled work with times: the whole team for managers, your own for everyone else. */
function todayCard(app) {
  const { db, d } = app;
  const all = app.can('manage');
  const me = app.user?.id;
  const list = (db.actions || [])
    .filter((a) => a.status === 'open' && (all || a.assigneeId === me) && (a.dueDate === d.today || (a.startDate && a.startDate <= d.today && a.dueDate >= d.today) || d.actionOverdue(a)))
    .sort((a, b) => (d.actionOverdue(b) - d.actionOverdue(a)) || (a.startTime || a.dueTime || '99').localeCompare(b.startTime || b.dueTime || '99'));
  if (!list.length) return '';
  const shown = list.slice(0, 8);
  return html`<div class="card today-work">
    <div class="card-head"><div><h2>${all ? 'Team work for today' : 'Your work for today'}</h2><div class="sub">${plural(list.length, 'item')} due or scheduled today, plus anything overdue</div></div><a href="#/calendar" class="small">Open calendar</a></div>
    <div class="card-body"><div class="tw-grid">${shown.map((a) => html`<div class="tw-item ${d.actionOverdue(a) ? 'late' : ''}" data-action="open" data-type="action" data-id="${a.id}">
      <span class="tw-time">${a.startTime && a.startDate === d.today ? fmtTime(a.startTime) : a.dueTime && a.dueDate === d.today ? `by ${fmtTime(a.dueTime)}` : d.actionOverdue(a) ? 'Overdue' : 'Today'}</span>
      <div class="grow"><div class="title">${a.title}</div><div class="meta">${all ? `${app.userName(a.assigneeId)} · ` : ''}${actionWhen(a)}</div></div>
      ${all ? avatar(app.userName(a.assigneeId)) : ''}
    </div>`)}</div>${list.length > shown.length ? html`<a href="#/calendar" class="small">+ ${list.length - shown.length} more on the calendar</a>` : ''}</div>
  </div>`;
}

/** Look-ahead card: how the next 3 weeks' work stands, and the tasks someone has to act on first. */
function lookaheadCard(app) {
  const { db, d } = app;
  const L = lookahead(db, d, { days: 21 });
  const c = L.counts;
  const stat = (k, n, label) => html`<button type="button" class="la-stat ${k} ${n ? '' : 'zero'}" data-action="la-open" data-filter="${k === 'late' || k === 'action' ? 'attention' : k}"><b>${n}</b><span>${label}</span></button>`;
  const pressing = L.rows.filter((r) => r.state === 'late' || r.state === 'action');
  const next = L.rows.filter((r) => r.state !== 'running' && r.state !== 'late' && r.state !== 'action');
  const shown = [...pressing, ...next].slice(0, 6);
  return html`<div class="card">
    <div class="card-head"><div><h2>Look-ahead — next 3 weeks</h2><div class="sub">${fmtDate(L.from)} – ${fmtDate(L.to)} · ${plural(L.rows.length, 'task')} running or due to start</div></div><a href="#/schedule" class="small" data-action="la-open">Open look-ahead</a></div>
    <div class="card-body">
      ${L.rows.length
        ? html`<div class="la-stats">${stat('late', c.late + c.action, 'need action')}${stat('waiting', c.waiting + c.hold, 'waiting')}${stat('ready', c.ready, 'ready')}${stat('running', c.running, 'running')}</div>
          ${shown.length
            ? html`<div class="list">${shown.map((r) => html`<div class="list-item click" data-action="open" data-type="task" data-id="${r.t.id}">
                <span class="mono muted">${r.t.no}</span>
                <div class="grow"><div class="title">${r.t.name}</div><div class="meta">Starts ${fmtDate(r.n.start)} (${relDay(r.n.start)}) · ${needsText(r)}${r.flags.noOwner ? ' · no owner yet' : ''}</div></div>
                ${pill(...LA_STATE[r.state])}
              </div>`)}</div>`
            : html`<div class="empty">Everything in the next 3 weeks is already running.</div>`}`
        : html`<div class="empty">Nothing is running or due to start in the next 3 weeks.</div>`}
    </div>
  </div>`;
}

/** A steady name for an attention entry (its label and text), so a click finds it again after a refresh. */
const attKey = (a) => `${a.label}|${a.text}`;

// Areas the "Needs attention" list can be filtered by, in the order the filter buttons show them.
export const ATT_CATS = [
  ['schedule', 'Schedule'],
  ['materials', 'Materials'],
  ['quality', 'Quality'],
  ['drawings', 'Drawings'],
  ['approvals', 'Approvals'],
  ['site', 'Site'],
];

/**
 * Everything that needs someone's attention, most severe first. Also used by the progress report.
 * Each entry: { kind, ic, label, text, meta, action (attributes that open it), cat (ATT_CATS key),
 *   ref: the record it is about as an action-item link { type, id } (or null),
 *   todo: a suggested action-item title (null when assigning it makes no sense),
 *   who: a suggested person to give it to, handlers: open action items already about the same record }.
 */
export function attentionList(app) {
  const { db, d } = app;
  const s = d.sched;
  const tasks = d.taskList;
  const node = (t) => s.byId[t.id];
  const overdueTasks = tasks.filter((t) => node(t).overdue);
  const shortItems = db.items.filter((i) => d.stock[i.id].status === 'short');
  const latePOs = db.purchaseOrders.filter((p) => ['ordered', 'partially_received'].includes(p.status) && d.poLate(p)).sort((a, b) => a.expectedDate.localeCompare(b.expectedDate));
  const forReview = db.drawings.filter((dw) => d.drawingStatus(dw) === 'for_review');
  const changes = db.drawings.filter((dw) => d.drawingStatus(dw) === 'changes_requested');
  const overdueWOs = db.workOrders.filter(d.woOverdue);
  // Someone whose role does this kind of work (not a manager or administrator, when there is one).
  const doer = (perm) => {
    const who = d.activeUsers.filter((u) => d.roles.get(u.roleId)?.permissions.includes(perm));
    return (who.find((u) => !d.roles.get(u.roleId).permissions.includes('manage')) || who[0])?.id || null;
  };
  const vendor = (p) => d.vendors.get(p.vendorId)?.name || 'the vendor';
  const open = (type, id) => `data-action="open" data-type="${type}" data-id="${id}"`;
  const T = (t) => ({ type: 'tasks', id: t.id });

  const alerts = [];
  const add = (a, first = false) => (first ? alerts.unshift(a) : alerts.push(a));
  for (const t of overdueTasks) add({ kind: 'serious', ic: 'clock', cat: 'schedule', text: `${t.no} ${t.name}`, meta: `Planned to finish ${fmtDate(node(t).baselineFinish)} · now forecast ${fmtDate(node(t).finish)}`, action: open('task', t.id), label: 'Overdue', ref: T(t), todo: `Recover ${t.no} ${t.name} — now forecast ${fmtDate(node(t).finish)}`, who: t.ownerId });
  for (const it of shortItems) {
    const st = d.stock[it.id];
    add({ kind: 'critical', ic: 'alert', cat: 'materials', text: it.name, meta: `Short by ${qty(st.shortBy)} ${it.unit} for work starting in the next 30 days`, action: open('item', it.id), label: 'Shortfall', ref: { type: 'items', id: it.id }, todo: `Order ${qty(st.shortBy)} ${it.unit} of ${it.name}`, who: doer('purchasing') });
  }
  for (const p of latePOs) add({ kind: 'serious', ic: 'truck', cat: 'materials', text: `${p.no} · ${vendor(p)}`, meta: `Delivery was expected ${fmtDate(p.expectedDate)} (${relDay(p.expectedDate)})`, action: open('po', p.id), label: 'Late delivery', ref: { type: 'purchaseOrders', id: p.id }, todo: `Chase ${p.no} delivery from ${vendor(p)}`, who: d.poRequester(p) });
  for (const dw of changes) add({ kind: 'critical', ic: 'alertCircle', cat: 'drawings', text: `${dw.no} ${dw.title}`, meta: 'Changes requested — waiting for a new revision', action: `data-action="go" data-href="#/drawings/${dw.id}"`, label: 'Changes requested', ref: { type: 'drawings', id: dw.id }, todo: `Issue the revised ${dw.no} ${dw.title}`, who: d.latestRev(dw)?.uploadedBy });
  for (const dw of forReview) add({ kind: 'warning', ic: 'clock', cat: 'drawings', text: `${dw.no} ${dw.title}`, meta: `Rev ${d.latestRev(dw).rev} uploaded ${fmtDate(d.latestRev(dw).uploadedAt.slice(0, 10))}`, action: `data-action="go" data-href="#/drawings/${dw.id}"`, label: 'Needs review', ref: { type: 'drawings', id: dw.id }, todo: `Review ${dw.no} rev ${d.latestRev(dw).rev}`, who: doer('drawings_review') });
  // Start gates: drawings, materials or work orders to arrange within a week (or already late), for work starting soon.
  for (const t of tasks) {
    if (t.status !== 'not_started') continue;
    const g = d.gates(t.id);
    if (!g) continue;
    for (const x of g.gates) {
      if (!x.on || x.ok || x.state !== 'todo' || !x.actBy || x.actBy > addDaysIso(d.today, 7)) continue;
      const what = { drawing: 'Get the drawing approved', materials: 'Order the materials', workOrder: 'Raise the work order' }[x.key];
      add({ kind: x.late ? 'serious' : 'warning', ic: { drawing: 'drawings', materials: 'inventory', workOrder: 'workorders' }[x.key], cat: x.key === 'drawing' ? 'drawings' : x.key === 'materials' ? 'materials' : 'schedule', text: `${t.no} ${t.name}`, meta: `${what} by ${fmtDate(x.actBy)} (${relDay(x.actBy)}) — ${x.text} · starts ${fmtDate(node(t).start)}`, action: open('task', t.id), label: x.late ? 'Late to arrange' : 'Arrange soon', ref: T(t), todo: `${what} for ${t.no} ${t.name}`, who: x.key === 'materials' ? doer('purchasing') || t.ownerId : t.ownerId, due: x.late ? null : x.actBy });
    }
  }
  // Indents: late against their needed-by date; waiting for approval (managers); approved, not yet ordered (procurement).
  for (const ind of db.indents || []) {
    const prog = d.indentProg.get(ind.id);
    const items = ind.lines.map((l) => d.items.get(l.itemId)?.name).filter(Boolean);
    const what = `${ind.no} · ${items.slice(0, 2).join(', ')}${items.length > 2 ? ` +${items.length - 2}` : ''}`;
    const act = open('indent', ind.id);
    if (prog.late) add({ kind: 'serious', ic: 'inbox', cat: 'materials', text: what, meta: `Needed by ${fmtDate(ind.neededBy)} (${relDay(ind.neededBy)}) — ${prog.stage === 'submitted' ? 'still waiting for approval' : prog.stage === 'approved' ? 'not ordered yet' : 'not all delivered'}`, action: act, label: 'Indent late', ref: null, todo: `Get ${ind.no} (${items.slice(0, 2).join(', ')}) to site`, who: doer('purchasing') });
    else if (prog.stage === 'submitted' && app.can('manage')) add({ kind: 'warning', ic: 'inbox', cat: 'approvals', text: what, meta: `Raised by ${app.userName(ind.requestedBy)} · needed by ${fmtDate(ind.neededBy)}`, action: act, label: 'Approve indent', ref: null, todo: null });
    else if (prog.stage === 'approved' && app.can('purchasing')) add({ kind: 'warning', ic: 'purchasing', cat: 'materials', text: what, meta: `Approved — make the purchase orders · needed by ${fmtDate(ind.neededBy)}`, action: act, label: 'Order', ref: null, todo: `Place the orders for ${ind.no}`, who: doer('purchasing') });
  }
  // Quality checks: failed work waiting for repair, and QC steps that are late.
  for (const t of tasks) {
    const q = d.qc.get(t.id);
    if (!q?.next) continue;
    const holding = d.qc.settings.hold ? node(t).successors.filter((id) => d.tasks.get(id)?.status === 'not_started').length : 0;
    const hold = holding ? ` · holding up ${plural(holding, 'task')}` : '';
    const step = { inspection: 'QC inspection', recheck: 'QC re-check', repair: 'Repair after failed QC' }[q.next.kind];
    if (q.next.kind === 'repair') add({ kind: q.next.lateBy ? 'critical' : 'serious', ic: 'alert', cat: 'quality', text: `${t.no} ${t.name}`, meta: `${step} due ${fmtDate(q.next.due)}${q.next.lateBy ? ` — ${plural(q.next.lateBy, 'day')} late` : ''}${hold}`, action: open('task', t.id), label: 'QC failed', ref: T(t), todo: `Repair ${t.no} ${t.name} after failed QC`, who: t.ownerId, due: q.next.lateBy ? null : q.next.due });
    else if (q.next.lateBy) add({ kind: 'serious', ic: 'shield', cat: 'quality', text: `${t.no} ${t.name}`, meta: `${step} was due ${fmtDate(q.next.due)} — ${plural(q.next.lateBy, 'day')} late${hold}`, action: open('task', t.id), label: 'QC late', ref: T(t), todo: `Do the ${step} of ${t.no} ${t.name}`, who: doer('qc') });
  }
  for (const w of overdueWOs) add({ kind: 'serious', ic: 'workorders', cat: 'schedule', text: `${w.no} ${w.title}`, meta: `Was due ${fmtDate(w.dueDate)}`, action: open('wo', w.id), label: 'Overdue', ref: { type: 'workOrders', id: w.id }, todo: `Finish ${w.no} ${w.title}`, who: w.supervisorId });

  const riskTasks = new Map();
  for (const r of d.weatherRisks) if (!riskTasks.has(r.task.id)) riskTasks.set(r.task.id, r);
  for (const r of riskTasks.values()) add({ kind: 'warning', ic: 'weather', cat: 'schedule', text: `${r.task.no} ${r.task.name}`, meta: `${fmtDate(r.date)}: ${r.reason}`, action: open('task', r.task.id), label: 'Weather', ref: T(r.task), todo: `Plan ${r.task.no} around the weather on ${fmtDate(r.date)} (${r.reason})`, who: r.task.ownerId, due: r.date }, true);
  // Slow periods (monsoon, festival labour dips) that are on now or start within 3 weeks.
  const cal = s.calendar;
  for (const p of cal.slow || []) {
    if (p.b < s.nowOffset || p.a > s.nowOffset + 21) continue;
    const hit = db.tasks.filter((t) => t.status !== 'done' && (s.byId[t.id].slowPeriods || []).includes(p.name));
    if (!hit.length) continue;
    const startsIn = p.a - s.nowOffset;
    add({ kind: 'warning', ic: 'workforce', cat: 'site', text: `${p.name}: ${Math.round(p.f * 100)}% output${p.outdoor ? ' on outdoor work' : ''}`, meta: `${startsIn > 0 ? `Starts in ${plural(startsIn, 'day')}` : 'On now'} · ${plural(hit.length, 'task')} stretched — line up extra labour or resequence`, action: 'data-action="go" data-href="#/schedule"', label: 'Slow period', ref: null, todo: `Line up labour for ${p.name} (${plural(hit.length, 'task')} affected)`, who: doer('workforce') }, true);
  }
  for (const c of d.consumption.filter((x) => x.status === 'over')) add({ kind: 'serious', ic: 'inventory', cat: 'materials', text: `${c.item.name}: ${(c.variance * 100).toFixed(1)}% over planned use`, meta: `Allowed ${Math.round(c.allowance * 1000) / 10}% · about ${money(c.excessValue)} beyond allowance on finished work`, action: open('item', c.item.id), label: 'Consumption', ref: { type: 'items', id: c.item.id }, todo: `Check why ${c.item.name} use is ${(c.variance * 100).toFixed(1)}% over plan`, who: doer('inventory') });
  // Management: orders waiting for approval, and action items past their due date.
  if (app.can('manage')) {
    for (const p of db.purchaseOrders.filter((x) => x.status === 'pending_approval')) add({ kind: 'warning', ic: 'coins', cat: 'approvals', text: `${p.no} · ${vendor(p)} · ${money(d.poTotal(p))}`, meta: `Waiting for approval — sent by ${app.userName(d.poRequester(p))}`, action: open('po', p.id), label: 'Approve', ref: null, todo: null });
  }
  const lateActions = (db.actions || []).filter((a) => d.actionOverdue(a) && (app.can('manage') || a.assigneeId === app.user?.id || a.createdBy === app.user?.id));
  for (const a of lateActions) add({ kind: 'serious', ic: 'checkCircle', cat: 'schedule', text: `${a.no} ${a.title}`, meta: `${app.userName(a.assigneeId)} · was due ${fmtDate(a.dueDate)} (${relDay(a.dueDate)})`, action: open('action', a.id), label: 'Action overdue', ref: null, todo: null, isAction: true });
  if ((d.taskList.length || db.dailyLogs.length) && !d.logByDate.get(d.today)) add({ kind: 'warning', ic: 'diary', cat: 'site', text: "Today's site diary hasn't been written", meta: 'Attendance, materials used and weather for today', action: 'data-action="go" data-href="#/diary"', label: 'Diary', ref: null, todo: "Write today's site diary", who: doer('sitelog'), due: d.today, diary: true });

  // Who is already on it: open action items linked to the same record.
  const openActs = (db.actions || []).filter((a) => a.status === 'open' && a.ref);
  for (const al of alerts) al.handlers = al.ref ? openActs.filter((a) => a.ref.type === al.ref.type && a.ref.id === al.ref.id) : [];

  // Most severe first (stable within a severity), so nothing serious falls off the end of the list.
  const SEVERITY = { critical: 0, serious: 1, warning: 2 };
  return alerts.sort((a, b) => (SEVERITY[a.kind] ?? 3) - (SEVERITY[b.kind] ?? 3));
}

function render(app) {
  const { db, d } = app;
  const s = d.sched;
  const tasks = d.taskList;
  const node = (t) => s.byId[t.id];
  const layout = overviewLayout(app);
  const shownIds = new Set(layout.order.filter((id) => !layout.hidden.has(id)));
  const on = (id) => shownIds.has(id);

  const doneCount = tasks.filter((t) => t.status === 'done').length;
  const inProg = tasks.filter((t) => t.status === 'in_progress');
  const ready = tasks.filter((t) => node(t).state === 'ready');
  const waiting = tasks.filter((t) => node(t).state === 'blocked');
  const shortItems = db.items.filter((i) => d.stock[i.id].status === 'short');
  const lowItems = db.items.filter((i) => d.stock[i.id].status === 'low');
  const openPOs = db.purchaseOrders.filter((p) => ['ordered', 'partially_received'].includes(p.status)).sort((a, b) => a.expectedDate.localeCompare(b.expectedDate));
  const dueWeek = openPOs.filter((p) => p.expectedDate <= addDaysIso(d.today, 7));
  const forReview = db.drawings.filter((dw) => d.drawingStatus(dw) === 'for_review');
  const changes = db.drawings.filter((dw) => d.drawingStatus(dw) === 'changes_requested');
  const openComments = db.drawingComments.filter((c) => c.status === 'open').length;
  const budget = db.project.budget || 0;
  // People who can open Cost & budget see the same figures here as there (one report, shared with the Money card).
  // Others keep the simple estimate (labour earned on progress + deliveries received).
  const costC = tasks.length && app.canView('cost') && !app.scoped ? costReport(db, d) : null;
  const spentNow = costC ? costC.spent.total : d.costToDate;
  const costTarget = costC ? costC.target : budget;
  const used = costTarget ? (spentNow / costTarget) * 100 : 0;

  // Expected handover from the pace forecast (the later of real pace and the critical path) vs the target.
  // People who see only part of the project get the critical-path date (a partial task list gives a wrong pace).
  const P = tasks.length && !app.scoped ? computePace(db.project, tasks, s) : null;
  const vsTarget = P ? diffDays(P.finish.expected, P.finish.target) : 0;
  const forecastHref = app.canView('forecast') ? '#/forecast' : '#/schedule';
  const alerts = attentionList(app);
  const todayLog = d.logByDate.get(d.today);
  const p = db.project;
  const pc = tasks.length ? progressCurves(db.tasks, s) : null;

  // The last 7 days: progress gained against the plan, tasks finished, money spent (earned labour +
  // deliveries received). Not for people who see only part of the project (their totals are partial).
  let trend = null;
  if (pc && !app.scoped) {
    const now = s.nowOffset;
    const ago = Math.max(0, now - 7);
    const weekAgo = addDaysIso(d.today, -7);
    const ev = progressCurves(db.tasks, s, { weight: (t) => t.budget || 0 });
    let grn = 0;
    for (const po of db.purchaseOrders) {
      const got = {};
      for (const r of po.receipts || []) if (r.date > weekAgo && r.date <= d.today) for (const l of r.lines || []) got[l.itemId] = (got[l.itemId] || 0) + (Number(l.qty) || 0);
      if (Object.keys(got).length) grn += d.poTax({ ...po, lines: po.lines.map((l) => ({ ...l, wk: Math.min(l.qty, got[l.itemId] || 0) })) }, 'wk').total;
    }
    const weeks = [8, 7, 6, 5, 4, 3, 2, 1, 0].map((k) => Math.max(0, now - 7 * k));
    trend = {
      gain: pc.actual(now) - pc.actual(ago),
      planGain: pc.planned(now) - pc.planned(ago),
      finished: tasks.filter((t) => t.status === 'done' && t.actualEnd > weekAgo).length,
      spent: costC ? spentBetween(db, d, weekAgo, d.today) : ((ev.actual(now) - ev.actual(ago)) / 100) * (ev.total > 1 ? ev.total : 0) + grn,
      spark: sparkline(weeks.map((x) => pc.actual(x)), { compare: weeks.map((x) => pc.planned(x)), label: `Progress over the last 8 weeks: ${weeks.map((x) => `${Math.round(pc.actual(x))}%`).join(', ')} (dashed: plan)` }),
    };
  }
  const pts = (n) => `${n >= 0.05 ? '+' : n <= -0.05 ? '−' : '±'}${Math.abs(n).toFixed(1)} pts`;
  const lastLog = todayLog ? null : [...(db.dailyLogs || [])].filter((l) => l.date < d.today).sort((a, b) => b.date.localeCompare(a.date))[0];

  const cards = {};
  cards.hero = () => {
    const cur = d.weather?.current;
    const curLbl = weatherLabel(cur?.code);
    return html`<section class="hero">
      <div class="hero-main">
        ${tasks.length ? html`<div class="hero-ring">${raw(ring(s.progressPct, { size: 112, stroke: 11 }))}<div class="small">complete</div></div>` : ''}
        <div class="hero-text">
          <div class="hero-eyebrow">${icon('mapPin')}${p.location || 'Site'}${p.client ? ` · ${p.client}` : ''}</div>
          <h1>${p.name}</h1>
          <div class="hero-facts">
            <div><span>Started</span><b>${fmtDate(p.startDate, { year: true })}</b></div>
            ${tasks.length ? html`<div><span>Expected handover</span><b>${fmtDate(P ? P.finish.expected : s.forecastFinish, { year: true })}</b></div>
            <div><span>Versus target</span><b class="${vsTarget > 0 ? 'late' : 'ontime'}">${vsTarget > 0 ? `${vsTarget} days late` : 'On time'}</b></div>` : html`<div><span>Items in store</span><b>${db.items.length}</b></div>
            <div><span>Below reorder level</span><b class="${lowItems.length ? 'late' : 'ontime'}">${lowItems.length}</b></div>`}
            <div><span>On site today</span><b>${todayLog ? `${d.logPeople(todayLog)} people` : '—'}${!todayLog && lastLog && diffDays(d.today, lastLog.date) <= 7 ? html`<small> · ${d.logPeople(lastLog)} on ${fmtDate(lastLog.date)}</small>` : ''}</b></div>
          </div>
        </div>
      </div>
      <a class="hero-weather" href="#/weather">
        ${d.weather ? html`${icon(curLbl.icon, 'wx-big')}<div><div class="hero-temp">${Math.round(cur?.temp ?? d.weather.daily[0].tMax)}°C</div><div class="small">${curLbl.label} · ${p.siteLabel?.split(',')[0] || ''}</div><div class="small">${d.weatherRisks.length ? `${new Set(d.weatherRisks.map((r) => r.task.id)).size} task(s) at weather risk` : 'No weather risk to work'}</div></div>` : html`${icon('weather', 'wx-big')}<div class="small">${d.weatherError || 'Loading forecast…'}</div>`}
      </a>
    </section>`;
  };

  // A project with no schedule (e.g. an office store) gets store figures instead of empty schedule tiles.
  const storeTiles = () => {
    const out = db.items.filter((i) => i.onHand <= 0 && i.reorderLevel > 0);
    const openPOs = db.purchaseOrders.filter((p) => ['ordered', 'partially_received'].includes(p.status));
    const from30 = addDays(d.today, -29);
    const issued = db.movements.filter((m) => m.qty < 0 && m.date >= from30 && m.date <= d.today).length;
    return html`<div class="tiles">${[
      tile({ label: 'Items tracked', ic: 'inventory', value: `${db.items.length}`, foot: `${db.items.filter((i) => i.onHand > 0).length} in stock`, href: '#/inventory' }),
      tile({ label: 'Below reorder level', ic: 'alertCircle', value: `${lowItems.length}`, foot: lowItems.length ? 'time to raise an indent' : 'all above reorder level', href: '#/inventory' }),
      tile({ label: 'Out of stock', ic: 'alert', value: `${out.length}`, foot: out.length ? out.slice(0, 2).map((i) => i.name).join(', ') + (out.length > 2 ? '…' : '') : 'nothing has run out', href: '#/inventory' }),
      tile({ label: 'Issued, last 30 days', ic: 'truck', value: `${issued}`, foot: `${plural(openPOs.length, 'open order')}`, href: '#/inventory' }),
    ]}</div>`;
  };
  cards.tiles = () =>
    !tasks.length && db.items.length ? storeTiles() : html`<div class="tiles six">${[
      tile({
        label: 'Overall progress',
        ic: 'overview',
        value: pct(s.progressPct),
        meterValue: s.progressPct,
        spark: trend?.spark,
        foot: `${doneCount} of ${tasks.length} tasks complete${trend ? ` · <span class="delta ${trend.gain + 0.05 < trend.planGain ? 'behind' : 'ahead'}" data-tip="Progress gained in the last 7 days; the plan expected ${pts(trend.planGain)}">${pts(trend.gain)} in 7 days</span>` : ''}`,
        href: '#/schedule',
      }),
      P
        ? tile({
            label: 'Expected handover',
            ic: 'flag',
            value: fmtDate(P.finish.expected, { year: true }),
            foot: String(vsTarget > 0 ? pill('serious', `${vsTarget} days after target`, 'clock') : pill('good', `${-vsTarget} days to spare`, 'check')) + `<span>At current pace · target ${fmtDate(P.finish.target, { year: true })}</span>`,
            href: forecastHref,
          })
        : tile({ label: 'Forecast handover', ic: 'flag', value: tasks.length ? fmtDate(s.forecastFinish, { year: true }) : '—', foot: tasks.length ? `Critical-path forecast · baseline ${fmtDate(s.baselineFinish, { year: true })}` : 'Add tasks to forecast', href: '#/schedule' }),
      tile({
        label: costC ? 'Spent so far' : 'Cost to date (est.)',
        ic: 'coins',
        href: app.canView('cost') ? '#/cost' : undefined,
        value: `${money(spentNow, { compact: true })} <small>of ${money(costTarget, { compact: true })}</small>`,
        meterValue: used,
        foot: `${pct(used)} of budget · ${costC ? 'forecast final cost' : 'estimate at completion'} ${money(costC ? costC.eac : d.estimateAtCompletion, { compact: true })}${trend && trend.spent > 0 ? ` · <span class="delta" data-tip="${costC ? 'Paid out in the last 7 days: diary labour, deliveries received and RA bills' : 'Labour earned on progress plus deliveries received in the last 7 days'}">+${money(trend.spent, { compact: true })} in 7 days</span>` : ''}`,
      }),
      tile({ label: 'Tasks running', ic: 'schedule', value: `${inProg.length}`, foot: `${ready.length} ready to start · ${waiting.length} waiting on prerequisites${trend?.finished ? ` · ${plural(trend.finished, 'task')} finished in 7 days` : ''}`, href: '#/schedule' }),
      tile({
        label: 'Material shortfalls (30 days)',
        ic: 'inventory',
        value: `${shortItems.length}`,
        foot: `${plural(lowItems.length, 'item')} below reorder level · ${plural(dueWeek.length, 'delivery', 'deliveries')} due this week`,
        href: '#/inventory',
      }),
      tile({ label: 'Drawings awaiting review', ic: 'drawings', value: `${forReview.length}`, foot: `${plural(openComments, 'open comment')} · ${plural(changes.length, 'drawing')} with changes requested`, href: '#/drawings' }),
    ]}</div>`;

  // Planned vs actual/forecast cumulative progress (S-curve), sampled weekly.
  cards.scurve = () => (pc ? scurveCard() : '');
  const scurveCard = () => {
    const { planned, actual, now } = pc;
    const endX = Math.max(s.baselineEnd, s.forecastEnd);
    const xs = [];
    for (let x = 0; x <= endX; x += 7) xs.push(x);
    if (xs.at(-1) !== endX) xs.push(endX);
    const dayIso = (x) => fromDays(s.startDay + x);
    const monthTicks = [];
    for (let x = 0; x <= endX; x++) if (dayIso(x).endsWith('-01')) monthTicks.push({ x, label: dateLabel(new Date(`${dayIso(x)}T00:00:00`), { month: 'short' }) });
    const chart = lineChart(
      [
        { name: 'Planned', color: 'var(--series-neutral)', dash: true, points: xs.map((x) => ({ x, y: planned(x) })) },
        { name: 'Actual', color: 'var(--series-1)', area: true, points: xs.filter((x) => x <= now).concat(now).map((x) => ({ x, y: actual(x) })) },
        { name: 'Forecast', color: 'var(--series-1)', dash: true, points: [now, ...xs.filter((x) => x > now)].map((x) => ({ x, y: actual(x) })) },
      ],
      { height: 230, yMax: 100, yFmt: (v) => `${Math.round(v)}%`, xTicks: monthTicks, marker: { x: now, label: 'Today' }, area: true, hitStep: 7, tip: (x) => `${fmtDate(dayIso(x), { year: true })}\nPlanned ${Math.round(planned(x))}%\n${x <= now ? 'Actual' : 'Forecast'} ${Math.round(actual(x))}%` },
    );
    return html`<div class="card"><div class="card-head"><div><h2>Progress — planned vs actual</h2><div class="sub">Cumulative % of work (weighted by duration); hover for dates</div></div>${raw(legend([{ name: 'Planned', color: 'var(--series-neutral)', dash: true }, { name: 'Actual', color: 'var(--series-1)' }, { name: 'Forecast', color: 'var(--series-1)', dash: true }]))}</div><div class="card-body">${raw(chart)}</div></div>`;
  };

  // Crew hours, last 21 days of the site diary.
  cards.crew = () => {
    const now = s.nowOffset;
    const bars = [];
    for (let i = 20; i >= 0; i--) {
      const date = fromDays(s.startDay + now - i);
      const l = d.logByDate.get(date);
      bars.push({ label: new Date(`${date}T00:00:00`).getDate(), value: l ? d.logHours(l) : 0, color: l && ['rain', 'heavy_rain'].includes(l.weather.condition) ? 'var(--series-2)' : 'var(--series-1)', tip: l ? `${fmtDate(date)}: ${d.logPeople(l)} people, ${d.logHours(l)} h, ${money(d.logCost(l))}` : `${fmtDate(date)}: no diary` });
    }
    if (!tasks.length && !bars.some((b) => b.value)) return '';
    return html`<div class="card"><div class="card-head"><div><h2>Crew hours — 3 weeks</h2><div class="sub">From the site diary</div></div><a href="#/diary" class="small">Diary</a></div><div class="card-body">${raw(barChart(bars, { height: 150, labelEvery: 3, yFmt: (v) => `${Math.round(v)}` }))}</div></div>`;
  };

  cards.weather = () => (d.weather ? html`<div class="card"><div class="card-head"><h2>Next 7 days</h2><a href="#/weather" class="small">Weather</a></div><div class="card-body">${forecastStrip(app, 8, true)}</div></div>` : '');
  cards.today = () => todayCard(app);
  cards.stock = () => (SECTIONS.find((x) => x.id === 'stock').avail(app) ? stockCard(app) : '');
  cards.lookahead = () => (tasks.length ? lookaheadCard(app) : '');

  cards.phases = () => {
    const rows = d.byPhase.filter((x) => x.tasks.length).map(({ phase }) => {
      const st = d.phaseStats[phase.id];
      return html`<div class="phase-row">
        <div class="name">${phase.name}<small>${st.done}/${st.count} done · ${fmtDate(st.start)} – ${fmtDate(st.finish)}</small></div>
        ${meter(st.progress, { cls: st.progress >= 100 ? 'good' : '' })}
        <div class="num small ink2">${pct(st.progress)}</div>
      </div>`;
    });
    if (!rows.length && !tasks.length) return '';
    return html`<div class="card"><div class="card-head"><h2>Phase progress</h2><span class="sub">weighted by duration</span></div><div class="card-body">${rows.length ? rows : html`<div class="empty">No tasks yet.</div>`}</div></div>`;
  };

  const taskRow = (t, extra = '') => {
    const n = node(t);
    return html`<div class="list-item click" data-action="open" data-type="task" data-id="${t.id}">
      <span class="mono muted">${t.no}</span>
      <div class="grow"><div class="title">${t.name}</div><div class="meta">${fmtDate(n.start)} – ${fmtDate(n.finish)} · ${n.critical ? 'on critical path' : `${n.float} working days float`}${raw(extra)}</div></div>
      ${taskPill(n.state)}
    </div>`;
  };
  cards.active = () => {
    if (!tasks.length) return '';
    const active = [...inProg, ...ready, ...tasks.filter((t) => t.status === 'on_hold')].sort((a, b) => node(a).fES - node(b).fES);
    const soon = waiting
      .filter((t) => node(t).blockedBy.every((b) => d.tasks.get(b).status === 'in_progress'))
      .sort((a, b) => node(a).fES - node(b).fES)
      .slice(0, 4);
    return html`<div class="card">
      <div class="card-head"><h2>Running & ready to start</h2><a href="#/schedule" class="small">Open schedule</a></div>
      <div class="card-body"><div class="list">${active.length ? active.map((t) => taskRow(t)) : html`<div class="empty">Nothing running or ready right now.</div>`}</div>
      ${soon.length ? html`<h3 class="small muted" style="margin:14px 0 2px">Unlocks when current work finishes</h3><div class="list">${soon.map((t) => taskRow(t, ` · waiting on ${node(t).blockedBy.map((b) => d.tasks.get(b).no).join(', ')}`))}</div>` : ''}
      </div>
    </div>`;
  };
  cards.critical = () => {
    if (!tasks.length) return '';
    const critical = tasks
      .filter((t) => node(t).critical && t.status !== 'done')
      .sort((a, b) => node(a).fES - node(b).fES)
      .slice(0, 7);
    return html`<div class="card">
      <div class="card-head"><h2>Critical path — next up</h2><span class="sub">a day lost here delays handover</span></div>
      <div class="card-body"><div class="list">${critical.length ? critical.map((t) => taskRow(t)) : html`<div class="empty">No critical tasks remaining.</div>`}</div></div>
    </div>`;
  };

  cards.alerts = () => {
    const u = app.ui.overview;
    const manager = app.can('manage');
    const cats = ATT_CATS.map(([k, l]) => [k, l, alerts.filter((a) => a.cat === k).length]).filter(([, , n]) => n);
    // Only managers see everyone's action items, so only they can tell what nobody is handling yet.
    const cat = cats.some(([k]) => k === u.attCat) || (u.attCat === 'open' && manager) ? u.attCat : '';
    const unowned = (a) => !!a.todo && !a.handlers.length;
    const list = alerts.filter((a) => (cat === 'open' ? unowned(a) : !cat || a.cat === cat));
    const LIMIT = 12;
    const shown = u.attAll ? list : list.slice(0, LIMIT);
    const seg = (k, l, n) => html`<button class="${cat === k ? 'on' : ''}" data-action="ui-set" data-key="overview.attCat" data-value="${k}">${l} <span class="count">${n}</span></button>`;
    const handler = (a) => {
      const x = a.handlers[0];
      const late = d.actionOverdue(x);
      return html`<button type="button" class="att-who ${late ? 'late' : ''}" data-action="open" data-type="action" data-id="${x.id}" data-tip="${x.no}: ${x.title}${a.handlers.length > 1 ? `\n+ ${plural(a.handlers.length - 1, 'more action item')}` : ''}">${avatar(app.userName(x.assigneeId))}<span><b>${app.userName(x.assigneeId).split(/\s+/)[0]}</b> ${late ? 'overdue' : `by ${fmtDate(x.dueDate)}`}</span></button>`;
    };
    const row = (a) => html`<div class="list-item att-item">
      ${pill(a.kind, a.label, a.ic)}
      <div class="grow" ${raw(a.action)}><div class="title">${a.text}</div><div class="meta">${a.meta}</div></div>
      ${a.handlers.length ? handler(a) : manager && a.todo ? html`<button type="button" class="btn sm att-assign" data-action="att-assign" data-key="${attKey(a)}" data-tip="Give this to someone as an action item, linked to it">${icon('user')}Assign</button>` : ''}
    </div>`;
    const openCount = alerts.filter(unowned).length;
    return html`<div class="card" id="overview-alerts" tabindex="-1">
      <div class="card-head"><h2>Needs attention</h2><span class="badge ${alerts.length ? 'alert' : ''}">${alerts.length}</span></div>
      <div class="card-body">
        ${alerts.length > 4 && cats.length > 1 ? html`<div class="seg att-filter" aria-label="Show">${seg('', 'All', alerts.length)}${cats.map(([k, l, n]) => seg(k, l, n))}${manager && openCount && openCount < alerts.length ? seg('open', 'Nobody on it', openCount) : ''}</div>` : ''}
        <div class="list">${list.length
          ? html`${shown.map(row)}`
          : alerts.length
            ? html`<div class="empty">Nothing in this area.</div>`
            : html`<div class="empty"><b>All clear</b>No overdue work, shortfalls or pending reviews.</div>`}</div>
        ${list.length > LIMIT ? html`<button type="button" class="btn sm ghost att-more" data-action="ui-set" data-key="overview.attAll" data-value="${u.attAll ? '' : '1'}">${icon(u.attAll ? 'chevronUp' : 'chevronDown')}${u.attAll ? 'Show the first 12' : `Show all ${list.length} (${list.length - LIMIT} more, less urgent)`}</button>` : ''}
      </div>
    </div>`;
  };

  cards.deliveries = () => html`<div class="card">
    <div class="card-head"><h2>Deliveries due</h2><a href="#/purchasing" class="small">All orders</a></div>
    <div class="card-body"><div class="list">${openPOs.length
      ? openPOs.slice(0, 6).map((po) => html`<div class="list-item click" data-action="open" data-type="po" data-id="${po.id}"><span class="mono muted">${po.no}</span><div class="grow"><div class="title">${d.vendors.get(po.vendorId)?.name}</div><div class="meta">${fmtDate(po.expectedDate)} · ${relDay(po.expectedDate)} · ${money(d.poTotal(po))}</div></div>${d.poLate(po) ? pill('serious', 'Late', 'clock') : poPill(po.status)}</div>`)
      : html`<div class="empty">No open orders.</div>`}</div></div>
  </div>`;

  // Money: spent, on order, due soon and where the final cost is heading (from the Cost & budget page).
  cards.money = () => {
    if (!SECTIONS.find((x) => x.id === 'money').avail(app) || !tasks.length) return '';
    const C = costC || costReport(db, d);
    const due = paymentsDue(db, d);
    const late = due.rows.filter((r) => r.overdue).length;
    const F = cashForecast(db, d, C);
    const mc = (n) => money(n, { compact: true });
    return html`<div class="card">
      <div class="card-head"><h2>Money</h2><a href="#/cost" class="small">Cost & budget</a></div>
      <div class="card-body money-card">
        <div class="mc-row"><span>Spent so far</span><b>${mc(C.spent.total)}</b><small>${pct(C.target ? (C.spent.total / C.target) * 100 : 0)} of ${mc(C.target)}</small></div>
        ${meter(C.target ? (C.spent.total / C.target) * 100 : 0, { cls: C.spent.total > C.target ? 'bad' : '' })}
        <div class="mc-row"><span>On order</span><b>${mc(C.committed.total)}</b><small>orders and subcontract balances</small></div>
        <div class="mc-row click" data-action="go" data-href="#/cost" role="link" tabindex="0"><span>Due in 30 days</span><b>${mc(due.total)}</b><small>${due.rows.length ? `${plural(due.rows.length, 'payment')}${late ? ` · ${late} late deliver${late === 1 ? 'y' : 'ies'}` : ''}` : 'nothing due'}</small></div>
        <div class="mc-row click" data-action="go" data-href="#/cost" role="link" tabindex="0"><span>Needed in the next 3 months</span><b>${mc(F.next3)}</b><small>${F.total > 0.5 ? `${mc(F.total)} more to finish${F.peak && F.months.length > 1 ? ` · most in ${dateLabel(new Date(`${F.peak.key}-01T00:00:00`), { month: 'short', year: 'numeric' })}` : ''}` : 'nothing more to pay for'}</small></div>
        <div class="mc-row"><span>Forecast final cost</span><b>${mc(C.eac)}</b>${!C.target ? pill('neutral', 'no budget set', 'info') : C.vac >= 0 ? pill('good', `${mc(C.vac)} under budget`, 'check') : pill('critical', `${mc(-C.vac)} over budget`, 'alert')}</div>
        <p class="small muted" style="margin:8px 0 0">Work done is worth ${mc(C.ev)} and cost ${mc(C.used.total)}${C.missing.length ? ` · ${plural(C.missing.length, 'task')} with no cost recorded counted at budget` : ''}.</p>
      </div>
    </div>`;
  };

  cards.activity = () => html`<div class="card">
    <div class="card-head"><h2>Recent activity</h2><a href="#/admin" class="small" data-action="go" data-href="#/admin" data-tab="activity">View all</a></div>
    <div class="card-body">${db.activity.slice(0, 8).map((a) => html`<div class="activity-item"><span class="avatar">${initialsOf(app.userName(a.userId))}</span><div><b>${app.userName(a.userId)}</b> ${a.text}<div class="when">${timeAgo(a.at)}</div></div></div>`)}</div>
  </div>`;

  // Only the cards this person shows are built (a hidden card costs nothing).
  const col = (c) => layout.order.filter((id) => on(id) && SECTIONS.find((x) => x.id === id).col === c).map((id) => cards[id]()).filter((x) => String(x));
  const top = col('top');
  const main = col('main');
  const side = col('side');

  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const firstName = (app.user?.name || '').split(/\s+/)[0];
  const urgent = alerts.filter((a) => a.kind === 'critical' || a.kind === 'serious').length;
  const hiddenCount = SECTIONS.filter((x) => layout.hidden.has(x.id)).length;

  return html`
    <div class="greet">
      <div>
        <h2>${hello}${firstName ? `, ${firstName}` : ''}</h2>
        <p>${dateLabel(new Date(`${d.today}T00:00:00`), { weekday: 'long', day: 'numeric', month: 'long' })} · ${alerts.length ? html`<a href="#/overview" data-action="scroll-alerts">${plural(alerts.length, 'thing')} need${alerts.length === 1 ? 's' : ''} attention${urgent ? ` (${urgent} urgent)` : ''}</a>` : 'Nothing needs your attention right now'}</p>
      </div>
      <div class="greet-actions">
        <a class="btn" href="#/mywork">${icon('task')}My day</a>
        ${app.canView('diary') ? html`<a class="btn" href="#/diary">${icon('diary')}${todayLog ? "Today's diary" : 'Write today’s diary'}</a>` : ''}
        ${!app.scoped && tasks.length ? html`<button type="button" class="btn" data-action="ov-report">${icon('report')}Progress report</button>` : ''}
        <button type="button" class="btn ghost icon-text" data-action="ov-customise" aria-label="Customise this page${hiddenCount ? ` (${hiddenCount} hidden)` : ''}" data-tip="Choose which cards to show and their order">${icon('sliders')}<span class="hide-sm">Customise</span>${hiddenCount ? html`<span class="count">${hiddenCount} hidden</span>` : ''}</button>
      </div>
    </div>
    ${top}
    ${main.length || side.length
      ? html`<div class="ov-cols ${main.length && side.length ? '' : 'single'}">
          ${main.length ? html`<div class="stack">${main}</div>` : ''}
          ${side.length ? html`<div class="stack">${side}</div>` : ''}
        </div>`
      : ''}
    ${!top.length && !main.length && !side.length ? html`<div class="card"><div class="empty"><b>All cards are hidden</b>Use Customise to choose what this page shows.</div></div>` : ''}`;
}

/** Customise: tick the cards to show and move them up or down within their part of the page. */
function customise(app) {
  const layout = overviewLayout(app);
  const group = (c, label) => {
    const ids = layout.order.filter((id) => {
      const sec = SECTIONS.find((x) => x.id === id);
      return sec.col === c && (!sec.avail || sec.avail(app));
    });
    return html`<fieldset class="ov-group"><legend>${label}</legend><ol class="ov-list" data-col="${c}">${ids.map((id) => {
      const sec = SECTIONS.find((x) => x.id === id);
      return html`<li data-sec="${id}">
        <label class="checkbox"><input type="checkbox" name="show" value="${id}" ${raw(layout.hidden.has(id) ? '' : 'checked')}><span>${sec.label}${sec.hint ? html`<small>${sec.hint}</small>` : ''}</span></label>
        <span class="ov-move"><button type="button" class="btn sm ghost icon" data-ov-move="-1" aria-label="Move ${sec.label} up">${icon('chevronUp')}</button><button type="button" class="btn sm ghost icon" data-ov-move="1" aria-label="Move ${sec.label} down">${icon('chevronDown')}</button></span>
      </li>`;
    })}</ol></fieldset>`;
  };
  app.modal({
    title: 'Customise the overview',
    body: String(html`<p class="small muted" style="margin:0 0 10px">Untick cards you don’t need and use the arrows to change their order. This is saved for you on this device.</p>
      <div class="ov-groups">${COLS.map(([c, l]) => group(c, l))}</div>`),
    submitLabel: 'Save',
    extraButtons: String(html`<button type="submit" class="btn ghost" value="reset" style="margin-right:auto">Reset to default</button>`),
    onMount(form) {
      form.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-ov-move]');
        if (!b) return;
        const li = b.closest('li');
        const dir = Number(b.dataset.ovMove);
        const sib = dir < 0 ? li.previousElementSibling : li.nextElementSibling;
        if (!sib) return;
        if (dir < 0) sib.before(li);
        else sib.after(li);
        b.focus();
      });
    },
    onSubmit(form, data, submitter) {
      if (submitter === 'reset') {
        saveLayout(app, null);
        app.toast('Overview reset to the standard layout.');
      } else {
        const order = [...form.querySelectorAll('[data-sec]')].map((li) => li.dataset.sec);
        const hidden = [...form.querySelectorAll('input[name="show"]')].filter((x) => !x.checked).map((x) => x.value);
        if (!saveLayout(app, { order, hidden })) throw new Error('This browser isn’t letting the page save settings (private window?), so the layout can’t be kept.');
        app.toast('Overview layout saved on this device.');
      }
      setTimeout(() => app.render());
    },
  });
}

function initialsOf(name) {
  return String(name)
    .split(/\s+/)
    .map((x) => x[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

function addDaysIso(iso, n) {
  const dt = new Date(`${iso}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

export default {
  id: 'overview',
  label: 'Overview',
  icon: 'overview',
  defaults: { attCat: '', attAll: '' },
  render,
  actions: {
    go: (app, el) => {
      if (el.dataset.tab) app.ui.admin.tab = el.dataset.tab;
      app.go(el.dataset.href);
    },
    'scroll-alerts': (app) => {
      let card = document.getElementById('overview-alerts');
      if (!card) {
        // The card is hidden on this person's overview: show it again so the link has somewhere to go.
        const layout = overviewLayout(app);
        layout.hidden.delete('alerts');
        saveLayout(app, { order: layout.order, hidden: [...layout.hidden] });
        app.render();
        card = document.getElementById('overview-alerts');
      }
      card?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      card?.focus({ preventScroll: true });
    },
    'ov-customise': (app) => customise(app),
    // Give an issue to someone as an action item linked to the record, with a suggested title, person and date.
    'att-assign': (app, el) => {
      const a = attentionList(app).find((x) => attKey(x) === el.dataset.key);
      if (!a?.todo) return;
      const due = a.due && a.due >= app.d.today ? a.due : addDaysIso(app.d.today, a.kind === 'critical' ? 1 : 2);
      const who = a.who && app.d.activeUsers.some((u) => u.id === a.who) ? a.who : undefined;
      actionForm(app, null, { title: a.todo, ref: a.ref, assigneeId: who, dueDate: due, priority: a.kind === 'critical' ? 'urgent' : a.kind === 'serious' ? 'high' : 'normal', stay: true });
    },
    'ov-report': (app) => openProgressReport(app),
    'la-open': (app, el) => {
      app.ui.schedule.mode = 'lookahead';
      app.ui.schedule.laFilter = el.dataset.filter || '';
      app.go('#/schedule');
    },
  },
};
