// Oversight: for administrators and managers. How each person is performing, and an exact, timed record
// of everything done on the project — completions, uploads, approvals and changes.
import { html, raw, icon, pill, avatar, fmtDate, fmtDateTime, timeAgo, plural, select, emptyState, woPill, revPill } from '../ui.js';
import { drawerLayout } from '../app.js';
import { locationLabel } from './floors.js';

const PERIODS = [
  ['7', 'Last 7 days'],
  ['30', 'Last 30 days'],
  ['90', 'Last 90 days'],
  ['all', 'Whole project'],
];
const TABS = [
  ['people', 'People', 'users'],
  ['timeline', 'Timeline', 'clock'],
  ['completions', 'Completions', 'checkCircle'],
  ['uploads', 'Uploads', 'upload'],
];
const KINDS = [
  ['', 'Everything'],
  ['complete', 'Completions'],
  ['upload', 'Uploads'],
  ['approve', 'Approvals & reviews'],
  ['material', 'Materials & orders'],
  ['change', 'Other changes'],
];

/** The start of the chosen period as an ISO timestamp ('' = no limit). */
function since(app) {
  const p = app.ui.oversight.period;
  if (p === 'all') return '';
  return new Date(Date.now() - Number(p) * 86400000).toISOString();
}
const inPeriod = (ts, from) => !!ts && (!from || ts >= from);
const dayOf = (ts) => (ts || '').slice(0, 10);

/** Which kind of event an activity entry is. */
export function kindOf(a) {
  const t = a.text || '';
  if (/^(completed|marked .* complete|passed QC)|recorded a passing|\bcompleted\b/.test(t)) return 'complete';
  if (/^(uploaded|added a photo|added \d+ photos?)/.test(t)) return 'upload';
  if (/approved|sent back|requested changes|rejected|certified|QC (inspection|re-check)/i.test(t)) return 'approve';
  if (['purchaseOrders', 'items', 'indents', 'vendors'].includes(a.ref?.type) || /issued|received|indent|stock/i.test(t)) return 'material';
  return 'change';
}
const KIND_PILL = { complete: ['good', 'Completed', 'check'], upload: ['info', 'Upload', 'upload'], approve: ['warning', 'Review', 'shield'], material: ['neutral', 'Materials', 'box'], change: ['neutral', 'Change', 'edit'] };

/** Performance figures for one person in the period. */
function statsFor(app, u, from) {
  const { db, d } = app;
  const S = d.sched.byId;
  const tasks = db.tasks.filter((t) => t.ownerId === u.id);
  const done = tasks.filter((t) => t.status === 'done' && inPeriod(t.doneAt || (t.actualEnd && `${t.actualEnd}T12:00:00`), from));
  const onTime = done.filter((t) => (S[t.id]?.slip ?? 0) <= 0);
  const slips = done.map((t) => Math.max(0, S[t.id]?.slip ?? 0)).filter((x) => x > 0);
  const wos = db.workOrders.filter((w) => w.supervisorId === u.id);
  const wosDone = wos.filter((w) => w.status === 'completed' && inPeriod(w.doneAt || (w.completedAt && `${w.completedAt}T12:00:00`), from));
  const wosOnTime = wosDone.filter((w) => (w.completedAt || dayOf(w.doneAt)) <= w.dueDate);
  const acts = (db.actions || []).filter((a) => a.assigneeId === u.id);
  const actsDone = acts.filter((a) => a.status === 'done' && inPeriod(a.doneAt, from));
  const actsOnTime = actsDone.filter((a) => dayOf(a.doneAt) <= a.dueDate);
  const revs = db.drawings.flatMap((dw) => dw.revisions.filter((r) => r.uploadedBy === u.id && inPeriod(r.uploadedAt, from)));
  const photos = (db.photos || []).filter((p) => p.uploadedBy === u.id && inPeriod(p.at, from));
  const failedQc = (db.inspections || []).filter((r) => r.kind === 'inspection' && r.result === 'fail' && inPeriod(r.at || `${r.date}T12:00:00`, from) && tasks.some((t) => t.id === r.taskId)).length;
  const activity = (db.activity || []).filter((a) => a.userId === u.id);
  const finished = done.length + wosDone.length + actsDone.length;
  const finishedOnTime = onTime.length + wosOnTime.length + actsOnTime.length;
  return {
    done: done.length,
    onTime: onTime.length,
    avgSlip: slips.length ? slips.reduce((a, b) => a + b, 0) / slips.length : 0,
    overdue: tasks.filter((t) => t.status !== 'done' && S[t.id]?.overdue).length + wos.filter(d.woOverdue).length + acts.filter(d.actionOverdue).length,
    open: tasks.filter((t) => t.status !== 'done').length,
    wosDone: wosDone.length,
    wosOnTime: wosOnTime.length,
    actsDone: actsDone.length,
    actsOnTime: actsOnTime.length,
    uploads: revs.length + photos.length,
    revs: revs.length,
    photos: photos.length,
    failedQc,
    actions: activity.filter((a) => inPeriod(a.at, from)).length,
    lastActive: activity[0]?.at || null,
    rate: finished ? Math.round((finishedOnTime / finished) * 100) : null,
    finished,
  };
}

const rateCell = (r) => (r == null ? html`<span class="muted">—</span>` : pill(r >= 85 ? 'good' : r >= 60 ? 'warning' : 'serious', `${r}%`, r >= 85 ? 'check' : 'clock'));

function peopleTab(app) {
  const { d } = app;
  const from = since(app);
  const people = d.activeUsers.map((u) => ({ u, s: statsFor(app, u, from) }));
  const sort = app.ui.oversight.sort;
  people.sort((a, b) => (sort === 'rate' ? (a.s.rate ?? 101) - (b.s.rate ?? 101) : sort === 'overdue' ? b.s.overdue - a.s.overdue : sort === 'active' ? (b.s.lastActive || '').localeCompare(a.s.lastActive || '') : a.u.name.localeCompare(b.u.name)));
  const team = people.reduce((a, { s }) => ({ fin: a.fin + s.finished, ok: a.ok + Math.round(((s.rate || 0) * s.finished) / 100), overdue: a.overdue + s.overdue, uploads: a.uploads + s.uploads }), { fin: 0, ok: 0, overdue: 0, uploads: 0 });
  const quiet = people.filter(({ s }) => !s.lastActive || Date.now() - Date.parse(s.lastActive) > 3 * 86400000);
  return html`
    <div class="tiles">
      <div class="tile"><div class="label">${icon('checkCircle')}Finished in period</div><div class="value">${team.fin}</div><div class="foot">tasks, work orders and action items</div></div>
      <div class="tile"><div class="label">${icon('clock')}On time</div><div class="value">${team.fin ? `${Math.round((team.ok / team.fin) * 100)}%` : '—'}</div><div class="foot">finished by the planned date</div></div>
      <div class="tile"><div class="label">${icon('alertCircle')}Overdue now</div><div class="value">${team.overdue}</div><div class="foot">across everyone</div></div>
      <div class="tile"><div class="label">${icon('upload')}Uploads</div><div class="value">${team.uploads}</div><div class="foot">${quiet.length ? `${plural(quiet.length, 'person', 'people')} quiet for 3+ days` : 'everyone active this week'}</div></div>
    </div>
    <div class="card flush">
      <div class="card-head"><div><h2>Performance by person</h2><div class="sub">Tasks they own, work orders they supervise and action items assigned to them. “On time” means finished by the planned date. Click a person for their full record.</div></div>
        ${select('sort', [{ value: 'name', label: 'Sort by name' }, { value: 'rate', label: 'Lowest on-time first' }, { value: 'overdue', label: 'Most overdue first' }, { value: 'active', label: 'Most recently active' }], sort, { attrs: 'data-change="ui-set" data-key="oversight.sort" aria-label="Sort"' })}</div>
      <div class="table-wrap"><table class="t wrap-head">
        <thead><tr><th>Person</th><th>Role</th><th class="num">Tasks done</th><th class="num">Avg late</th><th class="num">Work orders done</th><th class="num">Action items done</th><th class="num">Overdue now</th><th class="num">Uploads</th><th class="num">QC fails</th><th>On time</th><th>Last active</th></tr></thead>
        <tbody>${people.map(({ u, s }) => html`<tr class="click" data-action="open" data-type="person" data-id="${u.id}">
          <td><span style="display:inline-flex;align-items:center;gap:8px">${avatar(u.name)}<b style="font-weight:560">${u.name}</b></span></td>
          <td class="small">${d.roles.get(u.roleId)?.name || '—'}</td>
          <td class="num">${s.done}${s.done ? html`<span class="sub">${s.onTime} on time</span>` : ''}</td>
          <td class="num">${s.avgSlip ? `${s.avgSlip.toFixed(1)}d` : '—'}</td>
          <td class="num">${s.wosDone}${s.wosDone ? html`<span class="sub">${s.wosOnTime} on time</span>` : ''}</td>
          <td class="num">${s.actsDone}${s.actsDone ? html`<span class="sub">${s.actsOnTime} on time</span>` : ''}</td>
          <td class="num">${s.overdue ? html`<b class="crit">${s.overdue}</b>` : '0'}</td>
          <td class="num">${s.uploads}${s.uploads ? html`<span class="sub">${s.revs} dwg · ${s.photos} photo</span>` : ''}</td>
          <td class="num">${s.failedQc || '0'}</td>
          <td>${rateCell(s.rate)}</td>
          <td class="nowrap small">${s.lastActive ? html`<span data-tip="${fmtDateTime(s.lastActive)}">${timeAgo(s.lastActive)}</span>` : html`<span class="muted">never</span>`}</td>
        </tr>`)}</tbody>
      </table></div>
    </div>`;
}

function timelineRows(app, list) {
  if (!list.length) return emptyState('Nothing recorded for these filters.');
  let day = '';
  return html`<div class="list">${list.slice(0, 400).map((a) => {
    const head = dayOf(a.at) !== day ? ((day = dayOf(a.at)), html`<div class="tl-day">${fmtDate(day, { year: true })}</div>`) : '';
    const label = a.ref ? app.d.refLabel(a.ref) : null;
    return html`${head}<div class="list-item ${a.ref && label ? 'click' : ''}" ${raw(a.ref && label ? `data-action="open-ref" data-ref-type="${a.ref.type}" data-ref-id="${a.ref.id}"` : '')}>
      <span class="mono small muted nowrap" data-tip="${fmtDateTime(a.at)}">${new Date(a.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
      ${avatar(app.userName(a.userId))}
      <div class="grow"><div class="title"><b>${app.userName(a.userId)}</b> ${a.text}</div>${label ? html`<div class="meta">${label}</div>` : ''}</div>
      ${pill(...KIND_PILL[kindOf(a)])}
    </div>`;
  })}${list.length > 400 ? html`<div class="small muted" style="padding:8px">Showing the latest 400 of ${list.length}. Narrow the period or pick a person.</div>` : ''}</div>`;
}

function timelineTab(app) {
  const u = app.ui.oversight;
  const from = since(app);
  const list = (app.db.activity || []).filter((a) => inPeriod(a.at, from) && (!u.who || a.userId === u.who) && (!u.kind || kindOf(a) === u.kind));
  return html`<div class="card">
    <div class="card-head"><div><h2>Timeline</h2><div class="sub">Every change on the project, newest first, with the exact time and who made it.</div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${select('who', [{ value: '', label: 'Everyone' }, ...app.db.users.map((x) => ({ value: x.id, label: x.name }))], u.who, { attrs: 'data-change="ui-set" data-key="oversight.who" aria-label="Person"' })}
        ${select('kind', KINDS.map(([value, label]) => ({ value, label })), u.kind, { attrs: 'data-change="ui-set" data-key="oversight.kind" aria-label="Kind of event"' })}
      </div></div>
    <div class="card-body">${timelineRows(app, list)}</div>
  </div>`;
}

function completionsTab(app) {
  const { db, d } = app;
  const from = since(app);
  const who = app.ui.oversight.who;
  const tasks = db.tasks
    .filter((t) => t.status === 'done' && inPeriod(t.doneAt || `${t.actualEnd}T12:00:00`, from) && (!who || t.doneBy === who || t.ownerId === who))
    .sort((a, b) => (b.doneAt || b.actualEnd).localeCompare(a.doneAt || a.actualEnd));
  const wos = db.workOrders
    .filter((w) => w.status === 'completed' && inPeriod(w.doneAt || `${w.completedAt}T12:00:00`, from) && (!who || w.doneBy === who || w.supervisorId === who))
    .sort((a, b) => (b.doneAt || b.completedAt).localeCompare(a.doneAt || a.completedAt));
  const loc = (id) => locationLabel((db.locations || []).find((l) => l.id === id));
  const when = (ts, day) => (ts ? html`<span class="nowrap">${fmtDateTime(ts)}</span>` : html`<span class="nowrap">${fmtDate(day)}</span><span class="sub">time not recorded</span>`);
  return html`<div class="toolbar">${select('who', [{ value: '', label: 'Everyone' }, ...app.db.users.map((x) => ({ value: x.id, label: x.name }))], who, { attrs: 'data-change="ui-set" data-key="oversight.who" aria-label="Person"' })}</div>
  <div class="card flush"><div class="card-head"><div><h2>Tasks completed</h2><div class="sub">${plural(tasks.length, 'task')} — when it was marked complete, by whom, against the planned finish</div></div></div>
    ${tasks.length ? html`<div class="table-wrap"><table class="t">
      <thead><tr><th>No.</th><th>Task</th><th>Floor</th><th>Owner</th><th>Marked complete</th><th>By</th><th>Planned finish</th><th>Result</th></tr></thead>
      <tbody>${tasks.map((t) => {
        const n = d.sched.byId[t.id];
        return html`<tr class="click" data-action="open" data-type="task" data-id="${t.id}">
          <td class="mono">${t.no}</td><td class="title"><b>${t.name}</b></td><td class="small">${loc(t.locationId) || '—'}</td>
          <td class="small">${t.ownerId ? app.userName(t.ownerId) : '—'}</td>
          <td>${when(t.doneAt, t.actualEnd)}</td><td class="small">${t.doneBy ? app.userName(t.doneBy) : '—'}</td>
          <td class="nowrap">${fmtDate(n?.baselineFinish)}</td>
          <td>${(n?.slip ?? 0) > 0 ? pill('serious', `${plural(n.slip, 'day')} late`, 'clock') : pill('good', 'On time', 'check')}</td>
        </tr>`;
      })}</tbody></table></div>` : html`<div class="card-body">${emptyState('No tasks completed in this period.')}</div>`}
  </div>
  <div class="card flush" style="margin-top:16px"><div class="card-head"><div><h2>Work orders completed</h2><div class="sub">${plural(wos.length, 'work order')}</div></div></div>
    ${wos.length ? html`<div class="table-wrap"><table class="t">
      <thead><tr><th>No.</th><th>Work order</th><th>Supervisor</th><th>Completed</th><th>By</th><th>Due</th><th>Result</th></tr></thead>
      <tbody>${wos.map((w) => html`<tr class="click" data-action="open" data-type="wo" data-id="${w.id}">
        <td class="mono">${w.no}</td><td class="title"><b>${w.title}</b><span class="sub">${d.tasks.get(w.taskId)?.no || ''}</span></td>
        <td class="small">${w.supervisorId ? app.userName(w.supervisorId) : '—'}</td>
        <td>${when(w.doneAt, w.completedAt)}</td><td class="small">${w.doneBy ? app.userName(w.doneBy) : '—'}</td>
        <td class="nowrap">${fmtDate(w.dueDate)}</td>
        <td>${(w.completedAt || dayOf(w.doneAt)) > w.dueDate ? pill('serious', 'Late', 'clock') : pill('good', 'On time', 'check')}</td>
      </tr>`)}</tbody></table></div>` : html`<div class="card-body">${emptyState('No work orders completed in this period.')}</div>`}
  </div>`;
}

function uploadsTab(app) {
  const { db, d } = app;
  const from = since(app);
  const who = app.ui.oversight.who;
  const revs = db.drawings
    .flatMap((dw) => dw.revisions.map((r) => ({ dw, r })))
    .filter(({ r }) => inPeriod(r.uploadedAt, from) && (!who || r.uploadedBy === who))
    .sort((a, b) => b.r.uploadedAt.localeCompare(a.r.uploadedAt));
  const photos = (db.photos || []).filter((p) => inPeriod(p.at, from) && (!who || p.uploadedBy === who)).sort((a, b) => b.at.localeCompare(a.at));
  const loc = (id) => locationLabel((db.locations || []).find((l) => l.id === id));
  const where = (p) => {
    if (p.refType === 'tasks') return d.tasks.get(p.refId)?.no || 'task';
    if (p.refType === 'dailyLogs') return `Diary ${fmtDate(d.logs.get(p.refId)?.date)}`;
    if (p.refType === 'purchaseOrders') return d.pos.get(p.refId)?.no || 'order';
    return 'QC record';
  };
  const kb = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  return html`<div class="toolbar">${select('who', [{ value: '', label: 'Everyone' }, ...app.db.users.map((x) => ({ value: x.id, label: x.name }))], who, { attrs: 'data-change="ui-set" data-key="oversight.who" aria-label="Person"' })}</div>
  <div class="card flush"><div class="card-head"><div><h2>Drawing revisions</h2><div class="sub">${plural(revs.length, 'revision')} uploaded — with the exact time, size and review</div></div></div>
    ${revs.length ? html`<div class="table-wrap"><table class="t">
      <thead><tr><th>Drawing</th><th>Rev</th><th>Floors</th><th>Sheet</th><th>Uploaded</th><th>By</th><th>File</th><th>Review</th></tr></thead>
      <tbody>${revs.map(({ dw, r }) => html`<tr class="click" data-action="go" data-href="#/drawings/${dw.id}">
        <td><span class="mono">${dw.no}</span><span class="sub">${dw.title} · ${dw.discipline}</span></td>
        <td class="mono">${r.rev}</td>
        <td class="small">${(dw.locationIds || []).map(loc).join(', ') || dw.level || '—'}</td>
        <td class="small">${[dw.sheetSize, dw.scale].filter(Boolean).join(' · ') || '—'}</td>
        <td class="nowrap">${fmtDateTime(r.uploadedAt)}</td><td class="small">${app.userName(r.uploadedBy)}</td>
        <td class="small">${r.fileName}<span class="sub">${kb(r.size || 0)}${r.note ? ` · ${r.note}` : ''}</span></td>
        <td>${revPill(r.status, true)}${r.reviewedAt ? html`<span class="sub">${app.userName(r.reviewedBy)} · ${fmtDateTime(r.reviewedAt)}</span>` : ''}</td>
      </tr>`)}</tbody></table></div>` : html`<div class="card-body">${emptyState('No drawings uploaded in this period.')}</div>`}
  </div>
  <div class="card flush" style="margin-top:16px"><div class="card-head"><div><h2>Site photos</h2><div class="sub">${plural(photos.length, 'photo')} — when taken and when uploaded</div></div></div>
    ${photos.length ? html`<div class="table-wrap"><table class="t">
      <thead><tr><th></th><th>On</th><th>Category</th><th>Floor</th><th>Caption</th><th>Taken</th><th>Uploaded</th><th>By</th></tr></thead>
      <tbody>${photos.slice(0, 300).map((p) => html`<tr>
        <td><a href="/files/${p.file}" target="_blank" rel="noopener"><img src="/files/${p.file}" alt="${p.caption || 'Site photo'}" loading="lazy" class="ov-thumb"></a></td>
        <td class="small">${where(p)}</td><td class="small">${p.category || '—'}</td><td class="small">${loc(p.locationId) || '—'}</td>
        <td class="small">${p.caption || html`<span class="muted">—</span>`}</td>
        <td class="nowrap small">${fmtDateTime(p.takenAt)}${p.lat != null ? html`<span class="sub">${icon('mapPin')} ${p.lat}, ${p.lon}</span>` : ''}</td>
        <td class="nowrap small">${fmtDateTime(p.at)}</td><td class="small">${app.userName(p.uploadedBy)}</td>
      </tr>`)}</tbody></table></div>` : html`<div class="card-body">${emptyState('No photos in this period.')}</div>`}
  </div>`;
}

function render(app) {
  const u = app.ui.oversight;
  const body = { people: peopleTab, timeline: timelineTab, completions: completionsTab, uploads: uploadsTab }[u.tab] || peopleTab;
  return html`
    <div class="page-head"><div><h1>Oversight</h1><p>How each person is doing, and exactly when every task was completed and every file uploaded.</p></div></div>
    <div class="toolbar">
      <div class="seg" role="tablist">${TABS.map(([k, l, ic]) => html`<button class="${u.tab === k ? 'on' : ''}" data-action="ui-set" data-key="oversight.tab" data-value="${k}" aria-pressed="${u.tab === k}">${icon(ic)}${l}</button>`)}</div>
      <div class="seg">${PERIODS.map(([k, l]) => html`<button class="${u.period === k ? 'on' : ''}" data-action="ui-set" data-key="oversight.period" data-value="${k}" aria-pressed="${u.period === k}">${l}</button>`)}</div>
    </div>
    ${body(app)}`;
}

/** One person's record: figures for the period and their own timeline. */
function personDrawer(app, id) {
  const u = app.d.users.get(id);
  if (!u) return null;
  const from = since(app);
  const s = statsFor(app, u, from);
  const { db, d } = app;
  const openTasks = db.tasks.filter((t) => t.ownerId === id && t.status !== 'done');
  const openWos = db.workOrders.filter((w) => w.supervisorId === id && ['open', 'in_progress'].includes(w.status));
  const list = (db.activity || []).filter((a) => a.userId === id && inPeriod(a.at, from));
  const body = html`
    <div class="section"><h3>${PERIODS.find(([k]) => k === app.ui.oversight.period)?.[1]}</h3><dl class="kv">
      <dt>On time</dt><dd>${rateCell(s.rate)} <span class="muted small">of ${plural(s.finished, 'item')} finished</span></dd>
      <dt>Tasks completed</dt><dd>${s.done} (${s.onTime} on time${s.avgSlip ? `, late ones ${s.avgSlip.toFixed(1)} working days on average` : ''})</dd>
      <dt>Work orders completed</dt><dd>${s.wosDone} (${s.wosOnTime} on time)</dd>
      <dt>Action items done</dt><dd>${s.actsDone} (${s.actsOnTime} on time)</dd>
      <dt>Uploads</dt><dd>${plural(s.revs, 'drawing revision')}, ${plural(s.photos, 'photo')}</dd>
      <dt>QC fails on their tasks</dt><dd>${s.failedQc}</dd>
      <dt>Overdue now</dt><dd>${s.overdue ? html`<b class="crit">${s.overdue}</b>` : 'Nothing'}</dd>
      <dt>Last active</dt><dd>${s.lastActive ? fmtDateTime(s.lastActive) : 'Never'}</dd>
    </dl></div>
    <div class="section"><h3>Carrying now</h3>${openTasks.length || openWos.length ? html`<div class="list">
      ${openTasks.slice(0, 15).map((t) => html`<div class="list-item click" data-action="open" data-type="task" data-id="${t.id}"><span class="mono muted">${t.no}</span><div class="grow"><div class="title">${t.name}</div><div class="meta">finish ${fmtDate(d.sched.byId[t.id]?.finish)}</div></div>${d.sched.byId[t.id]?.overdue ? pill('serious', 'Overdue', 'clock') : ''}</div>`)}
      ${openWos.map((w) => html`<div class="list-item click" data-action="open" data-type="wo" data-id="${w.id}"><span class="mono muted">${w.no}</span><div class="grow"><div class="title">${w.title}</div><div class="meta">due ${fmtDate(w.dueDate)}</div></div>${woPill(w.status)}</div>`)}
    </div>` : html`<div class="muted small">No open tasks or work orders.</div>`}</div>
    <div class="section"><h3>What they did (${list.length})</h3>${timelineRows(app, list)}</div>`;
  return drawerLayout(app, { eyebrow: d.roles.get(u.roleId)?.name || 'Person', title: u.name, body });
}

export default {
  id: 'oversight',
  label: 'Oversight',
  icon: 'eye',
  defaults: { tab: 'people', period: '30', who: '', kind: '', sort: 'name' },
  render,
  drawers: { person: personDrawer },
  actions: {
    'open-ref': (app, el) => app.openRef({ type: el.dataset.refType, id: el.dataset.refId }, { replace: false }),
  },
};
