import { html, raw, icon, pill, woPill, taskPill, priorityPill, avatar, money, fmtDate, relDay, plural, field, input, select, textarea, checklist, asArray, emptyState, withOrig } from '../ui.js';
import { linkify, linksSection } from '../links.js';
import { drawerLayout } from '../app.js';
import { startWithGates } from './gates.js';
import { addDays } from '../schedule.js';

const TABS = [
  ['active', 'Active'],
  ['open', 'Open'],
  ['in_progress', 'In progress'],
  ['completed', 'Completed'],
  ['cancelled', 'Cancelled'],
  ['all', 'All'],
];
const inTab = (tab, w) => (tab === 'all' ? true : tab === 'active' ? ['open', 'in_progress'].includes(w.status) : w.status === tab);

function render(app) {
  const { db, d } = app;
  const u = app.ui.workorders;
  const q = (u.q || '').trim().toLowerCase();
  const rows = db.workOrders
    .filter((w) => inTab(u.tab, w))
    .filter((w) => !u.mine || w.supervisorId === app.user?.id)
    .filter((w) => {
      if (!q) return true;
      const t = d.tasks.get(w.taskId);
      const names = w.assigneeIds.map((id) => d.workers.get(id)?.name || '').join(' ');
      return `${w.no} ${w.title} ${t?.no} ${t?.name} ${names} ${w.supervisorId ? app.userName(w.supervisorId) : ''}`.toLowerCase().includes(q);
    })
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const active = db.workOrders.filter((w) => ['open', 'in_progress'].includes(w.status));
  const weekEnd = addDays(d.today, 7);
  const dueWeek = active.filter((w) => w.dueDate >= d.today && w.dueDate <= weekEnd);
  const overdue = active.filter(d.woOverdue);
  const blocked = active.filter(d.woBlocked);
  const crewToday = new Set(db.workOrders.filter((w) => w.status === 'in_progress').flatMap((w) => w.assigneeIds));

  return html`
    <div class="page-head">
      <div><h1>Work orders</h1><p>Assign crews to tasks. A work order can only start once its task's prerequisites are finished.</p></div>
      <div class="page-actions">${app.can('workorders') ? html`<button class="btn primary" data-action="wo-new">${icon('plus')}New work order</button>` : ''}</div>
    </div>
    <div class="tiles">
      <div class="tile"><div class="label">${icon('workorders')}Active work orders</div><div class="value">${active.length}</div><div class="foot">${db.workOrders.filter((w) => w.status === 'in_progress').length} in progress · ${plural(crewToday.size, 'worker')} on them</div></div>
      <div class="tile"><div class="label">${icon('calendar')}Due in the next 7 days</div><div class="value">${dueWeek.length}</div><div class="foot">${dueWeek.slice(0, 3).map((w) => w.no).join(', ') || 'None'}</div></div>
      <div class="tile"><div class="label">${icon('clock')}Overdue</div><div class="value">${overdue.length}</div><div class="foot">${overdue.length ? raw(String(pill('serious', 'Needs follow-up', 'clock'))) : 'Nothing overdue'}</div></div>
      <div class="tile"><div class="label">${icon('lock')}Waiting on prerequisites</div><div class="value">${blocked.length}</div><div class="foot">Open orders whose task can't start yet</div></div>
    </div>
    <div class="toolbar">
      <div class="seg">${TABS.map(([k, l]) => html`<button class="${u.tab === k ? 'on' : ''}" data-action="ui-set" data-key="workorders.tab" data-value="${k}">${l} <span class="count">${db.workOrders.filter((w) => inTab(k, w)).length}</span></button>`)}</div>
      <label class="search">${icon('search')}<input type="search" placeholder="Search work orders, tasks, people" value="${u.q || ''}" data-input="ui-set" data-key="workorders.q" aria-label="Search work orders"></label>
      <button class="btn sm ${u.mine ? 'active' : ''}" data-action="ui-set" data-key="workorders.mine" data-value="${u.mine ? '' : '1'}">${icon('user')}Supervised by me</button>
    </div>
    <div class="card flush">${rows.length
      ? html`<div class="table-wrap"><table class="t">
        <thead><tr><th>No.</th><th>Work order</th><th>Task</th><th>Supervisor</th><th>Crew</th><th>Start</th><th>Due</th><th>Priority</th><th>Status</th></tr></thead>
        <tbody>${rows.map((w) => {
          const t = d.tasks.get(w.taskId);
          const n = t && d.sched.byId[t.id];
          const people = w.assigneeIds.map((id) => d.workers.get(id)).filter(Boolean);
          return html`<tr class="click" data-action="open" data-type="wo" data-id="${w.id}">
            <td class="mono">${w.no}</td>
            <td class="title"><b>${w.title}</b></td>
            <td><span class="chip" data-action="open" data-type="task" data-id="${t?.id}" data-tip="${t?.name}">${t?.no}</span></td>
            <td class="nowrap">${w.supervisorId ? app.userName(w.supervisorId) : html`<span class="muted">—</span>`}</td>
            <td><span class="avatars" data-tip="${people.map((p) => `${p.name} — ${p.trade}`).join('\n')}">${people.slice(0, 5).map((p) => avatar(p.name))}</span>${people.length > 5 ? html` <span class="small muted">+${people.length - 5}</span>` : ''}</td>
            <td class="nowrap">${fmtDate(w.startDate)}</td>
            <td class="nowrap">${fmtDate(w.dueDate)}${['open', 'in_progress'].includes(w.status) ? html`<span class="sub">${relDay(w.dueDate)}</span>` : ''}</td>
            <td>${priorityPill(w.priority)}</td>
            <td><div class="chips">${woPill(w.status)}${d.woOverdue(w) ? pill('serious', 'Overdue', 'clock') : ''}${d.woBlocked(w) ? html`<span class="pill neutral" data-tip="Waiting on ${n.blockedBy.map((b) => d.tasks.get(b)?.no).join(', ')}">${icon('lock')}Task waiting</span>` : ''}</div></td>
          </tr>`;
        })}</tbody></table></div>`
      : emptyState('No work orders here.', app.can('workorders') ? 'Create one from a task or with “New work order”.' : '')}</div>`;
}

function woDrawer(app, id) {
  const { d } = app;
  const w = d.wos.get(id);
  const t = d.tasks.get(w.taskId);
  const n = d.sched.byId[t.id];
  const people = w.assigneeIds.map((x) => d.workers.get(x)).filter(Boolean);
  const can = app.can('workorders');
  const acts = [];
  if (can) {
    if (w.status === 'open') acts.push(html`<button class="btn primary" data-action="wo-status" data-id="${id}" data-status="in_progress" ${raw(n.state === 'blocked' ? 'disabled' : '')}>${icon('play')}Start work</button>`);
    if (w.status === 'in_progress') acts.push(html`<button class="btn primary" data-action="wo-status" data-id="${id}" data-status="completed">${icon('check')}Mark completed</button>`);
    if (['completed', 'cancelled'].includes(w.status)) acts.push(html`<button class="btn" data-action="wo-status" data-id="${id}" data-status="open">${icon('refresh')}Reopen</button>`);
    acts.push(html`<button class="btn" data-action="wo-edit" data-id="${id}">${icon('edit')}Edit</button>`);
    if (app.can('manage') && ['open', 'in_progress'].includes(w.status)) acts.push(html`<button class="btn" data-action="ai-new" data-ref-type="workOrders" data-ref-id="${id}" data-assignee="${w.supervisorId || ''}">${icon('checkCircle')}Action item</button>`);
    if (['open', 'in_progress'].includes(w.status)) acts.push(html`<button class="btn ghost" data-action="wo-status" data-id="${id}" data-status="cancelled">${icon('x')}Cancel</button>`);
    if (w.status !== 'in_progress') acts.push(html`<button class="btn ghost danger" data-action="wo-delete" data-id="${id}">${icon('trash')}Delete</button>`);
  }
  const days = Math.max(1, Math.round((new Date(w.dueDate) - new Date(w.startDate)) / 86400000) + 1);
  const body = html`
    ${n.state === 'blocked' && w.status === 'open' ? html`<div class="notice">${icon('lock')}<div><b>Can't start yet.</b> ${t.no} is waiting on ${n.blockedBy.map((b) => d.tasks.get(b)?.no).join(', ')}.</div></div>` : ''}
    <div class="section"><h3>Task</h3>
      <div class="list-item click" data-action="open" data-type="task" data-id="${t.id}"><span class="mono muted">${t.no}</span><div class="grow"><div class="title">${t.name}</div><div class="meta">${fmtDate(n.start)} – ${fmtDate(n.finish)}</div></div>${taskPill(n.state)}</div>
    </div>
    <div class="section"><h3>Details</h3><dl class="kv">
      <dt>Dates</dt><dd>${fmtDate(w.startDate, { year: true })} – ${fmtDate(w.dueDate, { year: true })} (${plural(days, 'day')})</dd>
      <dt>Supervisor</dt><dd>${w.supervisorId ? app.userName(w.supervisorId) : html`<span class="muted">Nobody yet${can ? ' — set one with Edit' : ''}</span>`}</dd>
      <dt>Priority</dt><dd>${priorityPill(w.priority)}</dd>
      <dt>Labour estimate</dt><dd>${money(d.woLabour(w))} <span class="muted">(${plural(people.length, 'worker')} × ${plural(days, 'day')})</span></dd>
      ${w.completedAt ? html`<dt>Completed</dt><dd>${fmtDate(w.completedAt, { year: true })}</dd>` : ''}
      <dt>Created by</dt><dd>${w.createdBy ? app.userName(w.createdBy) : '—'}</dd>
    </dl></div>
    <div class="section"><h3>Crew (${people.length})</h3>${people.length
      ? html`<div class="list">${people.map((p) => html`<div class="list-item click" data-action="open" data-type="worker" data-id="${p.id}">${avatar(p.name)}<div class="grow"><div class="title">${p.name}</div><div class="meta">${p.trade} · ${p.crew || 'No crew'}</div></div><span class="small muted">${money(p.dailyRate)}/day</span>${p.status !== 'active' ? pill('warning', p.status === 'on_leave' ? 'On leave' : 'Inactive', 'alertCircle') : ''}</div>`)}</div>`
      : html`<div class="muted small">Nobody assigned yet.</div>`}</div>
    ${linksSection([(w.instructions || '').replace(/Work order sheet: /g, `Work order sheet (${w.startDate}): `)])}
    ${w.instructions ? html`<div class="section"><h3>Instructions</h3><div class="notes-text" style="white-space:pre-wrap">${linkify(w.instructions)}</div></div>` : ''}`;
  return drawerLayout(app, { eyebrow: w.no, title: w.title, pills: [woPill(w.status), priorityPill(w.priority), d.woOverdue(w) ? pill('serious', 'Overdue', 'clock') : ''].join(''), actions: acts.join(''), body });
}

export function woForm(app, id, presetTask) {
  const { d } = app;
  const w = id ? d.wos.get(id) : null;
  const taskId = w?.taskId || presetTask || '';
  const preset = taskId ? d.sched.byId[taskId] : null;
  const order = { in_progress: 0, ready: 1, on_hold: 2, blocked: 3, done: 4 };
  const stateLabel = { in_progress: 'In progress', ready: 'Ready', on_hold: 'On hold', blocked: 'Waiting', done: 'Done' };
  const grouped = Object.entries(stateLabel)
    .sort((a, b) => order[a[0]] - order[b[0]])
    .map(([st, label]) => ({
      group: label,
      options: d.taskList.filter((t) => d.sched.byId[t.id].state === st).map((t) => ({ value: t.id, label: `${t.no} ${t.name}` })),
    }))
    .filter((g) => g.options.length);
  const crews = [...new Set(app.db.workers.map((x) => x.crew || 'No crew'))].sort();
  const groups = crews.map((c) => ({
    label: c,
    items: app.db.workers
      .filter((x) => (x.crew || 'No crew') === c && (x.status !== 'inactive' || w?.assigneeIds.includes(x.id)))
      .map((x) => ({ value: x.id, label: x.name, meta: `${x.trade}${x.status === 'on_leave' ? ' · on leave' : ''}`, checked: w?.assigneeIds.includes(x.id) })),
  }));
  const body = html`<div class="form">
    ${field('Task', select('taskId', grouped, taskId, { required: true, placeholder: 'Choose a task…', attrs: 'data-change="wo-task-pick"' }), { full: true })}
    ${field('Title', input('title', w?.title || (taskId ? d.tasks.get(taskId)?.name : ''), { required: true, attrs: w ? '' : 'data-auto="1"' }), { full: true })}
    ${field('Start date', input('startDate', w?.startDate || preset?.start || d.today, { type: 'date', required: true }))}
    ${field('Due date', input('dueDate', w?.dueDate || preset?.finish || d.today, { type: 'date', required: true }))}
    ${field('Priority', select('priority', [{ value: 'low', label: 'Low' }, { value: 'normal', label: 'Normal' }, { value: 'high', label: 'High' }, { value: 'urgent', label: 'Urgent' }], w?.priority || 'normal'))}
    ${field('Supervisor (responsible)', select('supervisorId', app.db.users.filter((u) => (u.active !== false && (d.roles.get(u.roleId)?.permissions || []).length) || u.id === w?.supervisorId).map((u) => ({ value: u.id, label: `${u.name} — ${d.roles.get(u.roleId)?.name || ''}` })), w ? w.supervisorId || '' : app.user?.id, { placeholder: '— nobody yet —' }), { hint: 'The engineer or supervisor who sees it through. They’re notified.' })}
    <div class="field full"><label>Assign workers</label>${checklist('assigneeIds', groups, { placeholder: 'Filter by name or trade…' })}</div>
    ${field('Instructions', textarea('instructions', w?.instructions, { placeholder: 'Method, safety notes, drawings to follow…' }), { full: true })}
  </div>`;
  app.modal({
    title: w ? `Edit ${w.no}` : 'New work order',
    wide: true,
    body: String(body),
    submitLabel: w ? 'Save changes' : 'Create work order',
    onSubmit: async (form, data) => {
      const payload = { taskId: data.taskId, title: data.title, startDate: data.startDate, dueDate: data.dueDate, priority: data.priority, assigneeIds: asArray(data.assigneeIds), instructions: data.instructions, supervisorId: data.supervisorId || null };
      if (w) {
        await app.call('PATCH', `/workOrders/${w.id}`, withOrig(w, payload));
        app.toast(`${w.no} saved.`);
      } else {
        const r = await app.call('POST', '/workOrders', payload);
        app.toast('Work order created.');
        app.openDrawer('wo', r.created, { replace: !presetTask });
      }
    },
  });
}

const MSG = { in_progress: 'started', completed: 'completed', cancelled: 'cancelled', open: 'reopened' };

export default {
  id: 'workorders',
  label: 'Work orders',
  icon: 'workorders',
  defaults: { tab: 'active', q: '', mine: '' },
  badge: (app) => {
    const n = app.db.workOrders.filter(app.d.woOverdue).length;
    return n ? { n, kind: 'alert', title: 'Overdue work orders' } : null;
  },
  render,
  drawers: { wo: woDrawer },
  actions: {
    'wo-new': (app, el) => woForm(app, null, el.dataset.task),
    'wo-edit': (app, el) => woForm(app, el.dataset.id),
    'wo-task-pick': (app, el) => {
      const form = el.closest('form');
      const n = app.d.sched.byId[el.value];
      const t = app.d.tasks.get(el.value);
      if (!n || !t) return;
      const title = form.querySelector('[name=title]');
      if (!title.dataset.wired) {
        title.dataset.wired = '1';
        title.addEventListener('input', () => delete title.dataset.auto);
      }
      if (!title.value || title.dataset.auto) {
        title.value = t.name;
        title.dataset.auto = '1';
      }
      form.querySelector('[name=startDate]').value = n.start;
      form.querySelector('[name=dueDate]').value = n.finish;
    },
    'wo-status': async (app, el) => {
      const w = app.d.wos.get(el.dataset.id);
      const status = el.dataset.status;
      if (status === 'cancelled' && !(await app.confirm({ title: `Cancel ${w.no}?`, message: 'The work order stays on record as cancelled.', confirmLabel: 'Cancel work order' }))) return;
      const task = app.d.tasks.get(w.taskId);
      if (status === 'in_progress' && task?.status === 'not_started') await startWithGates(app, { path: `/workOrders/${w.id}`, body: { status }, task, success: `${w.no} ${MSG[status]}.` });
      else await app.mutate('PATCH', `/workOrders/${w.id}`, { status }, `${w.no} ${MSG[status]}.`);
    },
    'wo-delete': async (app, el) => {
      const w = app.d.wos.get(el.dataset.id);
      if (!(await app.confirm({ title: `Delete ${w.no}?`, message: `“${w.title}” will be removed permanently.`, confirmLabel: 'Delete', danger: true }))) return;
      if (await app.mutate('DELETE', `/workOrders/${w.id}`, undefined, `${w.no} deleted.`)) app.closeDrawer();
    },
  },
};
