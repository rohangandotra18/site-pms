// All projects: every project you can open, with its headline numbers (progress, forecast handover,
// cost, and what needs attention), plus creating and archiving projects (administrators).
// Numbers come from the server (GET /api/projects), which works them out for each project.

import { html, raw, icon, pill, meter, fmtDate, plural, field, input, select, emptyState, money, setFormat } from '../ui.js';

let cache = null; // { at, list }
let loading = false;

async function load(app, force = false) {
  if (loading || (!force && cache && Date.now() - cache.at < 20000)) return;
  loading = true;
  try {
    const r = await app.call('GET', '/projects');
    cache = { at: Date.now(), list: r.projects };
  } catch (e) {
    cache = { at: Date.now(), list: cache?.list || [], error: e.message };
  } finally {
    loading = false;
    if (app.route.view === 'projects') app.render();
  }
}

/** Money in a project's own currency and number style (projects can differ). */
function moneyIn(app, p, n) {
  setFormat({ currency: p.currency, locale: p.locale });
  const out = money(n, { compact: true });
  setFormat(app.db.project);
  return out;
}

function card(app, p) {
  const current = p.id === app.projectId;
  const target = p.costTarget ?? p.budget;
  const used = target ? (p.costToDate / target) * 100 : 0;
  const flags = [
    p.overdue && pill('serious', `${p.overdue} overdue`, 'clock'),
    p.qcLate && pill('serious', `${p.qcLate} QC late`, 'shield'),
    p.indentsLate && pill('serious', `${p.indentsLate} indents late`, 'inbox'),
    p.latePOs && pill('serious', `${p.latePOs} late deliveries`, 'truck'),
    p.indentsWaiting && pill('warning', `${p.indentsWaiting} indents to approve`, 'inbox'),
    p.qcOpen && !p.qcLate && pill('info', `${p.qcOpen} in QC`, 'shield'),
  ].filter(Boolean);
  return html`<div class="card proj-card ${current ? 'current' : ''} ${p.archived ? 'archived' : ''}">
    <div class="card-body">
      <div class="proj-head">
        <div><h3>${p.name}</h3><div class="small muted">${[p.client, p.location].filter(Boolean).join(' · ') || '—'}</div></div>
        <div class="chips">${current ? pill('info', 'Open now', 'check') : ''}${p.archived ? pill('neutral', 'Archived', 'layers') : ''}${p.unread ? pill('warning', plural(p.unread, 'new notification'), 'bell') : ''}</div>
      </div>
      <div class="proj-stats">
        <div><span class="label">Progress</span><b>${Math.round(p.progressPct)}%</b>${meter(p.progressPct)}<span class="sub">${p.done} of ${plural(p.tasks, 'task')} done · ${p.running} running</span></div>
        <div><span class="label">Forecast handover</span><b>${p.tasks ? fmtDate(p.forecastFinish, { year: true }) : '—'}</b><span class="sub">${p.tasks ? (p.slipDays > 0 ? raw(String(pill('serious', `+${p.slipDays} days vs plan`, 'clock'))) : raw(String(pill('good', 'On plan', 'check')))) : 'No tasks yet'}</span></div>
        <div><span class="label">Spent so far</span><b>${moneyIn(app, p, p.costToDate)}</b>${target ? meter(used, { cls: used > 100 ? 'bad' : '' }) : ''}<span class="sub">${target ? `of ${moneyIn(app, p, target)} ${p.budget ? 'budget' : 'task budgets'}` : 'No budget set'}${p.forecastCost ? ` · forecast ${moneyIn(app, p, p.forecastCost)}` : ''}</span></div>
      </div>
      <div class="chips" style="margin-top:10px;min-height:24px">${flags.length ? flags : html`<span class="small muted">${p.tasks ? 'Nothing late.' : 'Set up the schedule to get started.'}</span>`}</div>
      <div class="proj-foot">
        <span class="small muted">Your role: ${p.role || '—'}${p.lastActivity ? ` · last change ${fmtDate(p.lastActivity.slice(0, 10))}` : ''}</span>
        <span>
          ${app.can('admin') && app.user?.baseRoleId === 'admin' ? html`<button class="btn sm ghost" data-action="proj-archive" data-id="${p.id}" data-value="${p.archived ? 'false' : 'true'}">${p.archived ? 'Reopen' : 'Archive'}</button>` : ''}
          ${current ? html`<button class="btn sm" data-action="go" data-href="#/overview">Open overview</button>` : html`<button class="btn sm primary" data-action="proj-open" data-id="${p.id}">${icon('arrowRight')}Open</button>`}
        </span>
      </div>
    </div>
  </div>`;
}

function render(app) {
  load(app);
  const u = app.ui.projects;
  const list = cache?.list || [];
  const shown = list.filter((p) => (u.show === 'archived' ? p.archived : !p.archived));
  const admin = app.user?.baseRoleId === 'admin';
  const totals = {
    active: list.filter((p) => !p.archived).length,
    late: list.filter((p) => !p.archived && (p.overdue || p.qcLate || p.indentsLate || p.latePOs)).length,
    slipping: list.filter((p) => !p.archived && p.slipDays > 0).length,
  };
  return html`
    <div class="page-head">
      <div><h1>All projects</h1><p>Every project you can open, with where it stands today. People and roles are shared; everything else (schedule, stock, diary, money) belongs to each project.</p></div>
      <div class="page-actions">${admin ? html`<button class="btn primary" data-action="proj-new">${icon('plus')}New project</button>` : ''}</div>
    </div>
    ${!cache ? html`<div class="card"><div class="card-body muted">Loading projects…</div></div>` : html`
    <div class="tiles">
      <div class="tile"><div class="label">${icon('building')}Active projects</div><div class="value">${totals.active}</div><div class="foot">${list.length - totals.active ? `${list.length - totals.active} archived` : 'none archived'}</div></div>
      <div class="tile"><div class="label">${icon('clock')}Behind plan</div><div class="value">${totals.slipping}</div><div class="foot">forecast handover later than planned</div></div>
      <div class="tile"><div class="label">${icon('alert')}With late items</div><div class="value">${totals.late}</div><div class="foot">overdue tasks, QC, indents or deliveries</div></div>
    </div>
    ${cache.error ? html`<div class="notice crit">${icon('alertCircle')}<div>${cache.error}</div></div>` : ''}
    ${list.some((p) => p.archived) ? html`<div class="toolbar"><div class="seg"><button class="${u.show !== 'archived' ? 'on' : ''}" data-action="ui-set" data-key="projects.show" data-value="active">Active</button><button class="${u.show === 'archived' ? 'on' : ''}" data-action="ui-set" data-key="projects.show" data-value="archived">Archived</button></div></div>` : ''}
    ${shown.length ? html`<div class="proj-grid">${shown.map((p) => card(app, p))}</div>` : html`<div class="card"><div class="card-body">${emptyState('No projects here.')}</div></div>`}`}`;
}

function newProjectForm(app) {
  const others = app.db.projectList || [];
  const COPY = [
    ['phases', 'Phases', true],
    ['calendar', 'Working calendar (weekly off, holidays, slow periods)', true],
    ['settings', 'Settings: GST, TDS & retention, PO approval, QC, indents, start gates', true],
    ['vendors', 'Vendors and their price lists (with the items they supply)', true],
    ['items', 'Material list (items, with no stock)', true],
    ['templates', 'Activity templates', true],
    ['workforce', 'Workers and labour contractors', false],
  ];
  app.modal({
    title: 'New project',
    wide: true,
    body: String(html`<div class="form">
      ${field('Project name', input('name', '', { required: true, placeholder: 'e.g. Melody of Life — Tower 2' }), { full: true })}
      ${field('Client', input('client', ''))}
      ${field('Site / location', input('location', ''))}
      ${field('Start date', input('startDate', app.d.today, { type: 'date', required: true }))}
      ${field('Currency', input('currency', app.db.project.currency || 'INR', { attrs: 'maxlength="3"' }))}
      ${field('Copy the set-up from', select('copyFrom', others.map((p) => ({ value: p.id, label: p.name })), app.projectId, { placeholder: '— start empty —' }), { full: true })}
      <div class="field full"><label>What to copy</label>
        <div class="copy-list">${COPY.map(([k, l, on]) => html`<label class="checkbox"><input type="checkbox" name="copy" value="${k}" ${raw(on ? 'checked' : '')}>${l}</label>`)}</div>
        <span class="hint">Nothing that happened on the other project is copied: no tasks, stock, orders, diary or bills. Everyone keeps their usual role in the new project; change that per person under Admin → Team.</span>
      </div>
    </div>`),
    submitLabel: 'Create project',
    onSubmit: async (form, data) => {
      const copy = [...form.querySelectorAll('input[name=copy]:checked')].map((c) => c.value);
      const r = await app.call('POST', '/projects', { name: data.name, client: data.client, location: data.location, startDate: data.startDate, currency: data.currency, copyFrom: data.copyFrom || null, copy: data.copyFrom ? copy : [] });
      cache = null;
      app.toast(`${data.name} created.`, 'good');
      setTimeout(async () => {
        await app.switchProject(r.created);
        app.go('#/schedule');
      }, 0);
    },
  });
}

export default {
  id: 'projects',
  label: 'All projects',
  icon: 'layers',
  defaults: { show: 'active' },
  // Only worth a place in the menu with more than one project (or for administrators, who create them).
  hidden: (app) => (app.db.projectList || []).length < 2 && app.user?.baseRoleId !== 'admin',
  render,
  actions: {
    'proj-open': async (app, el) => {
      await app.switchProject(el.dataset.id);
      app.go('#/overview');
    },
    'proj-new': (app) => newProjectForm(app),
    'proj-archive': async (app, el) => {
      const archive = el.dataset.value === 'true';
      const p = (cache?.list || []).find((x) => x.id === el.dataset.id);
      if (archive && !(await app.confirm({ title: `Archive ${p?.name}?`, message: 'It leaves the project switcher. Everything in it is kept and stays readable here under Archived; you can reopen it any time.', confirmLabel: 'Archive' }))) return;
      if (await app.mutate('PATCH', `/projects/${el.dataset.id}`, { archived: archive }, archive ? 'Project archived.' : 'Project reopened.')) {
        cache = null;
        app.render();
      }
    },
  },
};
