// Phone view: the dashboard's quick extension for the site. Phones open here; desktops keep the full dashboard.
//   Divisions   one card per phase (work type): running, late, still needing a drawing / material / work order,
//               QC to do. Tap a card for its tasks, filtered by floor; tap a task for the full task drawer.
//   Capture     choose division → floor → task, then take or pick photos. They land on the task (Photos
//               section of its drawer). With no signal they wait on the phone and are sent later.
// The bottom tab bar (Divisions, Capture, My day, Menu) is drawn by app.js on narrow screens.

import { html, raw, icon, pill, taskPill, meter, fmtDate, relDay, plural, emptyState } from '../ui.js';
import { t as tr } from '../i18n.js';
import { qcPill } from './quality.js';
import { gatePill, gatesOf } from './gates.js';
import { locationLabel, locationList } from './floors.js';
import { uploadPhotos, position } from '../photos.js';
import { uploadRules } from '../uploads.js';

const PHOTO_PERMS = ['schedule', 'sitelog', 'qc', 'workorders'];
const QC_OPEN = ['awaiting_inspection', 'awaiting_repair', 'awaiting_recheck'];
const SOON = 14; // days ahead in which a missing drawing / material / work order counts as "needs"

const canCapture = (app) => PHOTO_PERMS.some((p) => app.can(p));
const qcOf = (app, t) => app.d.qc.get(t.id)?.state || 'none';

/** What needs attention in one task, used for both the counts and the row order. */
function flags(app, t) {
  const n = app.d.sched.byId[t.id];
  const q = qcOf(app, t);
  const g = gatesOf(app, t);
  return {
    n,
    running: t.status === 'in_progress',
    ready: n.state === 'ready',
    late: !!n.overdue,
    needs: !!(g?.open.length) && n.start <= addDaysISO(app.d.today, SOON),
    qc: QC_OPEN.includes(q),
    qcFail: q === 'awaiting_repair',
    open: t.status !== 'done' || QC_OPEN.includes(q),
  };
}

function addDaysISO(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function divisionStats(app, tasks) {
  const s = { running: 0, ready: 0, late: 0, needs: 0, qc: 0, qcFail: 0, open: 0 };
  for (const t of tasks) {
    const f = flags(app, t);
    for (const k of Object.keys(s)) if (f[k]) s[k]++;
  }
  return s;
}

const chip = (kind, n, label, iconName) => (n ? pill(kind, `${n} ${tr(label)}`, iconName) : '');

// ---------------------------------------------------------------------------------------
// Divisions

function divisionsList(app) {
  const { d } = app;
  const cards = d.byPhase
    .filter(({ tasks }) => tasks.length)
    .map(({ phase, tasks }) => ({ phase, tasks, st: d.phaseStats[phase.id], s: divisionStats(app, tasks) }));
  const active = cards.filter((c) => c.s.open);
  const finished = cards.filter((c) => !c.s.open);
  const total = cards.reduce((a, c) => ({ late: a.late + c.s.late, running: a.running + c.s.running, qcFail: a.qcFail + c.s.qcFail }), { late: 0, running: 0, qcFail: 0 });

  const card = ({ phase, st, s }) => html`<a class="div-card" href="#/site/${phase.id}">
      <div class="div-head"><span class="div-code mono">${phase.code}</span><b>${phase.name}</b>${icon('arrowRight')}</div>
      ${meter(st.progress, { cls: st.progress >= 100 ? 'good thin' : 'thin' })}
      <div class="div-meta"><span>${Math.round(st.progress)}% · ${st.done} ${tr('of')} ${st.count} ${tr('done')}</span><span>${st.finish ? `${tr('Finish')} ${fmtDate(st.finish)}` : ''}</span></div>
      ${s.running || s.late || s.needs || s.qc || s.ready
        ? html`<div class="div-chips">${chip('serious', s.late, 'late', 'clock')}${chip('critical', s.qcFail, 'QC failed', 'alert')}${chip('info', s.running, 'running', 'halfCircle')}${chip('info', s.ready, 'ready to start', 'play')}${chip('warning', s.needs, 'need drawing / material', 'lock')}${chip('neutral', s.qc - s.qcFail, 'awaiting QC', 'shield')}</div>`
        : html`<div class="div-chips"><span class="small muted">${tr('Nothing due in the next two weeks.')}</span></div>`}
    </a>`;

  return html`<div class="site">
    <div class="site-head"><h1>${tr('Divisions')}</h1>
      <p>${tr('Work by phase. Tap a division for its tasks.')}</p>
      <div class="site-sum">${pill(total.late ? 'serious' : 'good', total.late ? `${total.late} ${tr('late')}` : tr('Nothing late'), 'clock')}${pill('info', `${total.running} ${tr('running')}`, 'halfCircle')}${total.qcFail ? pill('critical', `${total.qcFail} ${tr('QC failed')}`, 'alert') : ''}</div>
    </div>
    ${active.length ? html`<div class="div-list">${active.map(card)}</div>` : emptyState(tr('No open work.'), tr('Every task is done.'))}
    ${finished.length ? html`<details class="div-done"><summary>${tr('Finished')} (${finished.length})</summary><div class="div-list">${finished.map(card)}</div></details>` : ''}
    <a class="btn ghost full-dash" href="#/overview">${icon('overview')}${tr('Open the full dashboard')}</a>
  </div>`;
}

function taskRow(app, t, f) {
  const { n } = f;
  const loc = t.locationId ? locationLabel((app.db.locations || []).find((l) => l.id === t.locationId)) : '';
  const photos = (app.db.photos || []).filter((p) => p.refType === 'tasks' && p.refId === t.id).length;
  const when = t.status === 'done' ? `${tr('Finished')} ${fmtDate(n.finish)}`
    : t.status === 'in_progress' ? `${tr('Due')} ${fmtDate(n.finish)} (${relDay(n.finish)})`
    : `${tr('Starts')} ${fmtDate(n.start)} (${relDay(n.start)})`;
  const q = qcOf(app, t);
  return html`<div class="site-task">
    <div class="st-main" data-action="open" data-type="task" data-id="${t.id}" role="button" tabindex="0">
      <div class="st-title"><span class="mono muted">${t.no}</span> ${t.name}</div>
      <div class="st-meta">${loc ? html`${icon('building')}${loc} · ` : ''}${when}${photos ? html` · ${icon('eye')}${photos}` : ''}</div>
      ${t.status === 'in_progress' ? html`<div class="st-prog">${meter(n.progress, { cls: 'thin' })}<span>${n.progress}%</span></div>` : ''}
      <div class="st-pills">${f.late ? pill('serious', tr('Late'), 'clock') : ''}${t.status === 'done' && q !== 'none' ? qcPill(q) : taskPill(n.state)}${gatePill(app, t)}</div>
    </div>
    ${canCapture(app) ? html`<button type="button" class="btn icon st-cam" data-action="site-capture-for" data-id="${t.id}" aria-label="${tr('Add photos to')} ${t.no}">${icon('camera')}</button>` : ''}
  </div>`;
}

const FILTERS = [
  ['open', 'Open'],
  ['late', 'Late'],
  ['done', 'Done'],
  ['all', 'All'],
];

function divisionDetail(app, phaseId) {
  const { d } = app;
  const phase = d.phases.get(phaseId);
  if (!phase) return html`<div class="site">${emptyState(tr('That division no longer exists.'))}<a class="btn" href="#/site">${icon('arrowLeft')}${tr('Divisions')}</a></div>`;
  const u = app.ui.site;
  const all = d.byPhase.find((x) => x.phase.id === phaseId)?.tasks || [];
  const st = d.phaseStats[phaseId];
  const locIds = new Set(all.map((t) => t.locationId).filter(Boolean));
  const floors = locationList(app).filter((l) => locIds.has(l.id));
  const floor = floors.some((l) => l.id === u.floor) ? u.floor : '';
  const filter = u.filter || 'open';

  const rank = (f) => (f.late ? 0 : f.qcFail ? 1 : f.running ? 2 : f.ready ? 3 : f.qc ? 4 : f.needs ? 5 : f.open ? 6 : 7);
  const rows = all
    .filter((t) => !floor || t.locationId === floor)
    .map((t) => ({ t, f: flags(app, t) }))
    .filter(({ f }) => (filter === 'open' ? f.open : filter === 'late' ? f.late : filter === 'done' ? !f.open : true))
    .sort((a, b) => rank(a.f) - rank(b.f) || (filter === 'done' ? b.f.n.finish.localeCompare(a.f.n.finish) : a.f.n.start.localeCompare(b.f.n.start)));
  const s = divisionStats(app, floor ? all.filter((t) => t.locationId === floor) : all);

  return html`<div class="site">
    <a class="back-link" href="#/site">${icon('arrowLeft')}${tr('Divisions')}</a>
    <div class="site-head"><h1><span class="div-code mono">${phase.code}</span> ${phase.name}</h1>
      ${meter(st.progress, { cls: st.progress >= 100 ? 'good' : '' })}
      <div class="div-meta"><span>${Math.round(st.progress)}% · ${st.done} ${tr('of')} ${st.count} ${tr('done')}</span><span>${st.finish ? `${tr('Finish')} ${fmtDate(st.finish)}` : ''}</span></div>
      <div class="div-chips">${chip('serious', s.late, 'late', 'clock')}${chip('critical', s.qcFail, 'QC failed', 'alert')}${chip('info', s.running, 'running', 'halfCircle')}${chip('warning', s.needs, 'need drawing / material', 'lock')}</div>
    </div>
    <div class="site-filters">
      ${floors.length ? html`<select data-change="site-floor" aria-label="${tr('Floor')}"><option value="">${tr('All floors')}</option>${floors.map((l) => html`<option value="${l.id}" ${raw(l.id === floor ? 'selected' : '')}>${locationLabel(l)}</option>`)}</select>` : ''}
      <div class="seg" role="group" aria-label="${tr('Show')}">${FILTERS.map(([k, label]) => html`<button type="button" class="${k === filter ? 'on' : ''}" aria-pressed="${k === filter ? 'true' : 'false'}" data-action="site-filter" data-value="${k}">${tr(label)}</button>`)}</div>
    </div>
    ${rows.length ? html`<div class="site-tasks">${rows.map(({ t, f }) => taskRow(app, t, f))}</div>` : emptyState(filter === 'late' ? tr('Nothing late here.') : tr('No tasks to show.'))}
  </div>`;
}

// ---------------------------------------------------------------------------------------
// Capture

function captureView(app) {
  const { d } = app;
  const u = app.ui.site;
  if (!canCapture(app)) {
    return html`<div class="site"><div class="site-head"><h1>${tr('Capture')}</h1></div>${emptyState(tr("Your role can't add photos."), tr('Ask an admin for site diary, schedule, QC or work order access.'))}</div>`;
  }
  const task = d.tasks.get(u.capTask);
  const phaseId = task ? task.phaseId : d.phases.has(u.capPhase) ? u.capPhase : '';
  const inPhase = phaseId ? d.byPhase.find((x) => x.phase.id === phaseId)?.tasks || [] : [];
  const locIds = new Set(inPhase.map((t) => t.locationId).filter(Boolean));
  const floors = locationList(app).filter((l) => locIds.has(l.id));
  const floor = task ? task.locationId || '' : floors.some((l) => l.id === u.capFloor) ? u.capFloor : '';
  const choices = inPhase.filter((t) => !floor || t.locationId === floor);
  const group = (label, list) => (list.length ? html`<optgroup label="${tr(label)}">${list.map((t) => html`<option value="${t.id}" ${raw(t.id === task?.id ? 'selected' : '')}>${t.no} · ${t.name}</option>`)}</optgroup>` : '');
  const byState = (fn) => choices.filter((t) => fn(t, d.sched.byId[t.id]));
  const running = byState((t) => t.status === 'in_progress');
  const qcList = byState((t) => t.status === 'done' && QC_OPEN.includes(qcOf(app, t)));
  const next = byState((t, n) => t.status !== 'in_progress' && t.status !== 'done').sort((a, b) => d.sched.byId[a.id].start.localeCompare(d.sched.byId[b.id].start));
  const done = byState((t) => t.status === 'done' && !QC_OPEN.includes(qcOf(app, t)));

  const mine = (app.db.photos || []).filter((p) => p.uploadedBy === app.user?.id).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12);
  const refName = (p) => (p.refType === 'tasks' ? d.tasks.get(p.refId)?.no : p.refType === 'dailyLogs' ? tr('Diary') : p.refType === 'purchaseOrders' ? d.pos.get(p.refId)?.no : 'QC') || '';

  return html`<div class="site">
    <div class="site-head"><h1>${tr('Capture')}</h1><p>${tr('Photos go straight onto the task. No signal? They wait on this phone and send later.')}</p></div>
    <div class="cap-form">
      <label class="cap-field"><span>${tr('Division')}</span>
        <select data-change="site-cap-phase"><option value="">${tr('Choose…')}</option>${d.phaseList.filter((p) => d.byPhase.find((x) => x.phase.id === p.id)?.tasks.length).map((p) => html`<option value="${p.id}" ${raw(p.id === phaseId ? 'selected' : '')}>${p.code} · ${p.name}</option>`)}</select></label>
      ${floors.length ? html`<label class="cap-field"><span>${tr('Floor')}</span>
        <select data-change="site-cap-floor"><option value="">${tr('All floors')}</option>${floors.map((l) => html`<option value="${l.id}" ${raw(l.id === floor ? 'selected' : '')}>${locationLabel(l)}</option>`)}</select></label>` : ''}
      <label class="cap-field"><span>${tr('Task')}</span>
        <select data-change="site-cap-task" ${raw(phaseId ? '' : 'disabled')}><option value="">${phaseId ? tr('Choose…') : tr('Choose a division first')}</option>${group('Running', running)}${group('QC to do', qcList)}${group('Coming up', next)}${group('Done', done)}</select></label>
      <label class="cap-field"><span>${tr('Category')}</span><select data-cap-category>${uploadRules(app.db.project).photos.categories.map((c) => html`<option value="${c}" ${raw(c === u.capCategory ? 'selected' : '')}>${tr(c)}</option>`)}</select></label>
      <label class="cap-field"><span>${uploadRules(app.db.project).photos.requireCaption ? tr('Caption (required)') : tr('Caption (optional)')}</span><input type="text" data-cap-caption maxlength="200" placeholder="${tr('e.g. Slab before pour, column C4')}"></label>
      <label class="checkbox small"><input type="checkbox" data-cap-gps ${raw(u.gps ? 'checked' : '')} data-change="site-cap-gps">${tr('Add location')}</label>
    </div>
    <div class="cap-buttons">
      <label class="btn primary cap-big ${task ? '' : 'off'}">${icon('camera')}<span>${tr('Take photo')}</span><input type="file" accept="image/*" capture="environment" multiple hidden data-change="site-cap-upload"></label>
      <label class="btn cap-big ${task ? '' : 'off'}">${icon('upload')}<span>${tr('From gallery')}</span><input type="file" accept="image/*" multiple hidden data-change="site-cap-upload"></label>
    </div>
    <div class="small muted cap-status" data-cap-status aria-live="polite">${task ? html`${tr('Adding to')} <b>${task.no} · ${task.name}</b>` : tr('Choose the task first.')}</div>
    ${app.pending ? html`<div class="notice info">${icon('refresh')}<div>${tr('{n} to send', { n: app.pending })} — ${tr("they'll go when you're back online.")}</div></div>` : ''}
    <h3 class="cap-recent">${tr('My recent photos')}</h3>
    ${mine.length
      ? html`<div class="cap-grid">${mine.map((p) => html`<figure>
          <a href="/files/${p.file}" target="_blank" rel="noopener"><img src="/files/${p.file}" alt="${p.caption || tr('Site photo')}" loading="lazy"></a>
          <figcaption>${p.refType === 'tasks' ? html`<a href="#" data-action="open" data-type="task" data-id="${p.refId}">${refName(p)}</a>` : refName(p)} · ${fmtDate(p.at.slice(0, 10))}</figcaption></figure>`)}</div>`
      : html`<div class="small muted">${tr('None yet.')}</div>`}
  </div>`;
}

// ---------------------------------------------------------------------------------------

function remember(app) {
  const u = app.ui.site;
  try {
    localStorage.setItem('pms.site', JSON.stringify({ capPhase: u.capPhase, capFloor: u.capFloor, capTask: u.capTask, gps: u.gps }));
  } catch {
    /* private mode */
  }
}
function recalled() {
  try {
    return JSON.parse(localStorage.getItem('pms.site') || '{}') || {};
  } catch {
    return {};
  }
}

export default {
  id: 'site',
  label: 'Divisions',
  icon: 'layers',
  defaults: { floor: '', filter: 'open', capPhase: '', capFloor: '', capTask: '', gps: false, ...recalled() },
  render(app) {
    const id = app.route.id;
    if (id === 'capture') return captureView(app);
    if (id) return divisionDetail(app, id);
    return divisionsList(app);
  },
  actions: {
    'site-filter': (app, el) => {
      app.ui.site.filter = el.dataset.value;
      app.render();
    },
    'site-floor': (app, el) => {
      app.ui.site.floor = el.value;
      app.render();
    },
    'site-capture-for': (app, el) => {
      const t = app.d.tasks.get(el.dataset.id);
      if (!t) return;
      Object.assign(app.ui.site, { capTask: t.id, capPhase: t.phaseId, capFloor: t.locationId || '' });
      remember(app);
      app.go('#/site/capture');
    },
    'site-cap-phase': (app, el) => {
      Object.assign(app.ui.site, { capPhase: el.value, capFloor: '', capTask: '' });
      remember(app);
      app.render();
    },
    'site-cap-floor': (app, el) => {
      const u = app.ui.site;
      u.capFloor = el.value;
      const t = app.d.tasks.get(u.capTask);
      if (t && el.value && t.locationId !== el.value) u.capTask = '';
      remember(app);
      app.render();
    },
    'site-cap-task': (app, el) => {
      app.ui.site.capTask = el.value;
      remember(app);
      app.render();
    },
    'site-cap-gps': (app, el) => {
      app.ui.site.gps = el.checked;
      remember(app);
    },
    'site-cap-upload': async (app, el) => {
      const files = [...el.files];
      el.value = '';
      if (!files.length) return;
      const t = app.d.tasks.get(app.ui.site.capTask);
      if (!t) return app.toast(tr('Choose the task first.'), 'error');
      const root = el.closest('.site');
      const caption = root.querySelector('[data-cap-caption]')?.value.trim() || '';
      const category = root.querySelector('[data-cap-category]')?.value || '';
      app.ui.site.capCategory = category;
      const status = () => document.querySelector('[data-cap-status]');
      const coords = app.ui.site.gps ? await position() : null;
      try {
        const r = await uploadPhotos(app, files, { refType: 'tasks', refId: t.id, caption, category, coords, onStatus: (m) => { if (m && status()) status().textContent = m; } });
        app.editing = false;
        if (!r.queued) app.toast(r.done === 1 ? tr('Photo added to {no}.', { no: t.no }) : tr('{n} photos added to {no}.', { n: r.done, no: t.no }), 'good');
        else app.render();
      } catch (e) {
        app.toast(`${e.done ? `${e.done} added, then: ` : ''}${e.message}`, 'error');
      }
    },
  },
};
