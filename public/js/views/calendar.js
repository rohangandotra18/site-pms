// Team calendar: everyone's work on one calendar — action items (with times), the schedule tasks they own
// and the work orders they supervise. Week (a row per person), Month, and an Agenda list for phones.
// Managers click an empty day to assign work to that person on that day.
import { html, raw, icon, fmtDate, fmtTime, dateLabel, plural, initials, avatarHue, emptyState, withOrig, printDoc, esc } from '../ui.js';
import { addDays, toDays } from '../schedule.js';
import { actionForm } from './mywork.js';

const KINDS = [
  ['actions', 'Assigned work', 'task'],
  ['tasks', 'Schedule tasks', 'schedule'],
  ['wos', 'Work orders', 'workorders'],
];
const weekStart = (iso) => addDays(iso, -((new Date(`${iso}T00:00:00`).getDay() + 6) % 7)); // Monday
const monthStart = (iso) => `${iso.slice(0, 8)}01`;

/** Everything on the calendar as { kind, type, id, no, title, personId, start, end, startTime, endTime, tone, hours }. */
function events(app) {
  const { db, d } = app;
  const s = d.sched;
  const out = [];
  for (const a of db.actions || []) {
    if (a.status === 'cancelled' || !a.assigneeId) continue;
    const overdue = d.actionOverdue(a);
    out.push({ kind: 'actions', type: 'action', id: a.id, no: a.no, title: a.title, personId: a.assigneeId, start: a.startDate || a.dueDate, end: a.dueDate, startTime: a.startTime, endTime: a.dueTime, hours: a.estHours || 0, tone: a.status === 'done' ? 'done' : overdue ? 'late' : a.priority === 'urgent' || a.priority === 'high' ? 'hot' : 'open' });
  }
  for (const t of db.tasks) {
    const n = s.byId[t.id];
    if (!n || !t.ownerId || n.duration <= 0) continue;
    const done = t.status === 'done';
    out.push({ kind: 'tasks', type: 'task', id: t.id, no: t.no, title: t.name, personId: t.ownerId, start: done && t.actualStart ? t.actualStart : n.start, end: done && t.actualEnd ? t.actualEnd : n.finish, tone: done ? 'done' : n.overdue ? 'late' : n.critical ? 'hot' : 'task' });
  }
  for (const w of db.workOrders) {
    if (!w.supervisorId || w.status === 'cancelled') continue;
    out.push({ kind: 'wos', type: 'wo', id: w.id, no: w.no, title: w.title, personId: w.supervisorId, start: w.startDate, end: w.dueDate, tone: w.status === 'completed' ? 'done' : d.woOverdue(w) ? 'late' : 'wo' });
  }
  return out.filter((e) => e.start && e.end && e.start <= e.end);
}

const timeLabel = (e) => (e.startTime && e.start === e.end ? `${fmtTime(e.startTime)}${e.endTime ? `–${fmtTime(e.endTime)}` : ''}` : e.endTime ? `by ${fmtTime(e.endTime)}` : e.startTime ? `from ${fmtTime(e.startTime)}` : '');
const KIND_IC = Object.fromEntries(KINDS.map(([k, , ic]) => [k, ic]));
const chip = (e, extra = '', short = false) =>
  html`<button type="button" class="ev ev-${e.tone} ${extra} ${timeLabel(e) ? 'timed' : ''}" data-action="open" data-type="${e.type}" data-id="${e.id}" data-tip="${`${e.no} ${e.title}${timeLabel(e) ? `\n${timeLabel(e)}` : ''}\n${fmtDate(e.start)}${e.end !== e.start ? ` – ${fmtDate(e.end)}` : ''}`}">${icon(KIND_IC[e.kind])}${timeLabel(e) ? html`<b>${short ? fmtTime(e.startTime || e.endTime) : timeLabel(e)}</b>` : ''}<span>${e.title}</span></button>`;

function render(app) {
  const { d } = app;
  const u = app.ui.calendar;
  const manager = app.can('manage');
  const me = app.user?.id;
  if (!u.anchor) u.anchor = d.today;
  if (u.person == null) u.person = manager ? 'all' : me;
  const mode = u.mode || (matchMedia('(max-width: 760px)').matches ? 'agenda' : 'week');
  const hidden = new Set((u.hide || '').split(',').filter(Boolean));
  const people = d.activeUsers.filter((p) => u.person === 'all' || p.id === u.person);
  const ids = new Set(people.map((p) => p.id));
  const all = events(app).filter((e) => !hidden.has(e.kind) && ids.has(e.personId));
  const cal = d.sched.calendar;
  const off = (iso) => toDays(iso) - d.sched.startDay;
  const working = (iso) => cal.isWorking(off(iso));

  // Range shown.
  let from;
  let to;
  if (mode === 'week') {
    from = weekStart(u.anchor);
    to = addDays(from, 6);
  } else if (mode === 'month') {
    from = weekStart(monthStart(u.anchor));
    const m = monthStart(u.anchor);
    const next = monthStart(addDays(m, 32));
    to = addDays(weekStart(addDays(next, -1)), 6);
  } else {
    from = u.anchor;
    to = addDays(from, 13);
  }
  const days = [];
  for (let x = from; x <= to; x = addDays(x, 1)) days.push(x);
  const inRange = all.filter((e) => e.end >= from && e.start <= to);
  const title =
    mode === 'month'
      ? dateLabel(new Date(`${u.anchor}T00:00:00`), { month: 'long', year: 'numeric' })
      : `${fmtDate(from)} – ${fmtDate(to, { year: true })}`;

  const head = html`
    <div class="page-head">
      <div><h1>Calendar</h1><p>Everyone's work in one place: assigned work with its times, the schedule tasks each person owns and the work orders they supervise.${manager ? ' Click an empty day to assign work; drag assigned work to move it to another day or person.' : ' Drag your own items to move them.'}</p></div>
      <div class="page-actions"><button class="btn" data-action="cal-print" data-tip="Print this week as a roster: a row per person, a column per day">${icon('file')}Print week</button><button class="btn" data-action="cal-ics" data-tip="Download a calendar file (.ics) to open on a phone or in Google / Outlook calendar">${icon('download')}Add to phone calendar</button>${manager || !app.readOnly ? html`<button class="btn primary" data-action="cal-assign" data-person="${u.person === 'all' ? '' : u.person}" data-date="${d.today}">${icon('plus')}${manager ? 'Assign work' : 'Add to my calendar'}</button>` : ''}</div>
    </div>
    <div class="toolbar cal-bar">
      <div class="cal-nav">
        <button class="btn icon" data-action="cal-shift" data-dir="-1" aria-label="Previous">${icon('arrowLeft')}</button>
        <button class="btn" data-action="cal-today">Today</button>
        <button class="btn icon" data-action="cal-shift" data-dir="1" aria-label="Next">${icon('arrowRight')}</button>
        <h2 class="cal-title">${title}</h2>
      </div>
      <div class="grow"></div>
      <select data-change="ui-set" data-key="calendar.person" aria-label="Person"><option value="all" ${raw(u.person === 'all' ? 'selected' : '')}>Everyone (${d.activeUsers.length})</option>${d.activeUsers.map((p) => html`<option value="${p.id}" ${raw(u.person === p.id ? 'selected' : '')}>${p.name}${p.id === me ? ' (me)' : ''}</option>`)}</select>
      <div class="seg">${[['week', 'Week'], ['month', 'Month'], ['agenda', 'Agenda']].map(([k, l]) => html`<button class="${mode === k ? 'on' : ''}" data-action="ui-set" data-key="calendar.mode" data-value="${k}">${l}</button>`)}</div>
    </div>
    <div class="cal-legend">${KINDS.map(([k, l, ic]) => html`<button type="button" class="cal-kind ${hidden.has(k) ? 'off' : ''}" data-action="cal-kind" data-kind="${k}" aria-pressed="${hidden.has(k) ? 'false' : 'true'}">${icon(ic)}${l}</button>`)}
      <span class="cal-key"><i class="ev-late"></i>Overdue</span><span class="cal-key"><i class="ev-hot"></i>Urgent / critical</span><span class="cal-key"><i class="ev-done"></i>Done</span></div>`;

  if (mode === 'week') return html`${head}${weekView(app, people, days, inRange, working, manager)}`;
  if (mode === 'month') return html`${head}${monthView(app, days, inRange, working, manager)}`;
  return html`${head}${agendaView(app, days, inRange)}`;
}

function weekView(app, people, days, evs, working, manager) {
  const { d } = app;
  const dayH = Number(app.db.project.dayHours) || 8;
  const lanes = people.map((p) => {
    const mine = evs.filter((e) => e.personId === p.id).sort((a, b) => a.start.localeCompare(b.start) || (a.startTime || a.endTime || '99').localeCompare(b.startTime || b.endTime || '99'));
    const hours = mine.filter((e) => e.kind === 'actions' && e.tone !== 'done').reduce((h, e) => h + Number(e.hours || 0), 0);
    const open = mine.filter((e) => e.tone !== 'done').length;
    // Estimated hours per day (multi-day work is spread over its working days); more than a working day is flagged.
    const perDay = Object.fromEntries(days.map((x) => [x, 0]));
    for (const e of mine) {
      if (e.kind !== 'actions' || e.tone === 'done' || !e.hours) continue;
      const span = [];
      for (let x = e.start; x <= e.end; x = addDays(x, 1)) if (working(x) || e.start === e.end) span.push(x);
      for (const x of span) if (x in perDay) perDay[x] += Number(e.hours) / span.length;
    }
    return html`<div class="cal-row">
      <div class="cal-who"><span class="avatar" style="--av-h:${avatarHue(p.name)}">${initials(p.name)}</span><div><b>${p.name}</b><span>${d.roles.get(p.roleId)?.name || ''}</span><span class="cal-load ${open >= 6 ? 'busy' : ''}">${plural(open, 'item')}${hours ? ` · ${hours} h` : ''}</span></div></div>
      <div class="cal-lane">
        <div class="cal-bg">${days.map((day) => html`<div class="${working(day) ? '' : 'off'} ${day === d.today ? 'today' : ''}" data-drop-date="${day}" data-drop-person="${p.id}">${perDay[day] >= 0.5 ? html`<span class="cal-hrs ${perDay[day] > dayH ? 'over' : ''}" data-tip="${`${p.name}: about ${Math.round(perDay[day] * 10) / 10} h of assigned work on ${fmtDate(day)}${perDay[day] > dayH ? ` — more than a ${dayH} h working day` : ''}`}">${Math.round(perDay[day] * 10) / 10} h</span>` : ''}${manager ? html`<button type="button" class="cal-add" data-action="cal-assign" data-person="${p.id}" data-date="${day}" aria-label="Assign work to ${p.name} on ${fmtDate(day)}">${icon('plus')}</button>` : ''}</div>`)}</div>
        <div class="cal-evs">${mine.map((e) => {
          const a = Math.max(0, days.indexOf(e.start < days[0] ? days[0] : e.start));
          const b = days.indexOf(e.end > days[6] ? days[6] : e.end);
          return html`<div class="cal-ev" style="grid-column:${a + 1} / ${b + 2}">${chip(e, `${e.start < days[0] ? 'cont-l' : ''} ${e.end > days[6] ? 'cont-r' : ''}`)}</div>`;
        })}</div>
      </div>
    </div>`;
  });
  return html`<div class="card flush cal-week">
    <div class="cal-row cal-head"><div class="cal-who"></div><div class="cal-days">${days.map((day) => html`<div class="${day === d.today ? 'today' : ''} ${working(day) ? '' : 'off'}"><span>${dateLabel(new Date(`${day}T00:00:00`), { weekday: 'short' })}</span><b>${Number(day.slice(8))}</b></div>`)}</div></div>
    ${lanes.length ? lanes : emptyState('Nobody to show.', '', 'users')}
  </div>`;
}

function monthView(app, days, evs, working, manager) {
  const { d } = app;
  const u = app.ui.calendar;
  const month = u.anchor.slice(0, 7);
  const many = u.person === 'all';
  // Phones: a whole day is the tap target (items are only colour bars there). Computers: items and + are.
  const phone = matchMedia('(max-width: 760px)').matches;
  return html`<div class="card flush cal-month">
    <div class="cal-mhead">${days.slice(0, 7).map((day) => html`<div>${dateLabel(new Date(`${day}T00:00:00`), { weekday: 'short' })}</div>`)}</div>
    <div class="cal-mgrid">${days.map((day) => {
      // Single-day work shows on its day; longer tasks and work orders show where they start and where they're due.
      const list = evs
        .filter((e) => (e.start === e.end ? e.start === day : e.start === day || e.end === day))
        .sort((a, b) => (a.startTime || a.endTime || '99').localeCompare(b.startTime || b.endTime || '99'));
      const show = list.slice(0, 3);
      return html`<div class="cal-day ${day.slice(0, 7) === month ? '' : 'other'} ${working(day) ? '' : 'off'} ${day === d.today ? 'today' : ''}" data-drop-date="${day}" ${raw(phone ? `data-action="cal-day-tap" data-date="${day}" aria-label="${fmtDate(day)}: ${plural(list.length, 'item')}"` : '')}>
        <div class="cal-dnum"><b>${Number(day.slice(8))}</b>${manager ? html`<button type="button" class="cal-add" data-action="cal-assign" data-person="${many ? '' : u.person}" data-date="${day}" aria-label="Assign work on ${fmtDate(day)}">${icon('plus')}</button>` : ''}</div>
        ${show.map((e) => html`<div class="cal-mev">${chip(e, e.start !== e.end ? (e.start === day ? 'starts' : 'due') : '', true)}${many ? html`<i class="who" style="--av-h:${avatarHue(app.userName(e.personId))}" title="${app.userName(e.personId)}">${initials(app.userName(e.personId))}</i>` : ''}</div>`)}
        ${list.length > 3 ? html`<button type="button" class="cal-more" data-action="cal-day" data-date="${day}">+${list.length - 3} more</button>` : ''}
      </div>`;
    })}</div>
  </div>`;
}

function agendaView(app, days, evs) {
  const { d } = app;
  const many = app.ui.calendar.person === 'all';
  const groups = days
    .map((day) => ({ day, list: evs.filter((e) => e.start <= day && e.end >= day && (e.kind === 'actions' || e.start === day || e.end === day || day === days[0])).sort((a, b) => (a.startTime || a.endTime || '99').localeCompare(b.startTime || b.endTime || '99')) }))
    .filter((g) => g.list.length);
  if (!groups.length) return emptyState('Nothing scheduled in these two weeks.', '', 'calendar');
  return html`<div class="stack">${groups.map((g) => html`<div class="card"><div class="card-head"><h2>${g.day === d.today ? 'Today · ' : ''}${dateLabel(new Date(`${g.day}T00:00:00`), { weekday: 'long', day: 'numeric', month: 'short' })}</h2><span class="sub">${plural(g.list.length, 'item')}</span></div>
    <div class="card-body"><div class="list">${g.list.map((e) => html`<div class="list-item click" data-action="open" data-type="${e.type}" data-id="${e.id}">
      <span class="ag-time">${timeLabel(e) || (e.start === e.end ? 'All day' : e.start === g.day ? 'Starts' : e.end === g.day ? 'Due' : 'Ongoing')}</span>
      <i class="ag-dot ev-${e.tone}"></i>
      <div class="grow"><div class="title">${e.title}</div><div class="meta">${e.no} · ${KINDS.find(([k]) => k === e.kind)[1]}${many ? ` · ${app.userName(e.personId)}` : ''}${e.start !== e.end ? ` · ${fmtDate(e.start)} – ${fmtDate(e.end)}` : ''}</div></div>
    </div>`)}</div></div></div>`)}</div>`;
}

function shift(app, dir) {
  const u = app.ui.calendar;
  const mode = u.mode || (matchMedia('(max-width: 760px)').matches ? 'agenda' : 'week');
  if (mode === 'month') {
    const m = monthStart(u.anchor);
    u.anchor = dir > 0 ? monthStart(addDays(m, 32)) : monthStart(addDays(m, -1));
  } else u.anchor = addDays(u.anchor, dir * (mode === 'week' ? 7 : 14));
}

/** Drag assigned work (action items) to another day — or, for managers in Week view, to another person's row. */
function mount(app, root) {
  const canMove = (a) => a && a.status === 'open' && (app.can('manage') || a.createdBy === app.user?.id);
  for (const el of root.querySelectorAll('.ev[data-type="action"]')) {
    const a = app.d.actions.get(el.dataset.id);
    if (!canMove(a)) continue;
    el.draggable = true;
    el.classList.add('movable');
    el.addEventListener('dragstart', (ev) => {
      ev.dataTransfer.setData('text/plain', a.id);
      ev.dataTransfer.effectAllowed = 'move';
      root.classList.add('dragging');
    });
    el.addEventListener('dragend', () => {
      root.classList.remove('dragging');
      root.querySelectorAll('.drop-over').forEach((x) => x.classList.remove('drop-over'));
    });
  }
  // #view stays across redraws: attach its drop handlers only once.
  if (root.dataset.calDnd) return;
  root.dataset.calDnd = '1';
  const target = (ev) => ev.target.closest?.('[data-drop-date]');
  root.addEventListener('dragover', (ev) => {
    const t = target(ev);
    if (!t || !root.classList.contains('dragging')) return;
    ev.preventDefault();
    root.querySelectorAll('.drop-over').forEach((x) => x !== t && x.classList.remove('drop-over'));
    t.classList.add('drop-over');
  });
  root.addEventListener('dragleave', (ev) => {
    const t = target(ev);
    if (t && !t.contains(ev.relatedTarget)) t.classList.remove('drop-over');
  });
  root.addEventListener('drop', async (ev) => {
    const t = target(ev);
    if (!t) return;
    ev.preventDefault();
    root.classList.remove('dragging');
    t.classList.remove('drop-over');
    const a = app.d.actions.get(ev.dataTransfer.getData('text/plain'));
    const manager = app.can('manage');
    if (!canMove(a)) return;
    const day = t.dataset.dropDate;
    const person = t.dataset.dropPerson || a.assigneeId;
    const anchor = a.startDate || a.dueDate;
    const shift = toDays(day) - toDays(anchor);
    if (!shift && person === a.assigneeId) return;
    if (person !== a.assigneeId && !manager) return app.toast('Only a manager can hand work to someone else.', 'error');
    const payload = { dueDate: addDays(a.dueDate, shift), ...(a.startDate ? { startDate: addDays(a.startDate, shift) } : {}), ...(person !== a.assigneeId ? { assigneeId: person } : {}) };
    const moved = person !== a.assigneeId ? `${app.userName(person)}${shift ? `, ${fmtDate(payload.dueDate)}` : ''}` : fmtDate(payload.dueDate);
    await app.mutate('PATCH', `/actions/${a.id}`, withOrig(a, payload), `${a.no} moved to ${moved}.`);
  });
}

export default {
  id: 'calendar',
  label: 'Calendar',
  icon: 'calendar',
  defaults: { mode: '', anchor: '', person: null, hide: '' },
  render,
  mount,
  actions: {
    'cal-shift': (app, el) => {
      shift(app, Number(el.dataset.dir));
      app.render();
    },
    'cal-today': (app) => {
      app.ui.calendar.anchor = app.d.today;
      app.render();
    },
    'cal-kind': (app, el) => {
      const set = new Set((app.ui.calendar.hide || '').split(',').filter(Boolean));
      if (set.has(el.dataset.kind)) set.delete(el.dataset.kind);
      else set.add(el.dataset.kind);
      app.ui.calendar.hide = [...set].join(',');
      app.render();
    },
    // On a phone the month grid only shows colour bars, so tapping a day opens that day's agenda.
    'cal-day-tap': (app, el) => {
      if (!matchMedia('(max-width: 760px)').matches) return;
      app.ui.calendar.anchor = el.dataset.date;
      app.ui.calendar.mode = 'agenda';
      app.render();
    },
    'cal-day': (app, el) => {
      app.ui.calendar.anchor = el.dataset.date;
      app.ui.calendar.mode = 'agenda';
      app.render();
    },
    // Calendar file (.ics) of the shown person's open work — or everyone's — from today on, for phone calendars.
    'cal-ics': (app) => {
      const u = app.ui.calendar;
      const who = u.person && u.person !== 'all' ? u.person : null;
      const today = app.d.today;
      const list = events(app).filter((e) => e.tone !== 'done' && e.end >= today && (!who || e.personId === who) && !(u.hide || '').split(',').includes(e.kind));
      if (!list.length) return app.toast('Nothing open to export for this selection.', 'info');
      const esc = (t) => String(t || '').replace(/\\/g, '\\\\').replace(/[,;]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
      const dt = (d, t) => `${d.replace(/-/g, '')}T${t.replace(':', '')}00`;
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
      const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Site PMS//Calendar//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${esc(`${app.db.project.name}${who ? ` — ${app.userName(who)}` : ''}`)}`];
      for (const e of list) {
        lines.push('BEGIN:VEVENT', `UID:${e.type}-${e.id}@site-pms`, `DTSTAMP:${stamp}`, `SUMMARY:${esc(`${e.no} ${e.title}`)}`);
        if (e.startTime || e.endTime) {
          const sd = e.startTime ? e.start : e.end;
          const st = e.startTime || (e.endTime > '01:00' ? `${String(Number(e.endTime.slice(0, 2)) - 1).padStart(2, '0')}${e.endTime.slice(2)}` : '00:00');
          lines.push(`DTSTART:${dt(sd, st)}`, `DTEND:${dt(e.end, e.endTime || '23:59')}`);
        } else {
          const next = addDays(e.end, 1);
          lines.push(`DTSTART;VALUE=DATE:${e.start.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${next.replace(/-/g, '')}`);
        }
        lines.push(`DESCRIPTION:${esc(`${KINDS.find(([k]) => k === e.kind)[1]} for ${app.userName(e.personId)} · ${app.db.project.name}`)}`, 'END:VEVENT');
      }
      lines.push('END:VCALENDAR');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/calendar' }));
      a.download = `${(who ? app.userName(who) : 'team').replace(/[^\w]+/g, '-').toLowerCase()}-calendar.ics`;
      document.body.append(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      app.toast(`${plural(list.length, 'item')} saved to a calendar file. Open it on the phone to add them.`);
    },
    // A one-page roster for the site notice board: the week shown (or this week), a row per person.
    'cal-print': (app) => {
      const u = app.ui.calendar;
      const from = weekStart(u.anchor || app.d.today);
      const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
      const who = u.person && u.person !== 'all' ? app.d.activeUsers.filter((p) => p.id === u.person) : app.d.activeUsers;
      const hidden = new Set((u.hide || '').split(',').filter(Boolean));
      const evs = events(app).filter((e) => !hidden.has(e.kind) && e.tone !== 'done' && e.end >= days[0] && e.start <= days[6]);
      const cell = (pid, day) =>
        evs
          .filter((e) => e.personId === pid && e.start <= day && e.end >= day && (e.kind === 'actions' || e.start === day || e.end === day || day === days[0]))
          .sort((a, b) => (a.startTime || a.endTime || '99').localeCompare(b.startTime || b.endTime || '99'))
          .map((e) => `<div class="it ${e.tone}">${timeLabel(e) ? `<b>${esc(timeLabel(e))}</b> ` : ''}${esc(e.title)}${e.start !== e.end ? ` <i>(${e.start === day ? 'starts' : e.end === day ? 'due' : 'ongoing'})</i>` : ''}</div>`)
          .join('');
      const rows = who
        .map((p) => ({ p, cells: days.map((day) => cell(p.id, day)) }))
        .filter((r) => r.cells.some(Boolean))
        .map((r) => `<tr><th>${esc(r.p.name)}<small>${esc(app.d.roles.get(r.p.roleId)?.name || '')}</small></th>${r.cells.map((c) => `<td>${c}</td>`).join('')}</tr>`)
        .join('');
      if (!rows) return app.toast('Nothing scheduled that week to print.', 'info');
      const head = days.map((d) => `<th>${esc(dateLabel(new Date(`${d}T00:00:00`), { weekday: 'short', day: 'numeric', month: 'short' }))}</th>`).join('');
      printDoc(
        `Week of ${fmtDate(from)} — ${app.db.project.name}`,
        `<style>@page{size:A4 landscape;margin:12mm}body{margin:0;font-size:10.5px}table{table-layout:fixed}th{background:#eee;font-size:10.5px}tbody th{width:110px;text-align:left}tbody th small{display:block;font-weight:400;color:#555}td{height:46px}.it{margin:0 0 3px;padding-left:4px;border-left:3px solid #2a78d6}.it.late{border-color:#d03b3b}.it.hot{border-color:#ec835a}.it.task{border-color:#7a5af8}.it.wo{border-color:#0e9384}i{color:#666}</style>
        <h1>${esc(app.db.project.name)}</h1><div>Week of ${esc(fmtDate(from, { year: true }))} – ${esc(fmtDate(days[6], { year: true }))} · printed ${esc(fmtDate(app.d.today, { year: true }))}</div>
        <table><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table>
        <p style="margin-top:8px;color:#555">Blue: assigned work · purple: schedule tasks · green: work orders · red: overdue · orange: urgent / critical. Times are start–finish or "by" the due time.</p>`,
      );
    },
    'cal-assign': (app, el) => {
      const date = el.dataset.date || app.d.today;
      actionForm(app, null, { assigneeId: el.dataset.person || (app.can('manage') ? '' : app.user?.id), dueDate: date, startDate: date, startTime: '09:00', dueTime: '17:00', stay: true });
    },
  },
};

