import { html, raw, esc, icon, pill, taskPill, woPill, revPill, progressCell, money, fmtDate, relDay, qty, plural, field, input, select, textarea, checklist, collectLines, asArray, emptyState, TASK_STATE, dateLabel, avatar, withOrig, actionPill } from '../ui.js';
import { linkify, linksSection } from '../links.js';
import { photoSection } from '../photos.js';
import { drawerLayout } from '../app.js';
import { downstreamOf, toDays, fromDays, diffDays } from '../schedule.js';
import { WEATHER_TYPES } from '../weather.js';
import { qcSection, qcPill } from './quality.js';
import { floorsView, floorDrawers, floorActions, locationLabel, locationOptions, locationList } from './floors.js';
import { gateSection, gatePill, gatesOf, startWithGates } from './gates.js';
import { GATE_SHORT } from '../gates.js';
import { lookahead, lookaheadDays, lookaheadPrint, LA_STATE, LA_PRINT_CSS } from '../lookahead.js';
import { printDoc } from '../ui.js';

const QC_OPEN = ['awaiting_inspection', 'awaiting_repair', 'awaiting_recheck'];
/** A QC pill for a finished task that hasn't passed QC yet, else ''. */
const qcOpenPill = (app, t) => {
  const q = app.d.qc.get(t.id);
  return q && QC_OPEN.includes(q.state) ? qcPill(q.state) : '';
};

const STATE_FILTERS = [
  ['all', 'All'],
  ['active', 'Running & ready'],
  ['blocked', 'Waiting'],
  ['done', 'Done'],
  ['overdue', 'Overdue'],
  ['critical', 'Critical path'],
];

function matches(app, t) {
  return baseMatch(app, t) && stateMatch(app.ui.schedule.state, t, app.d.sched.byId[t.id]);
}
/** The page's filters (phase, location, owner, search) without the status buttons. */
function baseMatch(app, t) {
  const u = app.ui.schedule;
  if (u.phase && t.phaseId !== u.phase) return false;
  if (u.location === 'none' && t.locationId) return false;
  if (u.location && u.location !== 'none' && t.locationId !== u.location) return false;
  if (u.owner === 'me' && t.ownerId !== app.user?.id) return false;
  if (u.owner === 'none' && t.ownerId) return false;
  if (u.owner && !['me', 'none'].includes(u.owner) && t.ownerId !== u.owner) return false;
  const q = (u.q || '').trim().toLowerCase();
  return !q || `${t.no} ${t.name}`.toLowerCase().includes(q);
}
function stateMatch(state, t, n) {
  switch (state) {
    case 'active':
      return ['in_progress', 'ready', 'on_hold'].includes(n.state);
    case 'blocked':
      return n.state === 'blocked';
    case 'done':
      return t.status === 'done';
    case 'overdue':
      return n.overdue;
    case 'critical':
      return n.critical;
    default:
      return true;
  }
}

function prereqChips(app, t) {
  const ids = t.prerequisites || [];
  if (!ids.length) return html`<span class="muted small">None</span>`;
  const shown = ids.slice(0, 3).map((id) => {
    const p = app.d.tasks.get(id);
    if (!p) return '';
    const done = p.status === 'done';
    return html`<span class="chip ${done ? 'done' : 'wait'}" data-action="open" data-type="task" data-id="${p.id}" data-tip="${p.no} ${p.name}\n${done ? 'Finished' : 'Not finished yet'}">${icon(done ? 'check' : 'lock')}${p.no}</span>`;
  });
  return html`<div class="chips">${shown}${ids.length > 3 ? html`<span class="chip" data-tip="${ids.slice(3).map((id) => app.d.tasks.get(id)?.no).join(', ')}">+${ids.length - 3}</span>` : ''}</div>`;
}

function listView(app) {
  const { d } = app;
  const s = d.sched;
  const groups = d.byPhase
    .map(({ phase, tasks }) => ({ phase, tasks: tasks.filter((t) => matches(app, t)) }))
    .filter((g) => g.tasks.length);
  if (!groups.length) return html`<div class="card">${emptyState('No tasks match these filters.', app.db.tasks.length ? '' : 'Add your first task to start planning.')}</div>`;
  const pick = app.can('schedule');
  const sel = new Set(app.ui.schedule.sel || []);
  const shown = groups.flatMap((g) => g.tasks.map((t) => t.id));
  const allOn = shown.length && shown.every((id) => sel.has(id));
  // Big projects: finished phases start folded, and long phases show their first rows until asked for the rest.
  // A search shows everything that matches.
  const u = app.ui.schedule;
  const big = app.db.tasks.length > 150;
  const searching = !!(u.q || '').trim();
  const fold = u.fold || {};
  const folded = (g) => (g.phase.id in fold ? fold[g.phase.id] : big && g.tasks.every((t) => t.status === 'done'));
  const LIMIT = 40;
  const rowsOf = (g) => (folded(g) ? [] : searching || (u.more || []).includes(g.phase.id) ? g.tasks : g.tasks.slice(0, LIMIT));
  const selCell = (t) => (pick ? html`<td class="sel-cell"><input type="checkbox" ${raw(sel.has(t.id) ? 'checked' : '')} data-action="task-sel" data-id="${t.id}" aria-label="Select ${t.no}"></td>` : '');
  return html`${pick ? bulkBar(app, sel) : ''}<div class="card flush"><div class="table-wrap"><table class="t">
    <thead><tr>${pick ? html`<th class="sel-cell"><input type="checkbox" ${raw(allOn ? 'checked' : '')} data-action="task-sel-all" aria-label="Select all ${shown.length} shown"></th>` : ''}<th>No.</th><th>Task</th><th>Owner</th><th>Prerequisites</th><th class="num">Days</th><th>Start</th><th>Finish</th><th class="num">Float</th><th>Status</th><th>Progress</th></tr></thead>
    <tbody>${groups.map(
      (g) => {
      const { phase, tasks } = g;
      const rows = rowsOf(g);
      const isFolded = folded(g);
      const done = tasks.filter((t) => t.status === 'done').length;
      return html`<tr class="group"><td colspan="${pick ? 11 : 10}"><button type="button" class="phase-fold" data-action="sch-fold" data-id="${phase.id}" data-open="${isFolded ? '1' : ''}" aria-expanded="${isFolded ? 'false' : 'true'}">${icon('chevronDown', isFolded ? 'folded' : '')}${phase.code} · ${phase.name} <span class="muted">(${tasks.length}${done ? ` · ${done} done` : ''})</span></button></td></tr>
      ${rows.map((t) => {
        const n = s.byId[t.id];
        return html`<tr class="click ${sel.has(t.id) ? 'selected' : ''}" data-action="open" data-type="task" data-id="${t.id}">
          ${selCell(t)}<td class="mono">${t.no}</td>
          <td class="title"><b>${t.name}</b>${t.notes ? html`<span class="sub">${t.notes.length > 80 ? `${t.notes.slice(0, 80)}…` : t.notes}</span>` : ''}${n.lagUntil ? html`<span class="sub">${icon('clock')} waiting until ${fmtDate(n.lagUntil)} (${t.lag}-day wait)</span>` : ''}</td>
          <td>${t.ownerId ? html`<span data-tip="${app.userName(t.ownerId)}">${avatar(app.userName(t.ownerId))}</span>` : t.status !== 'done' ? html`<span class="muted small">—</span>` : ''}</td>
          <td>${prereqChips(app, t)}</td>
          <td class="num">${n.duration}</td>
          <td class="nowrap">${fmtDate(n.start)}${n.start !== n.baselineStart ? html`<span class="sub">plan ${fmtDate(n.baselineStart)}</span>` : ''}</td>
          <td class="nowrap">${fmtDate(n.finish)}${n.slip > 0 && t.status !== 'done' ? html`<span class="sub">+${n.slip}d vs plan</span>` : ''}</td>
          <td class="num">${t.status === 'done' ? html`<span class="muted">—</span>` : n.critical ? html`<span data-tip="Zero float: any delay moves handover">${icon('diamond')} 0</span>` : `${n.float}d`}</td>
          <td><div class="chips">${taskPill(n.state)}${n.state === 'ready' || gatesOf(app, t)?.gates.some((x) => x.late) ? gatePill(app, t) : ''}${qcOpenPill(app, t)}${n.overdue ? pill('serious', 'Overdue', 'clock') : ''}${app.d.risksForTask(t.id).length ? html`<span class="pill warning" data-tip="${app.d.risksForTask(t.id).map((r) => `${fmtDate(r.date)}: ${r.reason}`).join('\n')}">${icon('weather')}Weather</span>` : ''}</div></td>
          <td>${progressCell(n.progress)}</td>
        </tr>`;
      })}
      ${!isFolded && rows.length < tasks.length ? html`<tr class="more-row"><td colspan="${pick ? 11 : 10}"><button type="button" class="btn sm ghost" data-action="sch-more" data-id="${phase.id}">${icon('chevronDown')}Show all ${tasks.length} tasks in ${phase.name} (${tasks.length - rows.length} more)</button></td></tr>` : ''}`;
      },
    )}</tbody></table></div></div>`;
}

// ---------------------------------------------------------------------------------------
// Look-ahead: the next few weeks' work and what each task still needs before it can start.

const LA_FILTERS = [
  ['', 'All'],
  ['attention', 'Needs action'],
  ['waiting', 'Waiting'],
  ['ready', 'Ready'],
  ['running', 'Running'],
];
const laMatch = (f, r) => !f || (f === 'attention' ? r.state === 'late' || r.state === 'action' : f === 'waiting' ? r.state === 'waiting' || r.state === 'hold' : r.state === f);
const NEED_ICON = { prereq: 'lock', drawing: 'drawings', materials: 'inventory', workOrder: 'workorders' };

function lookaheadRows(app) {
  const u = app.ui.schedule;
  const L = lookahead(app.db, app.d, { days: Number(u.laWeeks || 3) * 7 });
  const base = L.rows.filter((r) => baseMatch(app, r.t));
  return { L, base, rows: base.filter((r) => laMatch(u.laFilter, r)) };
}

function lookaheadView(app) {
  const { d } = app;
  const u = app.ui.schedule;
  const { L, base, rows } = lookaheadRows(app);
  const days = lookaheadDays(d, L.from, L.days);
  const n = L.days;
  const at = (i) => ((i / n) * 100).toFixed(3);
  // Track behind each bar: non-working days shaded, a line at the start of each week.
  const stops = [];
  days.forEach((x, i) => {
    if (!x.working) stops.push(`transparent ${at(i)}%`, `var(--la-off) ${at(i)}%`, `var(--la-off) ${at(i + 1)}%`, `transparent ${at(i + 1)}%`);
  });
  const track = stops.length ? `linear-gradient(90deg, ${stops.join(', ')})` : 'none';
  const weeks = [];
  for (let i = 0; i < n; i += 7) weeks.push(i);
  const counts = { '': base.length, attention: 0, waiting: 0, ready: 0, running: 0 };
  for (const r of base) for (const [k] of LA_FILTERS.slice(1)) if (laMatch(k, r)) counts[k] += 1;
  const needPill = (x) => {
    const kind = x.key === 'prereq' ? 'neutral' : x.late ? 'serious' : x.state === 'todo' ? 'warning' : 'info';
    const name = `${x.short[0].toUpperCase()}${x.short.slice(1)}`;
    const label = x.key === 'prereq' ? `After ${x.short}` : x.actBy ? `${name} by ${fmtDate(x.actBy)}` : x.state === 'in_hand' ? `${name} ${x.key === 'drawing' ? 'under review' : 'on order'}` : name;
    return html`<span class="pill ${kind}" data-tip="${x.text}${x.key !== 'prereq' ? `\n${x.late ? 'Late — should have been arranged already' : x.state === 'todo' ? 'Not arranged yet' : 'On its way (ordered / under review)'}` : ''}">${icon(NEED_ICON[x.key])}${label}</span>`;
  };
  const body = rows.map((r) => {
    const t = r.t;
    const a = Math.max(0, days.findIndex((x) => x.iso >= r.n.start));
    let b = days.findIndex((x) => x.iso > r.n.finish);
    if (b < 0) b = n;
    const startsBefore = r.n.start < L.from;
    const endsAfter = r.n.finish > L.to;
    const flags = [
      r.flags.weather.length ? html`<span class="pill warning" data-tip="${r.flags.weather.map((w) => `${fmtDate(w.date)}: ${w.reason}`).join('\n')}">${icon('weather')}Weather</span>` : '',
      r.flags.noOwner ? html`<span class="pill neutral" data-tip="Nobody owns this task yet">${icon('user')}No owner</span>` : '',
    ];
    const after = r.needs.filter((x) => x.key === 'prereq');
    const needs = r.state === 'running' ? [] : [after.length ? html`<span class="pill neutral" data-tip="${after.map((x) => x.text).join('\n')}">${icon('lock')}After ${after.map((x) => x.short).join(', ')}</span>` : '', ...r.needs.filter((x) => x.key !== 'prereq').map(needPill)];
    const tip = `${fmtDate(r.n.start)} – ${fmtDate(r.n.finish)}${r.state === 'running' ? ` · ${Math.round(r.n.progress)}% done` : ''}${r.flags.slow.length ? `\nRuns through ${r.flags.slow.join(', ')} (less output a day)` : ''}`;
    return html`<tr class="click" data-action="open" data-type="task" data-id="${t.id}">
      <td class="mono">${t.no}</td>
      <td class="title"><b>${t.name}</b>${r.flags.critical ? html` <span data-tip="On the critical path">${icon('diamond')}</span>` : ''}<span class="sub">${d.phases.get(t.phaseId)?.name || ''}</span></td>
      <td>${t.ownerId ? html`<span data-tip="${app.userName(t.ownerId)}">${avatar(app.userName(t.ownerId))}</span>` : html`<span class="muted small">—</span>`}</td>
      <td class="nowrap">${fmtDate(r.n.start)}${t.status === 'not_started' ? html`<span class="sub">${relDay(r.n.start)}</span>` : ''}</td>
      <td class="nowrap">${fmtDate(r.n.finish)}${r.flags.overdue ? html`<span class="sub late-txt">overdue</span>` : ''}</td>
      <td class="la-cell"><div class="la-track" style="background:${track}"><span class="la-bar ${r.state} ${startsBefore ? 'cut-l' : ''} ${endsAfter ? 'cut-r' : ''}" style="left:${at(a)}%;width:${(((b - a) / n) * 100).toFixed(3)}%" data-tip="${tip}">${r.state === 'running' ? html`<i style="width:${Math.round(r.n.progress)}%"></i>` : ''}</span></div></td>
      <td class="la-ready"><div class="chips">${pill(...LA_STATE[r.state])}${needs}${flags}</div></td>
    </tr>`;
  });
  const need = base.filter((r) => r.state === 'late' || r.state === 'action');
  return html`<div class="toolbar"><div class="seg">${LA_FILTERS.map(([k, l]) => html`<button class="${(u.laFilter || '') === k ? 'on' : ''}" data-action="ui-set" data-key="schedule.laFilter" data-value="${k}">${l} <span class="count ${k === 'attention' && counts[k] ? 'alert' : ''}">${counts[k]}</span></button>`)}</div></div>
    <div class="notice ${need.length ? 'warn' : 'good'} la-note">${icon(need.length ? 'alertCircle' : 'checkCircle')}<div>${base.length
      ? html`<b>${plural(base.length, 'task')}</b> running or due to start between ${fmtDate(L.from)} and ${fmtDate(L.to, { year: true })}. ${need.length ? html`<b>${plural(need.length, 'task needs', 'tasks need')}</b> someone to arrange a drawing, materials or a work order${L.counts.late ? html` — <b>${L.counts.late} already late</b>` : ''}. Bring this to the weekly site meeting.` : 'Everything starting in this window has its drawings, materials and work orders arranged.'}`
      : 'Nothing is running or due to start in this window.'}</div></div>
    ${rows.length
      ? html`<div class="card flush"><div class="table-wrap"><table class="t la-table">
        <thead><tr><th>No.</th><th>Task</th><th>Owner</th><th>Start</th><th>Finish</th><th class="la-head" style="min-width:${Math.max(260, weeks.length * 72)}px"><div class="la-scale">${weeks.map((i) => html`<span style="left:${at(i)}%" data-tip="${i === 0 ? 'From' : 'Week from'} ${fmtDate(days[i].iso, { year: true })}">${fmtDate(days[i].iso)}</span>`)}</div></th><th>Readiness</th></tr></thead>
        <tbody>${body}</tbody></table></div></div>`
      : html`<div class="card">${emptyState('No tasks match.', 'Try another filter or a longer window.', 'schedule')}</div>`}`;
}

/** Actions on the ticked tasks: copy to floors, change several at once, delete. */
function bulkBar(app, sel) {
  if (!sel.size) return html`<div class="small muted" style="margin:-4px 0 10px">${icon('info')} Tick tasks to copy them to other floors or change them together. Filter by a location and tick the top box to take a whole floor.</div>`;
  return html`<div class="bulk-bar" role="region" aria-label="Selected tasks">
    <b>${plural(sel.size, 'task')} selected</b>
    <button class="btn sm primary" data-action="task-dup">${icon('layers')}Copy to floors…</button>
    <button class="btn sm" data-action="task-bulk">${icon('edit')}Change…</button>
    <button class="btn sm ghost danger" data-action="task-bulk-delete">${icon('trash')}Delete</button>
    <span class="spacer"></span>
    <button class="btn sm ghost" data-action="task-sel-clear">Clear</button>
  </div>`;
}

/** Copy tasks onto other floors (or in place), keeping their links. */
export function duplicateForm(app, ids) {
  const { d } = app;
  const tasks = ids.map((id) => d.tasks.get(id)).filter((t) => t && !t.ctx);
  if (!tasks.length) return;
  const locs = locationList(app);
  const from = [...new Set(tasks.map((t) => t.locationId).filter(Boolean))];
  const blocks = [...new Set(locs.map((l) => l.block))];
  const groups = blocks.map((b) => ({ label: b || 'No block', items: locs.filter((l) => l.block === b).map((l) => ({ value: l.id, label: l.name, meta: from.includes(l.id) ? 'copying from here' : app.db.tasks.some((t) => t.locationId === l.id) ? `${app.db.tasks.filter((t) => t.locationId === l.id).length} tasks` : '' })) }));
  const body = html`<p class="ink2" style="margin-top:0">${tasks.length === 1 ? html`Copy <b>${tasks[0].no} ${tasks[0].name}</b>` : html`Copy <b>${plural(tasks.length, 'task')}</b> (${tasks.slice(0, 6).map((t) => t.no).join(', ')}${tasks.length > 6 ? '…' : ''})`}. Each copy gets its own number, the same phase, duration, wait, QC, gates${tasks.some((t) => t.materials.length) ? ' and materials' : ''}.</p>
  <div class="form">
    <div class="field full"><label>Onto these floors</label>${locs.length ? checklist('locationIds', groups, { placeholder: 'Filter floors…' }) : html`<div class="muted small">No floors yet — add them under Schedule → Floors. Without floors, one copy is made in place.</div>`}<span class="hint">Leave all unticked to make one copy in place.</span></div>
    ${field('Prerequisites', select('prereqs', [{ value: 'floor', label: 'Match on each floor (recommended)' }, { value: 'same', label: 'Keep exactly the same' }, { value: 'none', label: 'None — I’ll set them' }], 'floor'), { full: true, hint: 'Links between the copied tasks are always kept on each floor. “Match” points other prerequisites on the same floor at that floor’s matching activity; ones elsewhere (e.g. the structure) stay as they are.' })}
    <div class="field full"><label class="checkbox"><input type="checkbox" name="chain" value="true" ${raw(locs.length ? 'checked' : '')}>Each floor waits for the same task on the floor below (floors in building order, starting from the original)</label>
      <label class="checkbox"><input type="checkbox" name="materials" value="true" checked>Copy the materials lists</label></div>
    ${field('Owner', select('owner', [{ value: 'same', label: 'Same owner as the original' }, { value: 'none', label: 'Nobody yet' }], 'same'))}
  </div>`;
  app.modal({
    title: tasks.length === 1 ? `Copy ${tasks[0].no}` : `Copy ${plural(tasks.length, 'task')}`,
    wide: true,
    body: String(body),
    submitLabel: 'Make copies',
    onSubmit: async (form, data) => {
      const locationIds = locs.filter((l) => asArray(data.locationIds).includes(l.id)).map((l) => l.id);
      const r = await app.call('POST', '/tasks/duplicate', { taskIds: tasks.map((t) => t.id), locationIds, prereqs: data.prereqs, chain: form.chain.checked, materials: form.materials.checked, owner: data.owner });
      app.ui.schedule.sel = [];
      app.toast(`${plural(r.created.length, 'task')} created${locationIds.length ? ` on ${plural(locationIds.length, 'floor')}` : ''}.${r.notes?.length ? ` Not matched: ${r.notes.join('; ')} — kept the original link.` : ''}`, r.notes?.length ? 'info' : 'good');
      app.render();
    },
  });
}

/** Change owner, phase, floor, duration, wait, QC or weather on several tasks at once. */
function bulkForm(app, ids) {
  const { d } = app;
  const keep = { value: '', label: '— leave as is —' };
  const body = html`<p class="ink2" style="margin-top:0">Only the fields you set are changed, on all ${plural(ids.length, 'task')}. Each goes through the same checks as a single edit; if one fails, none are changed.</p><div class="form">
    ${field('Owner', select('ownerId', [keep, { value: '__none', label: 'Nobody' }, ...d.activeUsers.filter((u) => (d.roles.get(u.roleId)?.permissions || []).length).map((u) => ({ value: u.id, label: `${u.name} — ${d.roles.get(u.roleId)?.name || ''}` }))], ''))}
    ${field('Phase', select('phaseId', [keep, ...d.phaseList.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))], ''))}
    ${field('Floor / location', select('locationId', [keep, { value: '__none', label: 'No location' }, ...locationOptions(app)], ''))}
    ${field('Duration (working days)', input('duration', '', { type: 'number', min: 0, placeholder: 'leave as is' }))}
    ${field('Wait after prerequisites (working days)', input('lag', '', { type: 'number', min: 0, placeholder: 'leave as is' }))}
    ${field('Quality check', select('qcRequired', [keep, { value: 'true', label: 'Inspect after completion' }, { value: 'false', label: 'No QC' }], ''))}
    ${field('Weather sensitivity', select('weather', [keep, { value: '__none', label: 'Not weather-sensitive' }, ...Object.entries(WEATHER_TYPES).map(([k, v]) => ({ value: k, label: v }))], ''), { full: true })}
  </div>`;
  app.modal({
    title: `Change ${plural(ids.length, 'task')}`,
    body: String(body),
    submitLabel: 'Apply to all',
    onSubmit: async (form, data) => {
      const set = {};
      for (const k of ['ownerId', 'phaseId', 'locationId', 'weather']) if (data[k]) set[k] = data[k] === '__none' ? (k === 'weather' ? '' : null) : data[k];
      for (const k of ['duration', 'lag']) if (data[k] !== '') set[k] = Number(data[k]);
      if (data.qcRequired) set.qcRequired = data.qcRequired === 'true';
      if (!Object.keys(set).length) throw new Error('Choose at least one thing to change.');
      await app.call('POST', '/tasks/bulk', { taskIds: ids, set });
      app.toast(`${plural(ids.length, 'task')} updated.`);
    },
  });
}

// ---------------------------------------------------------------------------------------
// Gantt timeline

const ROW_H = 30;

function timelineView(app) {
  const { d } = app;
  const s = d.sched;
  const u = app.ui.schedule;
  const px = Number(u.zoom) || 4;
  const rows = [];
  for (const { phase, tasks } of d.byPhase) {
    const visible = tasks.filter((t) => matches(app, t));
    if (!visible.length) continue;
    rows.push({ phase, tasks: visible });
  }
  if (!rows.length) return html`<div class="card">${emptyState('No tasks match these filters.')}</div>`;

  const all = app.db.tasks.map((t) => s.byId[t.id]);
  const origin = Math.min(0, ...all.map((n) => n.fES)) - 7;
  const end = Math.max(...all.map((n) => Math.max(n.fEF, n.bEF)), s.nowOffset) + 21;
  const width = (end - origin) * px;
  const X = (day) => (day - origin) * px;
  const startAbs = s.startDay;

  // Scale: months + weeks
  const months = [];
  const weeks = [];
  const first = new Date(`${fromDays(startAbs + origin)}T00:00:00Z`);
  let m = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1));
  while (true) {
    const off = Math.round(m.getTime() / 86400000) - startAbs;
    if (off > end) break;
    if (off >= origin) months.push({ x: X(off), label: dateLabel(m, { month: 'short', year: m.getUTCMonth() === 0 || !months.length ? 'numeric' : undefined, timeZone: 'UTC' }) });
    m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1));
  }
  if (px >= 4) {
    for (let off = origin; off <= end; off++) {
      const dt = new Date((startAbs + off) * 86400000);
      if (dt.getUTCDay() === 1) weeks.push({ x: X(off), label: dt.getUTCDate() });
    }
  }

  const bodyRows = [];
  const yOf = {};
  let i = 0;
  for (const { phase, tasks } of rows) {
    const st = d.phaseStats[phase.id];
    bodyRows.push(html`<div class="g-row phase"><div class="g-label">${phase.name}</div><div class="g-track" style="width:${width}px"><div class="g-phasebar" style="left:${X(st.fES)}px;width:${Math.max(4, (st.fEF - st.fES) * px)}px" data-tip="${phase.name}\n${fmtDate(st.start)} – ${fmtDate(st.finish)} · ${Math.round(st.progress)}% complete"></div></div></div>`);
    i++;
    for (const t of tasks) {
      const n = s.byId[t.id];
      yOf[t.id] = i * ROW_H + ROW_H / 2;
      const cls = t.status === 'done' ? 'done' : t.status === 'in_progress' ? 'active' : t.status === 'on_hold' ? 'hold' : '';
      const crit = n.critical ? 'critical' : '';
      const w = Math.max((n.fEF - n.fES) * px, 3);
      const tipText = `${t.no} ${t.name}\n${TASK_STATE[n.state]?.[1] || n.state}${n.critical ? ' · critical path' : ''}${n.overdue ? ' · overdue' : ''}\nForecast ${fmtDate(n.start)} – ${fmtDate(n.finish)} (${n.duration} working d)\nPlanned ${fmtDate(n.baselineStart)} – ${fmtDate(n.baselineFinish)}${t.status !== 'done' ? `\nFloat ${n.float} working days` : ''}${t.status === 'in_progress' ? `\n${n.progress}% complete` : ''}${n.slowDays > 0 ? `\n${n.slowPeriods.join(', ')}: +${n.slowDays} working days` : ''}`;
      bodyRows.push(html`<div class="g-row">
        <div class="g-label" data-action="open" data-type="task" data-id="${t.id}" title="${t.no} ${t.name}"><span class="no">${t.no}</span><span class="nm">${t.name}</span></div>
        <div class="g-track" style="width:${width}px">
          ${u.baseline !== 'off' && t.status !== 'done' ? html`<div class="g-base" style="left:${X(n.bES)}px;width:${Math.max(2, (n.bEF - n.bES) * px)}px"></div>` : ''}
          ${t.status !== 'done' && n.fLF > n.fEF && n.float > 0 ? html`<div class="g-float" style="left:${X(n.fEF)}px;width:${(n.fLF - n.fEF) * px}px" data-tip="${`Buffer: ${plural(n.float, 'working day')} — can finish as late as ${fmtDate(fromDays(s.startDay + n.fLF - 1))} without moving handover`}"></div>` : ''}
          ${t.status !== 'done' && n.duration > 0 ? html`<div class="g-due ${n.fEF > n.bEF ? 'late' : ''}" style="left:${X(n.bEF)}px" data-tip="${`Due ${fmtDate(n.baselineFinish)}${n.fEF > n.bEF ? ` — forecast ${n.fEF - n.bEF} days late` : ''}`}"></div>` : ''}
          <div class="g-bar ${cls} ${crit} ${n.duration === 0 ? 'milestone' : ''}" style="left:${X(n.fES)}px;width:${w}px" data-action="open" data-type="task" data-id="${t.id}" data-tip="${tipText}">${t.status === 'in_progress' ? html`<span style="width:${n.progress}%"></span>` : ''}</div>
        </div>
      </div>`);
      i++;
    }
  }
  const bodyH = i * ROW_H;

  // Links (finish-to-start)
  let links = '';
  if (u.links === 'on') {
    const paths = [];
    for (const { tasks } of rows) {
      for (const t of tasks) {
        const n = s.byId[t.id];
        for (const p of t.prerequisites) {
          if (yOf[p] == null) continue;
          const pn = s.byId[p];
          const x1 = X(pn.fEF);
          const y1 = yOf[p];
          const x2 = X(n.fES);
          const y2 = yOf[t.id];
          let dPath;
          if (x2 - x1 >= 10) dPath = `M${x1} ${y1} H${x1 + 5} V${y2} H${x2 - 1}`;
          else dPath = `M${x1} ${y1} H${x1 + 5} V${y2 - (y2 > y1 ? 11 : -11)} H${x2 - 7} V${y2} H${x2 - 1}`;
          paths.push(`<path d="${dPath}"/><path d="M${x2 - 6} ${y2 - 3.5} L${x2 - 1} ${y2} L${x2 - 6} ${y2 + 3.5}" style="fill:var(--ink-2);opacity:.55;stroke:none"/>`);
        }
      }
    }
    links = `<svg class="g-links" style="left:300px" width="${width}" height="${bodyH}">${paths.join('')}</svg>`;
  }
  // Non-working days (weekly off, holidays) shaded, when days are wide enough to see.
  const offDays = [];
  if (px >= 3 && !s.calendar.plain) for (let off = origin; off <= end; off++) if (!s.calendar.isWorking(off)) offDays.push(X(off));
  const grid = `<svg class="g-grid" style="left:300px" width="${width}" height="${bodyH}">${offDays.map((x) => `<rect x="${x}" y="0" width="${px}" height="${bodyH}" fill="var(--ink)" opacity=".05"/>`).join('')}${weeks.map((w) => `<line x1="${w.x}" y1="0" x2="${w.x}" y2="${bodyH}" stroke="var(--grid)" stroke-width="1"/>`).join('')}${months.map((mm) => `<line x1="${mm.x}" y1="0" x2="${mm.x}" y2="${bodyH}" stroke="var(--axis)" stroke-width="1"/>`).join('')}</svg>`;

  return html`<div class="gantt">
    <div class="gantt-legend">
      <span><i class="sw" style="background:var(--bar-done)"></i>Done</span>
      <span><i class="sw" style="background:linear-gradient(90deg,var(--bar-active) 50%,var(--bar-active-rest) 50%)"></i>In progress (dark = complete)</span>
      <span><i class="sw" style="background:var(--bar-upcoming)"></i>Not started</span>
      <span><i class="sw" style="background:var(--bar-upcoming);outline:2px solid var(--critical)"></i>Critical path</span>
      ${u.baseline !== 'off' ? html`<span><i class="sw" style="background:var(--baseline);height:3px;vertical-align:2px"></i>Original plan</span>` : ''}
      <span><i class="sw g-float-sw"></i>Buffer (can slip this far)</span>
      <span><i class="sw" style="width:2px;height:12px;background:var(--ink-2)"></i>Due date</span>
      <span><i class="sw" style="width:2px;background:var(--critical)"></i>Today</span>
    </div>
    <div class="gantt-scroll" data-scroll="gantt">
      <div class="g-inner" style="width:${300 + width}px">
        <div class="g-head"><div class="g-label">Task</div><div class="g-scale" style="width:${width}px">
          ${months.map((mm) => html`<div class="m" style="left:${mm.x}px">${mm.label}</div>`)}
          ${weeks.map((w) => html`<div class="w" style="left:${w.x}px">${w.label}</div>`)}
        </div></div>
        <div style="position:relative">
          ${raw(grid)}
          ${bodyRows}
          ${raw(links)}
          <div class="g-today" style="left:${300 + X(s.nowOffset)}px"><span>Today</span></div>
        </div>
      </div>
    </div>
  </div>`;
}

function render(app) {
  const { d } = app;
  const u = app.ui.schedule;
  const s = d.sched;
  const counts = Object.fromEntries(STATE_FILTERS.map(([k]) => [k, app.db.tasks.filter((t) => stateMatch(k, t, s.byId[t.id])).length]));
  return html`
    <div class="page-head">
      <div><h1>Schedule & tasks</h1><p>Every task lists the tasks that must finish before it can start. Dates are recalculated from those prerequisites, actual progress and today's date.</p></div>
      <div class="page-actions">${app.can('schedule') ? html`<button class="btn primary" data-action="task-new">${icon('plus')}New task</button>` : ''}</div>
    </div>
    <div class="tiles">
      <div class="tile"><div class="label">${icon('flag')}Forecast handover</div><div class="value">${fmtDate(s.forecastFinish, { year: true })}</div><div class="foot">${s.slipDays > 0 ? raw(String(pill('serious', `+${s.slipDays} days`, 'clock'))) : raw(String(pill('good', 'On plan', 'check')))}<span>plan ${fmtDate(s.baselineFinish, { year: true })}</span></div></div>
      <div class="tile"><div class="label">${icon('halfCircle')}In progress</div><div class="value">${s.counts.in_progress || 0}</div><div class="foot">${s.counts.ready || 0} ready to start now</div></div>
      <div class="tile"><div class="label">${icon('lock')}Waiting on prerequisites</div><div class="value">${s.counts.blocked || 0}</div><div class="foot">${s.counts.done || 0} of ${app.db.tasks.length} done</div></div>
      <div class="tile"><div class="label">${icon('diamond')}On critical path</div><div class="value">${s.counts.critical || 0}</div><div class="foot">${s.counts.overdue || 0} overdue vs plan</div></div>
    </div>
    <div class="toolbar">
      <div class="seg" role="tablist">
        <button class="${u.mode === 'list' ? 'on' : ''}" data-action="ui-set" data-key="schedule.mode" data-value="list">${icon('schedule')}List</button>
        <button class="${u.mode === 'timeline' ? 'on' : ''}" data-action="ui-set" data-key="schedule.mode" data-value="timeline">${icon('calendar')}Timeline</button>
        <button class="${u.mode === 'floors' ? 'on' : ''}" data-action="ui-set" data-key="schedule.mode" data-value="floors">${icon('building')}Floors</button>
        <button class="${u.mode === 'lookahead' ? 'on' : ''}" data-action="ui-set" data-key="schedule.mode" data-value="lookahead">${icon('clock')}Look-ahead</button>
      </div>
      <label class="search">${icon('search')}<input type="search" placeholder="Search tasks" value="${u.q || ''}" data-input="ui-set" data-key="schedule.q" aria-label="Search tasks"></label>
      ${select('phase', [{ value: '', label: 'All phases' }, ...d.phaseList.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))], u.phase || '', { attrs: 'data-change="ui-set" data-key="schedule.phase" aria-label="Phase"' })}
      ${u.mode !== 'floors' && (app.db.locations || []).length ? select('location', [{ value: '', label: 'Any location' }, { value: 'none', label: 'No location' }, ...locationOptions(app)], u.location || '', { attrs: 'data-change="ui-set" data-key="schedule.location" aria-label="Location"' }) : ''}
      ${select('owner', [{ value: '', label: 'Any owner' }, { value: 'me', label: 'Mine' }, { value: 'none', label: 'No owner' }, ...app.db.users.filter((x) => app.db.tasks.some((t) => t.ownerId === x.id)).map((x) => ({ value: x.id, label: x.name }))], u.owner || '', { attrs: 'data-change="ui-set" data-key="schedule.owner" aria-label="Owner"' })}
      ${u.mode === 'timeline'
        ? html`<div class="seg">${[['2', 'Quarter'], ['4', 'Month'], ['9', 'Week']].map(([v, l]) => html`<button class="${String(u.zoom) === v ? 'on' : ''}" data-action="ui-set" data-key="schedule.zoom" data-value="${v}">${l}</button>`)}</div>
          <button class="btn sm ${u.links === 'on' ? 'active' : ''}" data-action="ui-set" data-key="schedule.links" data-value="${u.links === 'on' ? 'off' : 'on'}">${icon('link')}Dependency lines</button>
          <button class="btn sm ${u.baseline !== 'off' ? 'active' : ''}" data-action="ui-set" data-key="schedule.baseline" data-value="${u.baseline === 'off' ? 'on' : 'off'}">Original plan</button>`
        : ''}
      ${u.mode === 'lookahead'
        ? html`<div class="seg" aria-label="Weeks ahead">${['2', '3', '4', '6'].map((v) => html`<button class="${String(u.laWeeks || '3') === v ? 'on' : ''}" data-action="ui-set" data-key="schedule.laWeeks" data-value="${v}">${v} weeks</button>`)}</div>
          <button class="btn sm" data-action="la-print">${icon('printer')}Print</button>`
        : ''}
    </div>
    ${u.mode === 'floors' || u.mode === 'lookahead' ? '' : html`<div class="toolbar"><div class="seg">${STATE_FILTERS.map(([k, l]) => html`<button class="${u.state === k ? 'on' : ''}" data-action="ui-set" data-key="schedule.state" data-value="${k}">${l} <span class="count">${counts[k]}</span></button>`)}</div></div>`}
    ${u.mode === 'floors' ? floorsView(app) : u.mode === 'timeline' ? timelineView(app) : u.mode === 'lookahead' ? lookaheadView(app) : listView(app)}`;
}

function mount(app, root) {
  const sc = root.querySelector('[data-scroll="gantt"]');
  if (!sc) return;
  const u = app.ui.schedule;
  const key = `${u.zoom}`;
  if (u.scrollKey === key && u.scrollLeft != null) {
    sc.scrollLeft = u.scrollLeft;
    sc.scrollTop = u.scrollTop || 0;
  } else {
    const today = root.querySelector('.g-today');
    if (today) sc.scrollLeft = Math.max(0, today.offsetLeft - 300 - sc.clientWidth * 0.35);
  }
  sc.addEventListener('scroll', () => {
    u.scrollLeft = sc.scrollLeft;
    u.scrollTop = sc.scrollTop;
    u.scrollKey = key;
  });
}

// ---------------------------------------------------------------------------------------
// Drawer

function taskDrawer(app, id) {
  const { d } = app;
  const t = d.tasks.get(id);
  const n = d.sched.byId[id];
  const phase = d.phases.get(t.phaseId);
  if (t.ctx) {
    // A task outside this person's work, shown only because theirs depends on it.
    return drawerLayout(app, { eyebrow: `${t.no} · ${phase?.name || ''}`, title: t.name, pills: taskPill(n.state), body: html`
      <div class="notice info">${icon('eye')}<div>This task isn't assigned to you. It's shown because your work waits on it or refers to it.</div></div>
      <div class="section"><h3>Schedule</h3><dl class="kv">
        <dt>${t.status === 'done' ? 'Actual' : 'Forecast'}</dt><dd>${fmtDate(n.start, { year: true })} – ${fmtDate(n.finish, { year: true })}</dd>
        ${t.ownerId ? html`<dt>Owner</dt><dd>${app.userName(t.ownerId)}</dd>` : ''}
        ${t.status === 'in_progress' ? html`<dt>Progress</dt><dd>${n.progress}%</dd>` : ''}
      </dl></div>` });
  }
  const canEdit = app.can('schedule');
  const pills = [taskPill(n.state), gatePill(app, t), qcOpenPill(app, t), n.critical ? pill('critical', 'Critical path', 'diamond') : '', n.overdue ? pill('serious', 'Overdue', 'clock') : ''].join('');

  const acts = [];
  if (canEdit) {
    if (n.state === 'ready') acts.push(html`<button class="btn primary" data-action="task-status" data-id="${id}" data-status="in_progress">${icon('play')}Start task</button>`);
    if (t.status === 'in_progress') acts.push(html`<button class="btn primary" data-action="task-status" data-id="${id}" data-status="done">${icon('check')}Mark complete</button><button class="btn" data-action="task-status" data-id="${id}" data-status="on_hold">${icon('pause')}Put on hold</button>`);
    if (t.status === 'on_hold') acts.push(html`<button class="btn primary" data-action="task-status" data-id="${id}" data-status="in_progress">${icon('play')}Resume</button>`);
    if (t.status === 'done' && !(app.db.inspections || []).some((r) => r.taskId === id)) acts.push(html`<button class="btn" data-action="task-status" data-id="${id}" data-status="in_progress">${icon('refresh')}Reopen</button>`);
    acts.push(html`<button class="btn" data-action="task-edit" data-id="${id}">${icon('edit')}Edit</button>`);
    acts.push(html`<button class="btn" data-action="task-dup-one" data-id="${id}">${icon('layers')}Copy to floors</button>`);
  }
  if (app.can('indent') && t.status !== 'done' && t.materials.length && !t.materialsIssued) acts.push(html`<button class="btn" data-action="ind-for-task" data-id="${id}">${icon('inbox')}Raise indent</button>`);
  if (app.can('workorders') && t.status !== 'done') acts.push(html`<button class="btn" data-action="wo-new" data-task="${id}">${icon('workorders')}New work order</button>`);
  if (app.can('manage') && t.status !== 'done') acts.push(html`<button class="btn" data-action="ai-new" data-ref-type="tasks" data-ref-id="${id}" data-assignee="${t.ownerId || ''}">${icon('checkCircle')}Action item</button>`);
  if (canEdit) acts.push(html`<button class="btn ghost danger" data-action="task-delete" data-id="${id}">${icon('trash')}Delete</button>`);

  const blockers = n.blockedBy.map((b) => d.tasks.get(b));
  const prereqs = t.prerequisites.map((p) => d.tasks.get(p)).filter(Boolean);
  const succs = n.successors.map((x) => d.tasks.get(x)).filter(Boolean);
  const taskLine = (x) => {
    const xn = d.sched.byId[x.id];
    return html`<div class="list-item click" data-action="open" data-type="task" data-id="${x.id}"><span class="mono muted">${x.no}</span><div class="grow"><div class="title">${x.name}</div><div class="meta">${fmtDate(xn.start)} – ${fmtDate(xn.finish)}</div></div>${taskPill(xn.state)}</div>`;
  };

  // What's still to issue: the listed quantity less anything already logged as used on this task in the diary.
  const leftOf = (m) => Math.max(0, m.qty - (d.usedOnTask[t.id]?.[m.itemId] || 0));
  const mats = t.materials.map((m) => {
    const it = d.items.get(m.itemId);
    const left = leftOf(m);
    const used = m.qty - left;
    const enough = it && it.onHand >= left;
    return html`<tr><td><a href="#" data-action="open" data-type="item" data-id="${m.itemId}">${it?.name || 'Unknown item'}</a></td><td class="num">${qty(m.qty)} ${it?.unit}${used > 0 && !t.materialsIssued ? html`<span class="sub">${qty(used)} used via diary</span>` : ''}</td><td class="num">${qty(it?.onHand)} ${it?.unit}</td><td>${t.materialsIssued || t.status === 'done' ? pill('good', 'Issued', 'check') : left <= 0 ? pill('good', 'Used', 'check') : enough ? pill('good', 'In stock', 'check') : pill('critical', `Short ${qty(left - (it?.onHand || 0))}`, 'alert')}</td></tr>`;
  });
  const allInStock = t.materials.every((m) => (d.items.get(m.itemId)?.onHand || 0) >= leftOf(m));
  const matCost = t.materials.reduce((a, m) => a + m.qty * (d.items.get(m.itemId)?.unitCost || 0), 0);
  const wos = app.db.workOrders.filter((w) => w.taskId === id);
  const dwgs = d.taskDrawings(id);

  const body = html`
    ${blockers.length ? html`<div class="notice">${icon('lock')}<div><b>Waiting on ${blockers.map((b) => `${b.no}${b.status === 'done' ? ' (in QC)' : ''}`).join(', ')}.</b> This task can start once ${blockers.length > 1 ? 'they are' : 'it is'} ${blockers.every((b) => b.status === 'done') ? 'through QC' : blockers.some((b) => b.status === 'done') ? 'finished and through QC' : 'finished'}. Forecast start ${fmtDate(n.start)}.</div></div>` : ''}
    ${n.state === 'ready' && gatesOf(app, t)?.open.length ? html`<div class="notice">${icon('lock')}<div><b>Prerequisites finished — still needs ${gatesOf(app, t).open.map((k) => GATE_SHORT[k]).join(' and ')}.</b> See “Before it can start” below.</div></div>` : n.state === 'ready' ? (n.lagUntil ? html`<div class="notice">${icon('clock')}<div><b>Prerequisites finished — waiting ${plural(t.lag, 'working day')}.</b> Can start from ${fmtDate(n.lagUntil)} (curing / setting time).</div></div>` : html`<div class="notice info">${icon('play')}<div><b>Ready to start.</b> All prerequisites are finished.</div></div>`) : ''}
    ${t.status === 'in_progress' ? html`<div class="section"><h3>Progress <span class="ink2" style="text-transform:none;letter-spacing:0">${n.progress}%</span></h3>
      ${canEdit ? html`<input type="range" min="0" max="100" step="5" value="${n.progress}" style="width:100%" data-change="task-progress" data-id="${id}" aria-label="Progress percent">` : progressCell(n.progress)}
      <div class="small muted">${n.duration - Math.ceil(n.duration * (1 - n.progress / 100))} of ${n.duration} days of work done · forecast finish ${fmtDate(n.finish)}</div></div>` : ''}
    ${t.status === 'done' ? qcSection(app, t) : ''}
    <div class="section"><h3>Schedule</h3>
      <dl class="kv">
        <dt>Owner</dt><dd>${t.ownerId ? app.userName(t.ownerId) : html`<span class="muted">Nobody yet${app.can('schedule') ? ' — set one with Edit' : ''}</span>`}</dd>
        <dt>Phase</dt><dd>${phase?.code} · ${phase?.name}</dd>
        ${t.locationId ? html`<dt>Location</dt><dd>${locationLabel((app.db.locations || []).find((l) => l.id === t.locationId))}${t.templateId ? html` <a href="#" class="small" data-action="open" data-type="template" data-id="${t.templateId}">from ${(app.db.templates || []).find((x) => x.id === t.templateId)?.no || 'template'}</a>` : ''}</dd>` : ''}
        ${t.lag ? html`<dt>Wait after prerequisites</dt><dd>${plural(t.lag, 'working day')}${n.lagUntil ? ` — can start from ${fmtDate(n.lagUntil)}` : ''}</dd>` : ''}
        <dt>Duration</dt><dd>${plural(n.duration, 'working day')}</dd>
        <dt>Planned</dt><dd>${fmtDate(n.baselineStart, { year: true })} – ${fmtDate(n.baselineFinish, { year: true })}</dd>
        <dt>${t.status === 'done' ? 'Actual' : 'Forecast'}</dt><dd>${fmtDate(n.start, { year: true })} – ${fmtDate(n.finish, { year: true })}${n.slip > 0 ? html` <span class="muted">(${n.slip} days later than planned)</span>` : ''}</dd>
        ${n.slowDays > 0 ? html`<dt>Slow periods</dt><dd>${n.slowPeriods.join(', ')} add about ${plural(n.slowDays, 'working day')} to this task</dd>` : ''}
        <dt>Due</dt><dd>${fmtDate(n.baselineFinish, { year: true })}${t.status === 'done' && t.actualEnd ? (t.actualEnd > n.baselineFinish ? html` <span class="late-txt">finished ${diffDays(t.actualEnd, n.baselineFinish)} days late</span>` : html` <span class="early-txt">finished on time</span>`) : n.finish > n.baselineFinish ? html` <span class="late-txt">forecast ${diffDays(n.finish, n.baselineFinish)} days late</span>` : ''}</dd>
        ${t.status !== 'done' ? html`<dt>Buffer</dt><dd>${n.critical ? html`${icon('diamond')} None — on the critical path` : plural(n.float, 'working day')} · latest finish ${fmtDate(fromDays(d.sched.startDay + Math.max(n.fES, n.fLF - 1)), { year: true })}</dd>` : ''}
        <dt>Labour budget</dt><dd>${money(t.budget)}${matCost ? html` <span class="muted">+ ${money(matCost)} materials</span>` : ''}</dd>
      </dl>
    </div>
    ${t.weather ? html`<div class="section"><h3>Weather</h3>${(() => {
      const rs = app.d.risksForTask(id);
      return rs.length
        ? html`<div class="notice warn">${icon('weather')}<div><b>${WEATHER_TYPES[t.weather]} — ${plural(rs.length, 'bad-weather day')} in this task's window:</b>${rs.map((r) => html`<div class="small">${fmtDate(r.date)} — ${r.reason}</div>`)}</div></div>`
        : html`<div class="small ink2">${icon('weather')} ${WEATHER_TYPES[t.weather]}: ${app.d.weather ? 'no bad weather forecast during this task.' : 'forecast not loaded.'}</div>`;
    })()}</div>` : ''}
    ${t.status === 'not_started' || t.gateOverride ? gateSection(app, t) : ''}
    ${t.status !== 'done' ? qcSection(app, t) : ''}
    <div class="section"><h3>Prerequisites — must finish first</h3>${prereqs.length ? html`<div class="list">${prereqs.map(taskLine)}</div>` : html`<div class="muted small">None — this task can start any time.</div>`}</div>
    <div class="section"><h3>Unlocks</h3>${succs.length ? html`<div class="list">${succs.map(taskLine)}</div>` : html`<div class="muted small">Nothing depends on this task.</div>`}</div>
    <div class="section"><h3>Materials required ${t.materials.length && !t.materialsIssued && t.status !== 'done' && app.can('inventory') ? html`<button class="btn sm ${allInStock && n.state !== 'blocked' ? 'primary' : ''}" data-action="task-issue" data-id="${id}" ${raw(n.state === 'blocked' ? 'disabled data-tip="Prerequisites not finished yet"' : '')}>${icon('box')}Issue to site</button>` : ''}</h3>
      ${t.materials.length ? html`<div class="table-wrap"><table class="t compact"><thead><tr><th>Item</th><th class="num">Needed</th><th class="num">On hand</th><th></th></tr></thead><tbody>${mats}</tbody></table></div>` : html`<div class="muted small">No materials listed.</div>`}
    </div>
    <div class="section"><h3>Work orders ${app.can('workorders') && t.status !== 'done' ? html`<button class="btn sm" data-action="wo-new" data-task="${id}">${icon('plus')}New</button>` : ''}</h3>
      ${wos.length ? html`<div class="list">${wos.map((w) => html`<div class="list-item click" data-action="open" data-type="wo" data-id="${w.id}"><span class="mono muted">${w.no}</span><div class="grow"><div class="title">${w.title}</div><div class="meta">${fmtDate(w.startDate)} – ${fmtDate(w.dueDate)} · ${plural(w.assigneeIds.length, 'worker')}</div></div>${woPill(w.status)}</div>`)}</div>` : html`<div class="muted small">No work orders yet.</div>`}
    </div>
    <div class="section"><h3>Drawings</h3>
      ${dwgs.length ? html`<div class="list">${dwgs.map((dw) => html`<div class="list-item click" data-action="go" data-href="#/drawings/${dw.id}"><span class="mono muted">${dw.no}</span><div class="grow"><div class="title">${dw.title}</div><div class="meta">Rev ${d.latestRev(dw)?.rev || '—'} · ${dw.discipline}</div></div>${revPill(d.drawingStatus(dw), true)}</div>`)}</div>` : html`<div class="muted small">No drawings linked. Link drawings from the Architectural plans module.</div>`}
    </div>
    ${photoSection(app, 'tasks', id, { title: 'Photos', canAdd: ['schedule', 'sitelog', 'qc', 'workorders'].some((p) => app.can(p)), hint: 'No photos yet. Photos taken with Capture on a phone land here.' })}
    ${linksSection([t.notes, ...(app.db.inspections || []).filter((r) => r.taskId === id).map((r) => (r.notes || '').replace(/^Quality report: /, `Quality report (${r.date}): `))])}
    ${t.notes ? html`<div class="section"><h3>Notes</h3><div class="notes-text" style="white-space:pre-wrap">${linkify(t.notes)}</div></div>` : ''}
    ${(() => {
      const items = (app.db.actions || []).filter((a) => a.ref?.type === 'tasks' && a.ref.id === id && a.status !== 'cancelled');
      return items.length ? html`<div class="section"><h3>Action items</h3><div class="list">${items.map((a) => html`<div class="list-item click" data-action="open" data-type="action" data-id="${a.id}"><span class="mono muted">${a.no}</span><div class="grow"><div class="title">${a.title}</div><div class="meta">${app.userName(a.assigneeId)} · due ${fmtDate(a.dueDate)}</div></div>${actionPill(a, d.today)}</div>`)}</div></div>` : '';
    })()}`;

  return drawerLayout(app, { eyebrow: `${t.no} · ${phase?.name || ''}`, title: t.name, pills, actions: acts.join(''), body });
}

// ---------------------------------------------------------------------------------------
// Form

function materialRow(app, line = {}) {
  return html`<div class="line-row mat" data-line>
    ${select('', app.db.items.map((it) => ({ value: it.id, label: `${it.no} · ${it.name} (${it.unit})` })), line.itemId || '', { placeholder: 'Choose material…', attrs: 'data-field="itemId" aria-label="Material"' })}
    <input type="number" min="0" step="any" value="${line.qty ?? ''}" placeholder="Qty" data-field="qty" aria-label="Quantity">
    <button type="button" class="btn ghost icon" data-action="lines-remove" aria-label="Remove">${icon('x')}</button>
  </div>`;
}

export function taskForm(app, id) {
  const { d } = app;
  const t = id ? d.tasks.get(id) : null;
  const excluded = id ? downstreamOf(app.db.tasks, id) : new Set();
  const groups = d.byPhase
    .filter((g) => g.tasks.length)
    .map(({ phase, tasks }) => ({
      label: phase.name,
      items: tasks
        .filter((x) => x.id !== id)
        .map((x) => ({
          value: x.id,
          label: `${x.no} ${x.name}`,
          meta: excluded.has(x.id) ? 'depends on this task' : '',
          checked: t?.prerequisites.includes(x.id),
          disabled: excluded.has(x.id),
        })),
    }));
  const body = html`<div class="form">
    ${field('Task name', input('name', t?.name, { required: true, placeholder: 'e.g. Level 4 beams & slab' }), { full: true })}
    ${field('Phase', select('phaseId', d.phaseList.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` })), t?.phaseId || app.ui.schedule.phase || d.phaseList[0]?.id, { required: true }))}
    ${field('Owner (responsible)', select('ownerId', app.db.users.filter((u) => (u.active !== false && (d.roles.get(u.roleId)?.permissions || []).length) || u.id === t?.ownerId).map((u) => ({ value: u.id, label: `${u.name} — ${d.roles.get(u.roleId)?.name || ''}` })), t?.ownerId || '', { placeholder: '— nobody yet —' }), { hint: 'They’re told about changes, deliveries and drawings that affect this task.' })}
    ${field('Duration (working days)', input('duration', t?.duration ?? 5, { type: 'number', min: 0, required: true }), { hint: 'Weekly offs and holidays (Admin → Project) are skipped.' })}
    ${field('Location', select('locationId', locationOptions(app), t?.locationId || '', { placeholder: (app.db.locations || []).length ? '— none —' : '— add locations under Schedule → Floors —' }), { hint: 'The block and floor or unit where the work happens.' })}
    ${field('Wait after prerequisites (working days)', input('lag', t?.lag || '', { type: 'number', min: 0, placeholder: '0' }), { hint: 'e.g. 7 for slab curing before the next activity starts.' })}
    ${field('Labour / subcontract budget', input('budget', t?.budget ?? 0, { type: 'number', min: 0, step: 'any' }))}
    <div class="field"><label>Quality check</label><label class="checkbox"><input type="checkbox" name="qcRequired" value="true" ${raw((t ? t.qcRequired : app.d.qc.settings.newTasks) ? 'checked' : '')} ${raw(t && (app.db.inspections || []).some((r) => r.taskId === t.id) ? 'disabled' : '')}>Inspect after completion (QC)</label><span class="hint">${app.d.qc.settings.hold ? 'Tasks after it wait until it passes QC.' : 'Later tasks don’t wait for QC (Admin → Project).'}</span></div>
    <div class="field full"><label>Before it can start, it needs</label>
      <div class="wk-days">
        <label class="checkbox"><input type="checkbox" name="gateDrawing" value="true" ${raw((t ? t.gates?.drawing : false) ? 'checked' : '')}>An approved drawing</label>
        <label class="checkbox"><input type="checkbox" name="gateMaterials" value="true" ${raw((t ? t.gates?.materials !== false : true) ? 'checked' : '')}>Its materials on site</label>
        <label class="checkbox"><input type="checkbox" name="gateWorkOrder" value="true" ${raw(t?.gates?.workOrder ? 'checked' : '')}>A work order</label>
      </div>
      <span class="hint">On top of its prerequisites. ${app.d.gateSettings.mode === 'block' ? 'Until these are ready only a manager can start it, with a reason.' : app.d.gateSettings.mode === 'warn' ? 'Shown as warnings only (Admin → Project → Start gates).' : 'Start gates are switched off (Admin → Project).'}</span>
    </div>
    ${field('Weather sensitivity', select('weather', [{ value: '', label: 'Not weather-sensitive' }, ...Object.entries(WEATHER_TYPES).map(([k, v]) => ({ value: k, label: v }))], t?.weather || ''), { hint: 'Flags the task when the forecast is bad for this kind of work.' })}
    <div class="field full"><label>Prerequisites — tasks that must be finished before this one can start</label>${checklist('prerequisites', groups, { placeholder: 'Filter tasks…' })}</div>
    <div class="field full" data-lines="materials"><label>Materials required</label>
      <template>${materialRow(app)}</template>
      <div class="lines lines-rows">${(t?.materials || []).map((m) => materialRow(app, m))}</div>
      <div><button type="button" class="btn sm" data-action="lines-add" data-target="materials">${icon('plus')}Add material</button></div>
    </div>
    ${field('Notes', textarea('notes', t?.notes), { full: true })}
  </div>`;
  app.modal({
    title: t ? `Edit ${t.no}` : 'New task',
    wide: true,
    body: String(body),
    submitLabel: t ? 'Save changes' : 'Create task',
    onSubmit: async (form, data) => {
      const payload = {
        name: data.name,
        phaseId: data.phaseId,
        duration: data.duration,
        budget: data.budget,
        prerequisites: asArray(data.prerequisites),
        weather: data.weather,
        materials: collectLines(form, 'materials').filter((l) => l.itemId),
        notes: data.notes,
        ownerId: data.ownerId || null,
        locationId: data.locationId || null,
        lag: data.lag || 0,
        gates: { drawing: form.gateDrawing.checked, materials: form.gateMaterials.checked, workOrder: form.gateWorkOrder.checked },
      };
      if (!form.qcRequired.disabled) payload.qcRequired = form.qcRequired.checked;
      if (t) {
        await app.call('PATCH', `/tasks/${t.id}`, withOrig(t, payload));
        app.toast(`${t.no} saved.`);
      } else {
        const r = await app.call('POST', '/tasks', payload);
        app.toast('Task created.');
        app.openDrawer('task', r.created, { replace: true });
      }
    },
  });
}

const STATUS_MSG = { in_progress: 'started', done: 'marked complete', on_hold: 'put on hold' };

export default {
  id: 'schedule',
  label: 'Schedule & tasks',
  icon: 'schedule',
  defaults: { mode: 'list', q: '', phase: '', owner: '', location: '', block: '', state: 'all', zoom: '4', links: 'off', baseline: 'on', sel: [], fold: {}, more: [], laWeeks: '3', laFilter: '' },
  badge: (app) => {
    const c = app.d.sched.counts;
    if (c.overdue) return { n: c.overdue, kind: 'alert', title: 'Overdue tasks' };
    if (c.ready) return { n: c.ready, title: 'Ready to start' };
    return null;
  },
  render,
  mount,
  drawers: { task: taskDrawer, ...floorDrawers },
  actions: {
    'la-print': (app) => {
      const u = app.ui.schedule;
      const { L, rows } = lookaheadRows(app);
      if (!rows.length) return app.toast('Nothing to print in this window.', 'info');
      const filt = [u.laFilter && LA_FILTERS.find(([k]) => k === u.laFilter)?.[1], u.phase && app.d.phases.get(u.phase)?.name, u.q && `“${u.q.trim()}”`].filter(Boolean).join(' · ');
      printDoc(
        `Look-ahead ${L.from} — ${app.db.project.name}`,
        `<style>@page{size:A4 landscape;margin:10mm}body{margin:0;font-size:10.5px}h1{font-size:17px}table{font-size:10px}td,th{padding:3px 5px;border-color:#c9ced6}th{background:#f0f2f5}tr{break-inside:avoid}${LA_PRINT_CSS}</style>
        <h1>Look-ahead — ${esc(app.db.project.name)}</h1><div>${esc(fmtDate(L.from, { year: true }))} – ${esc(fmtDate(L.to, { year: true }))} (${L.days / 7} weeks)${filt ? ` · ${esc(filt)}` : ''} · ${rows.length} task${rows.length === 1 ? '' : 's'} · printed ${esc(fmtDate(app.d.today, { year: true }))} by ${esc(app.user?.name || '')}</div>
        ${lookaheadPrint(app, app.d, L, rows)}`,
      );
    },
    'sch-fold': (app, el) => {
      app.ui.schedule.fold = { ...(app.ui.schedule.fold || {}), [el.dataset.id]: !el.dataset.open };
      app.render();
    },
    'sch-more': (app, el) => {
      app.ui.schedule.more = [...new Set([...(app.ui.schedule.more || []), el.dataset.id])];
      app.render();
    },
    ...floorActions,
    'task-new': (app) => taskForm(app, null),
    'task-edit': (app, el) => taskForm(app, el.dataset.id),
    'task-sel': (app, el) => {
      const sel = new Set(app.ui.schedule.sel || []);
      if (sel.has(el.dataset.id)) sel.delete(el.dataset.id);
      else sel.add(el.dataset.id);
      app.ui.schedule.sel = [...sel];
      app.render();
    },
    'task-sel-all': (app) => {
      const shown = app.d.taskList.filter((t) => matches(app, t)).map((t) => t.id);
      const sel = new Set(app.ui.schedule.sel || []);
      const allOn = shown.every((id) => sel.has(id));
      for (const id of shown) allOn ? sel.delete(id) : sel.add(id);
      app.ui.schedule.sel = [...sel];
      app.render();
    },
    'task-sel-clear': (app) => {
      app.ui.schedule.sel = [];
      app.render();
    },
    'task-dup': (app) => duplicateForm(app, app.ui.schedule.sel || []),
    'task-dup-one': (app, el) => duplicateForm(app, [el.dataset.id]),
    'task-bulk': (app) => bulkForm(app, (app.ui.schedule.sel || []).filter((id) => app.d.tasks.has(id))),
    'task-bulk-delete': async (app) => {
      const ids = (app.ui.schedule.sel || []).filter((id) => app.d.tasks.has(id));
      if (!(await app.confirm({ title: `Delete ${plural(ids.length, 'task')}?`, message: 'They are removed permanently. Tasks that have started, have work orders, QC records or diary entries can’t be deleted, and nothing is deleted if any of them can’t be.', confirmLabel: 'Delete tasks', danger: true }))) return;
      if (await app.mutate('POST', '/tasks/bulk', { taskIds: ids, delete: true }, `${plural(ids.length, 'task')} deleted.`)) {
        app.ui.schedule.sel = [];
        app.render();
      }
    },
    'task-status': async (app, el) => {
      const t = app.d.tasks.get(el.dataset.id);
      const status = el.dataset.status;
      if (status === 'done') {
        const open = app.db.workOrders.filter((w) => w.taskId === t.id && ['open', 'in_progress'].includes(w.status));
        if (open.length && !(await app.confirm({ title: `Complete ${t.no}?`, message: `${open.map((w) => w.no).join(', ')} ${open.length > 1 ? 'are' : 'is'} still open. Mark the task complete anyway?`, confirmLabel: 'Mark complete' }))) return;
      }
      const qcNext = status === 'done' && t.qcRequired ? ' — QC inspection is next' : '';
      const msg = `${t.no} ${STATUS_MSG[status] || 'reopened'}${qcNext}.`;
      if (t.status === 'not_started' && ['in_progress', 'done'].includes(status)) await startWithGates(app, { path: `/tasks/${t.id}`, body: { status }, task: t, success: msg });
      else await app.mutate('PATCH', `/tasks/${t.id}`, { status }, msg);
    },
    'task-progress': (app, el) => app.mutate('PATCH', `/tasks/${el.dataset.id}`, { progress: Number(el.value) }),
    'task-issue': async (app, el) => {
      const t = app.d.tasks.get(el.dataset.id);
      if (!(await app.confirm({ title: `Issue materials to ${t.no}?`, message: 'Stock for every listed material (less anything already logged as used in the site diary) will be deducted from inventory and recorded against this task.', confirmLabel: 'Issue materials' }))) return;
      await app.mutate('POST', `/tasks/${t.id}/issue`, {}, `Materials issued to ${t.no}.`);
    },
    'task-delete': async (app, el) => {
      const t = app.d.tasks.get(el.dataset.id);
      if (!(await app.confirm({ title: `Delete ${t.no}?`, message: `“${t.name}” will be removed permanently.`, confirmLabel: 'Delete task', danger: true }))) return;
      const r = await app.mutate('DELETE', `/tasks/${t.id}`, undefined, `${t.no} deleted.`);
      if (r) app.closeDrawer();
    },
  },
};
