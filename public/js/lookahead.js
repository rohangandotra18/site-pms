// Look-ahead: the work running or due to start in the next few weeks, and what each task still needs
// before it can start — its prerequisites, an approved drawing, the materials, a work order — so the
// weekly site meeting can sort those out in time. Shared by the overview card, the Schedule page's
// Look-ahead tab and its printout. Pure: it reads the app's db and derived data (d), no DOM.

import { addDays, toDays } from './schedule.js';
import { GATE_SHORT } from './gates.js';
import { html, raw, fmtDate, pct, dateLabel } from './ui.js';

/** Readiness of a row: [pill kind, label, icon]. Order is most to least pressing. */
export const LA_STATE = {
  late: ['serious', 'Late to arrange', 'clock'],
  action: ['warning', 'Needs action', 'alertCircle'],
  waiting: ['neutral', 'Waiting', 'lock'],
  hold: ['warning', 'On hold', 'pause'],
  ready: ['good', 'Ready', 'check'],
  running: ['info', 'Running', 'halfCircle'],
};
export const LA_ORDER = ['late', 'action', 'waiting', 'hold', 'ready', 'running'];

/**
 * Rows for the window [from, from + days − 1]: every unfinished task whose forecast dates touch it.
 * Each row: { t, n, state, needs: [{ key, state: 'in_hand'|'todo', late, actBy, text, short }], flags }
 *   key      'prereq' (a task before it), 'drawing', 'materials', 'workOrder'
 *   flags    { critical, overdue, noOwner, weather: [risks], slow: [slow period names] }
 */
export function lookahead(db, d, { days = 21, from = d.today } = {}) {
  const s = d.sched;
  const to = addDays(from, days - 1);
  const rows = [];
  for (const t of d.taskList) {
    if (t.status === 'done') continue;
    const n = s.byId[t.id];
    if (!n || n.start > to || n.finish < from) continue;
    const needs = [];
    if (t.status !== 'in_progress') {
      for (const id of n.blockedBy) {
        const p = d.tasks.get(id);
        if (!p) continue;
        const pn = s.byId[id];
        // A finished prerequisite still blocks while its QC hasn't passed (when the project holds work for QC).
        const qc = p.status === 'done';
        needs.push({ key: 'prereq', id, state: 'in_hand', late: false, actBy: null, short: p.no, text: qc ? `${p.no} waiting for QC to pass` : `${p.no} ${p.status === 'not_started' ? 'not started' : 'running'} — forecast to finish ${fmtDate(pn?.finish)}` });
      }
      const g = t.status === 'not_started' ? d.gates(t.id) : null;
      for (const x of g?.gates || []) {
        if (!x.on || x.ok) continue;
        needs.push({ key: x.key, state: x.state, late: x.late, actBy: x.actBy, short: GATE_SHORT[x.key], text: x.text });
      }
    }
    const state =
      t.status === 'in_progress' ? 'running'
      : needs.some((x) => x.late) ? 'late'
      : needs.some((x) => x.state === 'todo') ? 'action'
      : t.status === 'on_hold' ? 'hold'
      : needs.length ? 'waiting'
      : 'ready';
    rows.push({
      t,
      n,
      state,
      needs,
      flags: { critical: !!n.critical, overdue: !!n.overdue, noOwner: !t.ownerId, weather: d.risksForTask(t.id), slow: n.slowPeriods || [] },
    });
  }
  rows.sort((a, b) => a.n.fES - b.n.fES || a.t.no.localeCompare(b.t.no, undefined, { numeric: true }));
  const counts = Object.fromEntries(LA_ORDER.map((k) => [k, 0]));
  for (const r of rows) counts[r.state] += 1;
  return { from, to, days, rows, counts };
}

/** The window's days: { iso, off (schedule offset), working, dow, dayNo, monthStart }. */
export function lookaheadDays(d, from, days) {
  const s = d.sched;
  const cal = s.calendar;
  const out = [];
  for (let i = 0; i < days; i++) {
    const iso = addDays(from, i);
    const off = toDays(iso) - s.startDay;
    const dt = new Date(`${iso}T00:00:00`);
    out.push({ iso, off, working: cal.isWorking(off), dow: dt.getDay(), dayNo: dt.getDate(), monthStart: i === 0 || dt.getDate() === 1 });
  }
  return out;
}

/** Does the row's task work on this day (inside its forecast dates, on a working day)? */
export const worksOn = (row, day) => day.working && day.iso >= row.n.start && day.iso <= row.n.finish;

/** What a row still needs, in a few words ("after T-018 · needs drawing by 13 Nov (late), materials (on order)"). */
export function needsText(r) {
  if (r.state === 'running') return r.flags.overdue ? 'running late' : 'running';
  if (!r.needs.length) return r.state === 'hold' ? 'on hold' : 'ready to start';
  const after = r.needs.filter((x) => x.key === 'prereq').map((x) => x.short);
  const gates = r.needs
    .filter((x) => x.key !== 'prereq')
    .map((x) => `${x.short}${x.actBy ? ` by ${fmtDate(x.actBy)}${x.late ? ' (late)' : ''}` : x.state === 'in_hand' ? (x.key === 'drawing' ? ' (under review)' : ' (on order)') : ''}`);
  return [after.length ? `after ${after.join(', ')}` : '', gates.length ? `needs ${gates.join(', ')}` : ''].filter(Boolean).join(' · ');
}

/** Print styles for lookaheadPrint (a day grid; works in portrait and landscape). */
export const LA_PRINT_CSS = `.la td.d{width:12px;padding:0;border-color:#dde1e7}.la td.d.w{background:#2a78d6}.la td.d.w.late,.la td.d.w.action{background:#e08a1e}.la td.d.off{background:#eef0f3}.la th.d{width:12px;padding:1px 0;text-align:center;font-weight:500;font-size:8.5px}.la .muted{color:#666;font-size:9.5px}
.pill{display:inline-block;padding:0 6px;border-radius:9px;font-size:9.5px;font-weight:650;border:1px solid;white-space:nowrap}.pill.good{color:#137a4c}.pill.info{color:#1d5fae}.pill.warning{color:#9a5b00}.pill.serious,.pill.critical{color:#b42318}.pill.neutral{color:#555}`;

/** The look-ahead as a printable table: a row per task, a column per day. Returns trusted HTML. */
export function lookaheadPrint(app, d, L, rows = L.rows) {
  if (!rows.length) return '<p class="muted">Nothing is running or due to start in this window.</p>';
  const dl = lookaheadDays(d, L.from, L.days);
  const head = dl.map((x) => html`<th class="d">${x.monthStart ? html`<b>${dateLabel(new Date(`${x.iso}T00:00:00`), { month: 'short' })}</b><br>` : ''}${x.dayNo}</th>`);
  const body = rows.map((r) => {
    const cells = dl.map((x) => `<td class="d${x.working ? '' : ' off'}${worksOn(r, x) ? ` w ${r.state}` : ''}"></td>`).join('');
    const who = r.t.ownerId ? app.userName(r.t.ownerId) : 'No owner';
    return html`<tr><td>${r.t.no}</td><td>${r.t.name}${r.flags.critical ? ' ◆' : ''}<div class="muted">${who} · ${fmtDate(r.n.start)} – ${fmtDate(r.n.finish)}</div></td>${raw(cells)}<td><span class="pill ${LA_STATE[r.state][0]}">${LA_STATE[r.state][1]}</span><div class="muted">${r.state === 'running' ? `${pct(r.n.progress)} done${r.flags.overdue ? ' · running late' : ''}` : needsText(r)}</div></td></tr>`;
  });
  return String(html`<table class="la"><thead><tr><th>No.</th><th>Task</th>${head}<th style="width:24%">Readiness</th></tr></thead><tbody>${body}</tbody></table>
    <div class="note" style="color:#555;font-size:10px;margin-top:4px">Blue: forecast working days · orange: something still has to be arranged · grey: non-working days · ◆ on the critical path.</div>`);
}
