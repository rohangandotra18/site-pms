// Pace & forecast: how fast the site is really working, when it will finish at that pace,
// how much schedule buffer is left, and every task's due date, completion and buffer.
import { html, raw, icon, pill, fmtDate, relDay, plural, progressCell, emptyState, meter, pct } from '../ui.js';
import { barChart } from '../charts.js';
import { computePace, taskBuffers, finishAtPace, phaseForecast } from '../pace.js';
import { diffDays } from '../schedule.js';

const f2 = (n) => (Number.isFinite(n) ? n.toFixed(2) : '—');
const STATE = {
  ok: ['good', 'On track', 'check'],
  risk: ['warning', 'Little buffer', 'alertCircle'],
  overdue: ['critical', 'Overdue', 'clock'],
  late: ['serious', 'Late', 'clock'],
  done_ok: ['good', 'Done on time', 'checkCircle'],
  done_late: ['serious', 'Done late', 'checkCircle'],
};
const ZONE = { good: ['good', 'Buffer healthy', 'check'], warning: ['warning', 'Watch the buffer', 'alertCircle'], critical: ['critical', 'Buffer in trouble', 'alert'] };
const TABS = [
  ['open', 'Open', (r) => !r.state.startsWith('done')],
  ['late', 'Overdue or late', (r) => r.state === 'overdue' || r.state === 'late'],
  ['risk', 'Little buffer', (r) => r.state === 'risk'],
  ['done', 'Done', (r) => r.state.startsWith('done')],
  ['all', 'All', () => true],
];
const daysWord = (n) => `${Math.abs(n)} ${Math.abs(n) === 1 ? 'day' : 'days'}`;

/** The task list as currently filtered and sorted. */
function listRows(app) {
  const u = app.ui.forecast;
  const rows = taskBuffers(app.d.taskList, app.d.sched);
  const tab = TABS.find(([k]) => k === u.tab) || TABS[0];
  const q = (u.q || '').trim().toLowerCase();
  return rows
    .filter(tab[2])
    .filter((r) => !q || `${r.t.no} ${r.t.name} ${r.t.ownerId ? app.userName(r.t.ownerId) : ''} ${app.d.phases.get(r.t.phaseId)?.name || ''}`.toLowerCase().includes(q))
    .sort((a, b) => (u.sort === 'buffer' ? (a.buffer ?? 1e9) - (b.buffer ?? 1e9) : u.sort === 'late' ? b.vsDue - a.vsDue : a.due.localeCompare(b.due)) || String(a.t.no).localeCompare(String(b.t.no), undefined, { numeric: true }));
}

/**
 * Where time can be won back: ready work on (or near) the critical path that hasn't started, urgent work with
 * no owner, and the critical tasks slipping most. Each list is short and ordered by how much it matters.
 */
function catchUp(app) {
  const { d } = app;
  const s = d.sched;
  const open = d.taskList.filter((t) => t.status !== 'done');
  const node = (t) => s.byId[t.id];
  const ready = open.filter((t) => t.status === 'not_started' && node(t).state === 'ready').sort((a, b) => node(a).float - node(b).float || node(a).fES - node(b).fES);
  const startNow = ready.filter((t) => node(t).float <= 5).slice(0, 5);
  const unowned = open.filter((t) => !t.ownerId && (node(t).critical || node(t).overdue || node(t).state === 'ready')).sort((a, b) => node(a).float - node(b).float).slice(0, 5);
  const slipping = open.filter((t) => node(t).critical && node(t).slip > 0).sort((a, b) => node(b).slip - node(a).slip).slice(0, 5);
  const groups = [
    ['Start these now', 'Ready to start and on or near the critical path — every day they wait can push handover.', startNow, (t) => (node(t).float <= 0 ? 'critical path' : `${plural(node(t).float, 'day')} of buffer`), 'play'],
    ['Give these an owner', 'Urgent or ready work that nobody is responsible for.', unowned, (t) => (node(t).overdue ? 'overdue' : node(t).critical ? 'critical path' : 'ready to start'), 'user'],
    ['Biggest slips on the critical path', 'These are running furthest behind their planned finish.', slipping, (t) => `+${plural(node(t).slip, 'day')} vs plan`, 'clock'],
  ].filter(([, , list]) => list.length);
  if (!groups.length) return '';
  const manager = app.can('manage');
  return html`<div class="card catchup" style="margin-bottom:18px">
    <div class="card-head"><div><h2>How to catch up</h2><div class="sub">Where time can be won back right now.</div></div></div>
    <div class="card-body"><div class="cu-grid">${groups.map(([title, sub, list, why, ic]) => html`<div class="cu-col">
      <h3>${icon(ic)}${title}</h3><p>${sub}</p>
      <div class="list">${list.map((t) => html`<div class="list-item">
        <div class="grow click" data-action="open" data-type="task" data-id="${t.id}"><div class="title"><span class="mono muted">${t.no}</span> ${t.name}</div><div class="meta">${why(t)}${t.ownerId ? ` · ${app.userName(t.ownerId)}` : ''}</div></div>
        ${manager ? html`<button class="btn sm" data-action="ai-new" data-assignee="${t.ownerId || ''}" data-ref-type="tasks" data-ref-id="${t.id}" data-title="${`${title === 'Give these an owner' ? 'Take ownership of' : title === 'Start these now' ? 'Start' : 'Recover time on'} ${t.no} ${t.name}`}" data-tip="Assign someone to act on this, with a date and time">${icon('plus')}Assign</button>` : ''}
      </div>`)}</div>
    </div>`)}</div></div>
  </div>`;
}

function render(app) {
  const { db, d } = app;
  const u = app.ui.forecast;
  const s = d.sched;
  const tasks = d.taskList;
  if (!tasks.length) return html`<div class="page-head"><div><h1>Pace & forecast</h1><p>Add tasks to the schedule to see the pace and forecast.</p></div></div>${emptyState('No tasks yet.', 'Add tasks under Schedule & tasks.', 'schedule')}`;
  const P = computePace(db.project, tasks, s);
  const rows = taskBuffers(tasks, s);
  const tab = TABS.find(([k]) => k === u.tab) || TABS[0];
  const shown = listRows(app);

  const late = diffDays(P.finish.expected, P.finish.target); // calendar days after the target
  const zone = ZONE[P.buffer.zone];
  const needOk = P.pace.blended >= P.pace.needed;
  const trend = P.pace.trend;
  const bars = P.weeks.map((w) => ({
    label: fmtDate(w.from).replace(/\s\d{4}$/, ''),
    value: Math.round(w.pace * 100) / 100,
    color: w.pace >= P.pace.needed ? 'var(--series-3)' : 'var(--series-2)',
    tip: `${fmtDate(w.from)} – ${fmtDate(w.to)}\n${f2(w.pace)} task-days per working day\n${f2(w.earned)} task-days done in ${plural(w.workDays, 'working day')}`,
  }));

  return html`
    <div class="page-head">
      <div><h1>Pace & forecast</h1><p>How fast the site is really working, when the building will be finished at that pace, and how much schedule buffer is left.</p></div>
      <div class="page-actions">${app.can('admin') ? html`<button class="btn" data-action="go" data-href="#/admin" data-tab="project">${icon('flag')}${P.finish.targetSet ? 'Change target date' : 'Set target handover'}</button>` : ''}</div>
    </div>
    ${app.scoped ? html`<div class="notice warn" style="margin-bottom:16px">${icon('eye')}<div>You see only your own part of the project, so these figures cover <b>your tasks only</b>, not the whole building.</div></div>` : ''}
    ${P.finish.targetSet ? '' : html`<div class="notice info" style="margin-bottom:16px">${icon('info')}<div>No contractual handover date is set, so the target is the planned finish plus a ${P.buffer.pct}% buffer: <b>${fmtDate(P.finish.target, { year: true })}</b>.${app.can('admin') ? ' Set the real date under Admin → Project settings.' : ''}</div></div>`}
    <div class="tiles">
      <div class="tile"><div class="label">${icon('flag')}Expected completion</div><div class="value">${fmtDate(P.finish.expected, { year: true })}</div>
        <div class="foot">${late > 0 ? pill('critical', `${daysWord(late)} after target`, 'clock') : pill('good', `${daysWord(late)} before target`, 'check')}<span>Range ${fmtDate(P.finish.optimistic)} – ${P.finish.pessimistic ? fmtDate(P.finish.pessimistic, { year: true }) : 'open'}</span></div></div>
      <div class="tile"><div class="label">${icon('chart')}Current pace</div><div class="value">${f2(P.pace.blended)} <small>task-days / day</small></div>
        <div class="foot">${needOk ? pill('good', 'Fast enough', 'check') : pill('serious', `Need ${f2(P.pace.needed)}`, 'alertCircle')}${trend != null ? html`<span>${trend >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(trend * 100))}% vs 2 weeks before</span>` : ''}</div></div>
      <div class="tile"><div class="label">${icon('schedule')}Schedule performance</div><div class="value">${P.spi == null ? '—' : f2(P.spi)}</div>
        <div class="foot">${P.spi != null && P.spi < 0.9 ? pill('serious', 'Behind plan', 'clock') : P.spi != null ? pill('good', 'On plan', 'check') : ''}<span>${pct(P.progress * 100)} done vs ${pct(P.plannedPct * 100)} planned</span></div></div>
      <div class="tile"><div class="label">${icon('shield')}Project buffer left</div><div class="value">${P.buffer.left} <small>working days</small></div>
        <div class="foot">${pill(...zone)}<span>${pct(P.buffer.used * 100)} of ${P.buffer.size > 0 ? plural(P.buffer.size, 'day') : 'buffer'} used</span></div></div>
    </div>

    <div class="grid side" style="margin-bottom:18px">
      <div class="card">
        <div class="card-head"><div><h2>Weekly pace — last ${P.weeks.length} weeks</h2><div class="sub">Task-days of work completed per working day. Green weeks were fast enough to hit the target (${f2(P.pace.needed)} needed).</div></div></div>
        <div class="card-body">${bars.length ? raw(barChart(bars, { height: 210, yFmt: (v) => v.toFixed(1) })) : emptyState('No completed work yet.', 'The pace appears once tasks have been started.', 'chart')}</div>
      </div>
      <div class="stack">
      <div class="card">
        <div class="card-head"><div><h2>Buffer vs progress</h2><div class="sub">The buffer you can afford to use grows as the work gets done.</div></div></div>
        <div class="card-body">
          <div class="fever">
            <div><span>Work complete</span><b>${pct(P.progress * 100)}</b></div>${meter(P.progress * 100, { cls: 'good' })}
            <div><span>Buffer used</span><b>${pct(P.buffer.used * 100)}</b></div>${meter(P.buffer.used * 100, { cls: `zone-${P.buffer.zone}` })}
            <div class="small muted">At ${pct(P.progress * 100)} done, using up to ${pct(P.buffer.greenLine * 100)} of the buffer is healthy; over ${pct(Math.min(1, P.buffer.redLine) * 100)} needs action.</div>
          </div>
        </div>
      </div>
      <div class="card whatif">
        <div class="card-head"><div><h2>What if the pace changed?</h2><div class="sub">Try more crews, overtime or a slowdown: see the finish date move.</div></div></div>
        <div class="card-body">
          <label class="wi-label" for="wi-range">Pace: <b data-wi="pct">100%</b> of today's (<span data-wi="pace">${f2(P.pace.blended)}</span> task-days / day)</label>
          <input type="range" id="wi-range" min="50" max="200" step="5" value="${u.wi || 100}" data-wi="range" data-key="forecast.whatif" aria-label="Pace as a percent of the current pace">
          <div class="wi-scale"><span>50%</span><span>100%</span><span>150%</span><span>200%</span></div>
          <div class="wi-out">
            <div><span>Expected finish</span><b data-wi="finish">${fmtDate(P.finish.expected, { year: true })}</b></div>
            <div><span>Buffer left</span><b data-wi="buffer">${P.buffer.left} working days</b></div>
          </div>
          <div class="small muted" data-wi="note">The pace needed to hit the target is ${Number.isFinite(P.pace.needed) && P.pace.blended > 0 ? `${Math.round((P.pace.needed / P.pace.blended) * 100)}% of today's` : 'not reachable'}.</div>
        </div>
      </div>
      </div>
    </div>

    ${app.scoped ? '' : catchUp(app)}
    <div style="margin-bottom:18px">
      <div class="card">
        <div class="card-head"><div><h2>Phases — due, forecast and buffer</h2><div class="sub">Due = the phase's planned finish. Buffer = the smallest buffer of its open tasks.</div></div></div>
        <div class="table-wrap"><table class="t compact">
          <thead><tr><th>Phase</th><th>Completion</th><th>Due</th><th>Forecast / done</th><th class="num">vs due</th><th class="num">Buffer</th><th>Status</th></tr></thead>
          <tbody>${phaseForecast(d.phaseList, tasks, s).map((r) => html`<tr class="click" data-action="ui-set" data-key="forecast.q" data-value="${r.phase.name}" data-tip="Show this phase's tasks below">
            <td class="title"><b>${r.phase.name}</b><span class="sub">${r.done}/${r.count} done</span></td>
            <td>${progressCell(r.progress)}</td>
            <td class="nowrap">${fmtDate(r.due)}</td>
            <td class="nowrap">${fmtDate(r.finish)}</td>
            <td class="num"><span class="${r.vsDue > 0 ? 'late-txt' : r.vsDue < 0 ? 'early-txt' : ''}">${r.vsDue === 0 ? 'on day' : `${r.vsDue > 0 ? '+' : '−'}${Math.abs(r.vsDue)} d`}</span></td>
            <td class="num">${r.buffer == null ? html`<span class="muted">—</span>` : html`<span class="buf ${r.buffer <= 0 ? 'zero' : r.buffer <= 3 ? 'low' : ''}">${r.buffer} d</span>`}</td>
            <td><div class="chips">${pill(...STATE[r.state])}</div></td>
          </tr>`)}</tbody>
        </table></div>
      </div>
    </div>

    <details class="card how" ${raw(u.how ? 'open' : '')} style="margin-bottom:18px">
      <summary class="card-head"><h2>How the forecast is worked out</h2><span class="sub">${icon('chevronDown')}</span></summary>
      <div class="card-body"><dl class="kv wide">
        <dt>Total work</dt><dd>${Math.round(P.total)} task-days (each task counts its planned working days)</dd>
        <dt>Done so far</dt><dd>${f2(P.earned)} task-days · ${f2(P.remaining)} left</dd>
        <dt>Pace — whole project</dt><dd>${f2(P.pace.overall)} per working day</dd>
        <dt>Pace — last 4 weeks</dt><dd>${f2(P.pace.recent)} per working day</dd>
        <dt>Pace used</dt><dd><b>${f2(P.pace.blended)}</b> = 60% recent + 40% whole project · likely range ±${f2(P.pace.spread)} (weekly swing ±${f2(P.pace.sd)})</dd>
        <dt>Planned pace</dt><dd>${f2(P.pace.planned)} · needed from today to hit the target: ${Number.isFinite(P.pace.needed) ? f2(P.pace.needed) : 'not possible — the target has passed'}</dd>
        <dt>At this pace</dt><dd>${P.finish.pace ? fmtDate(P.finish.pace, { year: true }) : 'no pace yet'} (remaining work ÷ pace, in working days)</dd>
        <dt>Critical path</dt><dd>${fmtDate(P.finish.cpm, { year: true })} (longest chain of prerequisites at planned durations)</dd>
        <dt>Expected</dt><dd><b>${fmtDate(P.finish.expected, { year: true })}</b> — the later of the two; ${P.finish.limitedBy === 'pace' ? 'the site’s pace is the limit right now' : P.finish.limitedBy === 'path' ? 'the critical path is the limit right now' : 'no work measured yet, so the critical path is used'}</dd>
        <dt>Planned finish</dt><dd>${fmtDate(P.finish.baseline, { year: true })}</dd>
        <dt>Target handover</dt><dd>${fmtDate(P.finish.target, { year: true })}${P.finish.targetSet ? '' : ` (planned finish + ${P.buffer.pct}%)`}</dd>
      </dl></div>
    </details>

    <div class="card-head" style="padding:0 0 10px"><div><h2>Tasks — due dates, completion and buffer</h2><div class="sub">Due = planned finish. Late = forecast to finish after its due date; overdue = due date has passed. Buffer = working days a task can slip before the handover moves, and the latest day it can finish.</div></div></div>
    <div class="toolbar">
      <div class="seg">${TABS.map(([k, l, fn]) => html`<button class="${tab[0] === k ? 'on' : ''}" data-action="ui-set" data-key="forecast.tab" data-value="${k}">${l} <span class="count ${k === 'late' && rows.some(fn) ? 'alert' : ''}">${rows.filter(fn).length}</span></button>`)}</div>
      <label class="search">${icon('search')}<input type="search" placeholder="Search tasks, owners or phases" value="${u.q || ''}" data-input="ui-set" data-key="forecast.q" aria-label="Search tasks"></label>
      <button class="btn" data-action="fc-csv" data-tip="Download this list as a spreadsheet (CSV) — opens in Excel or Google Sheets">${icon('download')}Export</button>
      <select data-change="ui-set" data-key="forecast.sort" aria-label="Sort">${[['due', 'Sort by due date'], ['buffer', 'Least buffer first'], ['late', 'Most late first']].map(([v, l]) => html`<option value="${v}" ${raw(u.sort === v ? 'selected' : '')}>${l}</option>`)}</select>
    </div>
    <div class="card flush">${shown.length
      ? html`<div class="table-wrap"><table class="t">
        <thead><tr><th>No.</th><th>Task</th><th>Owner</th><th>Completion</th><th>Due</th><th>Forecast / finished</th><th class="num">vs due</th><th class="num">Buffer</th><th>Status</th></tr></thead>
        <tbody>${shown.map((r) => html`<tr class="click" data-action="open" data-type="task" data-id="${r.t.id}">
          <td class="mono">${r.t.no}</td>
          <td class="title"><b>${r.t.name}</b><span class="sub">${d.phases.get(r.t.phaseId)?.name || ''}</span></td>
          <td class="nowrap">${r.t.ownerId ? app.userName(r.t.ownerId) : html`<span class="muted">—</span>`}</td>
          <td>${progressCell(r.progress)}</td>
          <td class="nowrap">${fmtDate(r.due)}${r.state.startsWith('done') ? '' : html`<span class="sub">${relDay(r.due)}</span>`}</td>
          <td class="nowrap">${fmtDate(r.finish)}<span class="sub">${r.state.startsWith('done') ? 'finished' : 'forecast'}</span></td>
          <td class="num"><span class="${r.vsDue > 0 ? 'late-txt' : r.vsDue < 0 ? 'early-txt' : ''}">${r.vsDue === 0 ? 'on day' : `${r.vsDue > 0 ? '+' : '−'}${Math.abs(r.vsDue)} d`}</span></td>
          <td class="num nowrap">${r.buffer == null ? html`<span class="muted">—</span>` : html`<span class="buf ${r.buffer <= 0 ? 'zero' : r.buffer <= 3 ? 'low' : ''}" data-tip="${`Can slip ${plural(r.buffer, 'working day')} before handover moves`}">${r.buffer} d</span><span class="sub">latest ${fmtDate(r.latest)}</span>`}</td>
          <td><div class="chips">${pill(...STATE[r.state])}</div></td>
        </tr>`)}</tbody></table></div>`
      : emptyState('No tasks here.', '', 'schedule')}</div>`;
}

export default {
  id: 'forecast',
  label: 'Pace & forecast',
  icon: 'chart',
  defaults: { tab: 'open', q: '', sort: 'due', how: '', wi: 100 },
  render,
  // The what-if slider updates its numbers in place (no full redraw, so dragging stays smooth).
  mount(app, root) {
    const range = root.querySelector('[data-wi="range"]');
    if (!range || !app.d.taskList.length) return;
    const P = computePace(app.db.project, app.d.taskList, app.d.sched);
    const out = (k) => root.querySelector(`[data-wi="${k}"]`);
    const update = () => {
      app.ui.forecast.wi = range.value;
      const f = Number(range.value) / 100;
      const r = finishAtPace(P, app.d.sched, P.pace.blended * f);
      out('pct').textContent = `${range.value}%`;
      out('pace').textContent = f2(P.pace.blended * f);
      out('finish').textContent = r.finish ? fmtDate(r.finish, { year: true }) : '—';
      out('buffer').textContent = r.bufferLeft == null ? '—' : `${r.bufferLeft} working days`;
      out('buffer').className = r.bufferLeft < 0 ? 'late-txt' : 'early-txt';
      out('note').textContent = r.limitedByPath ? 'At this pace the critical path (the chain of prerequisites) sets the finish — more pace alone won’t bring it earlier.' : `The pace needed to hit the target is ${Number.isFinite(P.pace.needed) && P.pace.blended > 0 ? `${Math.round((P.pace.needed / P.pace.blended) * 100)}% of today's` : 'not reachable'}.`;
    };
    range.addEventListener('input', update);
    update();
  },
  actions: {
    'fc-csv': (app) => {
      const rows = listRows(app);
      const cell = (v) => {
        const s = String(v ?? '');
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const head = ['No.', 'Task', 'Phase', 'Owner', 'Completion %', 'Planned start', 'Due (planned finish)', 'Forecast / actual finish', 'Days vs due', 'Buffer (working days)', 'Latest finish', 'Status'];
      const label = { ok: 'On track', risk: 'Little buffer', late: 'Late', overdue: 'Overdue', done_ok: 'Done on time', done_late: 'Done late' };
      const lines = [head, ...rows.map((r) => [r.t.no, r.t.name, app.d.phases.get(r.t.phaseId)?.name || '', r.t.ownerId ? app.userName(r.t.ownerId) : '', Math.round(r.progress), r.n.baselineStart, r.due, r.finish, r.vsDue, r.buffer ?? '', r.latest || '', label[r.state]])].map((l) => l.map(cell).join(','));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
      a.download = `task-due-dates-and-buffer-${app.d.today}.csv`;
      document.body.append(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      app.toast(`${plural(rows.length, 'task')} exported.`);
    },
  },
};
