// Floors: locations (block → floor/unit), activity templates repeated on every floor, and the
// activity × floor matrix (which activity is done on which floor). Shown as the "Floors" mode of
// Schedule & tasks; the server checks every rule again.

import { html, raw, icon, pill, fmtDate, plural, field, input, select, textarea, emptyState, collectLines, asArray, withOrig } from '../ui.js';
import { drawerLayout } from '../app.js';
import { WEATHER_TYPES } from '../weather.js';

export const locationLabel = (l) => (l ? [l.block, l.name].filter(Boolean).join(' · ') : '');

/** Locations in building order: blocks as first added, floors by their order. */
export function locationList(app) {
  const list = [...(app.db.locations || [])];
  const blockOrder = new Map();
  for (const l of [...list].sort((a, b) => a.order - b.order)) if (!blockOrder.has(l.block)) blockOrder.set(l.block, blockOrder.size);
  return list.sort((a, b) => blockOrder.get(a.block) - blockOrder.get(b.block) || a.order - b.order);
}
const blocksOf = (locs) => [...new Set(locs.map((l) => l.block))];

/** <select> options for a task's location, grouped by block. */
export function locationOptions(app) {
  return locationList(app).map((l) => ({ value: l.id, label: locationLabel(l) }));
}

// ---------------------------------------------------------------------------------------
// Matrix

const CELL = {
  done: ['done', 'Done'],
  qc: ['qc', 'Done — in QC'],
  in_progress: ['active', 'In progress'],
  on_hold: ['hold', 'On hold'],
  ready: ['ready', 'Ready to start'],
  blocked: ['wait', 'Waiting'],
};

export function floorsView(app) {
  const { d, db } = app;
  const u = app.ui.schedule;
  const can = app.can('schedule');
  const locs = locationList(app).filter((l) => !u.block || l.block === u.block);
  const templates = db.templates || [];
  const placed = d.taskList.filter((t) => t.locationId && locs.some((l) => l.id === t.locationId));
  // Rows: one per activity (the template activity, else the task name), in schedule order.
  const rows = [];
  const rowOf = new Map();
  for (const t of placed) {
    const key = (t.activity || t.name).trim();
    if (!rowOf.has(key)) {
      rowOf.set(key, rows.length);
      rows.push({ key, cells: new Map() });
    }
    const r = rows[rowOf.get(key)];
    if (!r.cells.has(t.locationId)) r.cells.set(t.locationId, []);
    r.cells.get(t.locationId).push(t);
  }
  const cellState = (t) => {
    const n = d.sched.byId[t.id];
    const q = d.qc.get(t.id);
    if (t.status === 'done') return q && !q.cleared && q.state !== 'none' ? 'qc' : 'done';
    return n.state;
  };
  const head = html`<div class="toolbar fm-tools">
    ${blocksOf(locationList(app)).length > 1 ? select('block', [{ value: '', label: 'All blocks' }, ...blocksOf(locationList(app)).map((b) => ({ value: b, label: b || '(no block)' }))], u.block || '', { attrs: 'data-change="ui-set" data-key="schedule.block" aria-label="Block"' }) : ''}
    <button class="btn" data-action="loc-manage">${icon('building')}Locations <span class="count">${(db.locations || []).length}</span></button>
    <button class="btn" data-action="tpl-list">${icon('layers')}Templates <span class="count">${templates.length}</span></button>
    ${can && templates.length && (db.locations || []).length ? html`<button class="btn primary" data-action="tpl-apply">${icon('plus')}Apply a template to floors</button>` : ''}
  </div>`;
  if (!locs.length || !rows.length) {
    return html`${head}<div class="card"><div class="card-body">${emptyState(
      !(db.locations || []).length ? 'No locations yet.' : 'No tasks are placed on these locations yet.',
      !(db.locations || []).length
        ? ' Add your blocks and floors under Locations (for example Tower 1: Stilt, 1st floor … 13th floor, Terrace). Then make a template of the activities repeated on every floor and apply it, or set a location on existing tasks with Edit.'
        : ' Apply a template to floors, or set the location on existing tasks with Edit.',
    )}</div></div>`;
  }
  const blocks = blocksOf(locs);
  const pctOf = (l) => {
    const ts = placed.filter((t) => t.locationId === l.id);
    const w = ts.reduce((a, t) => a + Math.max(1, d.sched.byId[t.id].duration), 0);
    return w ? Math.round(ts.reduce((a, t) => a + Math.max(1, d.sched.byId[t.id].duration) * (d.sched.byId[t.id].progress / 100), 0) / w * 100) : null;
  };
  return html`${head}
    <div class="fm-legend small">${Object.values(CELL).map(([c, l]) => html`<span><i class="fm-sw ${c}"></i>${l}</span>`)}<span><i class="fm-sw over"></i>Overdue</span></div>
    <div class="card flush"><div class="table-wrap fm-wrap"><table class="fm">
      <thead>
        ${blocks.length > 1 || blocks[0] ? html`<tr><th class="fm-act"></th>${blocks.map((b) => html`<th class="fm-block" colspan="${locs.filter((l) => l.block === b).length}">${b || '—'}</th>`)}</tr>` : ''}
        <tr><th class="fm-act">Activity</th>${locs.map((l) => html`<th class="fm-loc" title="${locationLabel(l)}"><span>${l.name}</span></th>`)}</tr>
        <tr class="fm-pct"><th class="fm-act muted small">Floor progress</th>${locs.map((l) => {
          const p = pctOf(l);
          return html`<td>${p == null ? '' : html`<span class="small ${p >= 100 ? 'good' : 'muted'}">${p}%</span>`}</td>`;
        })}</tr>
      </thead>
      <tbody>${rows.map((r) => html`<tr><th class="fm-act" title="${r.key}">${r.key}</th>${locs.map((l) => {
        const ts = r.cells.get(l.id) || [];
        if (!ts.length) return html`<td></td>`;
        return html`<td>${ts.map((t) => {
          const n = d.sched.byId[t.id];
          const st = cellState(t);
          const [cls, label] = CELL[st] || CELL.blocked;
          const tip = `${t.no} ${t.name}\n${label}${n.overdue ? ' · overdue' : ''}${t.status === 'in_progress' ? ` · ${n.progress}%` : ''}\n${t.status === 'done' ? `Finished ${fmtDate(t.actualEnd)}` : `${fmtDate(n.start)} – ${fmtDate(n.finish)}`}`;
          return html`<button class="fm-cell ${cls} ${n.overdue ? 'over' : ''}" data-action="open" data-type="task" data-id="${t.id}" data-tip="${tip}">${t.status === 'in_progress' ? `${n.progress}%` : t.no.replace('T-', '')}</button>`;
        })}</td>`;
      })}</tr>`)}</tbody>
    </table></div></div>`;
}

// ---------------------------------------------------------------------------------------
// Locations

function locationsModal(app) {
  const can = app.can('schedule');
  const locs = locationList(app);
  const blocks = blocksOf(locs);
  const used = (id) => app.db.tasks.filter((t) => t.locationId === id).length;
  const body = html`<div class="form">
    ${locs.length
      ? html`<div class="full">${blocks.map((b) => html`<div class="loc-block"><b>${b || '(no block)'}</b> <span class="muted small">${plural(locs.filter((l) => l.block === b).length, 'location')}</span>
          <div class="chips" style="margin-top:6px">${locs.filter((l) => l.block === b).map((l) => html`<span class="chip">${l.name}${used(l.id) ? html` <span class="muted">${used(l.id)}</span>` : ''}${can ? html` <a href="#" class="muted" data-action="loc-edit" data-id="${l.id}" aria-label="Edit ${l.name}">${icon('edit')}</a>${used(l.id) ? '' : html`<a href="#" class="muted" data-action="loc-delete" data-id="${l.id}" aria-label="Delete ${l.name}">${icon('x')}</a>`}` : ''}</span>`)}</div></div>`)}</div>`
      : html`<div class="muted full">No locations yet.</div>`}
    ${can ? html`
      <div class="full"><h3 style="margin:10px 0 4px">Add floors</h3></div>
      ${field('Block / tower', input('block', blocks.at(-1) || '', { placeholder: 'e.g. Tower 1' }), { hint: 'Leave empty for a single building.' })}
      ${field('Quick fill', html`<div class="qf"><input type="text" name="qfFrom" value="1" aria-label="From floor" style="width:60px"> to <input type="text" name="qfTo" value="" placeholder="13" aria-label="To floor" style="width:60px"> <button type="button" class="btn sm" data-action="loc-quickfill">Fill</button></div>`, { hint: 'Numbers make 1st floor, 2nd floor…' })}
      ${field('Floors / units, one per line, bottom to top', textarea('names', '', { placeholder: 'Stilt\n1st floor\n2nd floor\n…\nTerrace\nMumty & water tank', rows: 7 }), { full: true })}` : ''}
  </div>`;
  app.modal({
    title: 'Locations',
    body: String(body),
    submitLabel: 'Add floors',
    hideSubmit: !can,
    onSubmit: async (form, data) => {
      const names = String(data.names || '').split('\n').map((x) => x.trim()).filter(Boolean);
      if (!names.length) throw new Error('List at least one floor or unit.');
      await app.call('POST', '/locations/bulk', { block: data.block, names });
      app.toast(`${plural(names.length, 'location')} added.`, 'good');
    },
  });
}

const ordinal = (n) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};

function locationForm(app, id) {
  const l = app.db.locations.find((x) => x.id === id);
  app.modal({
    title: `Edit ${locationLabel(l)}`,
    body: String(html`<div class="form">
      ${field('Block / tower', input('block', l.block))}
      ${field('Floor / unit', input('name', l.name, { required: true }))}
      ${field('Order', input('order', l.order, { type: 'number', step: 'any' }), { hint: 'Lower comes first (bottom of the building).' })}
    </div>`),
    onSubmit: async (form, data) => {
      await app.call('PATCH', `/locations/${id}`, withOrig(l, { block: data.block, name: data.name, order: data.order }));
      app.toast('Location saved.', 'good');
      setTimeout(() => locationsModal(app), 0);
    },
  });
}

// ---------------------------------------------------------------------------------------
// Templates

const stepCount = (tpl) => plural(tpl.steps.length, 'activity', 'activities');
const appliedTo = (app, tpl) => [...new Set(app.db.tasks.filter((t) => t.templateId === tpl.id).map((t) => t.locationId))].map((id) => app.db.locations.find((l) => l.id === id)).filter(Boolean);

function templatesModal(app) {
  const list = app.db.templates || [];
  app.modal({
    title: 'Activity templates',
    body: String(html`<p class="small ink2" style="margin-top:0">The activities repeated on every floor or flat, with their durations and order. Apply one to several floors at once and each floor gets its own numbered tasks, linked to each other and to the floor below.</p>
      ${list.length ? html`<div class="list">${list.map((tpl) => html`<div class="list-item click" data-action="open" data-type="template" data-id="${tpl.id}"><span class="mono muted">${tpl.no}</span><div class="grow"><div class="title">${tpl.name}</div><div class="meta">${stepCount(tpl)} · on ${plural(appliedTo(app, tpl).length, 'location')}</div></div>${icon('arrowRight')}</div>`)}</div>` : emptyState('No templates yet.', ' Make one from scratch, or from the tasks already on a floor.')}`),
    hideSubmit: !app.can('schedule'),
    submitLabel: 'New template',
    extraButtons: app.can('schedule') && (app.db.locations || []).some((l) => app.db.tasks.some((t) => t.locationId === l.id)) ? String(html`<button type="button" class="btn" data-action="tpl-from-floor">${icon('layers')}From a floor's tasks</button>`) : '',
    onSubmit: async () => {
      setTimeout(() => templateForm(app, null), 0);
    },
  });
}

function templateDrawer(app, id) {
  const { d } = app;
  const tpl = (app.db.templates || []).find((x) => x.id === id);
  if (!tpl) return drawerLayout(app, { title: 'Template not found', body: '' });
  const can = app.can('schedule');
  const on = appliedTo(app, tpl);
  const acts = can ? html`<button class="btn primary" data-action="tpl-apply" data-id="${id}">${icon('plus')}Apply to floors</button><button class="btn" data-action="tpl-edit" data-id="${id}">${icon('edit')}Edit</button><button class="btn" data-action="tpl-copy" data-id="${id}">${icon('layers')}Duplicate</button><button class="btn ghost danger" data-action="tpl-delete" data-id="${id}">${icon('trash')}Delete</button>` : '';
  const totalDays = tpl.steps.reduce((a, s) => a + s.duration, 0);
  const body = html`
    ${tpl.notes ? html`<div class="section"><div style="white-space:pre-wrap">${tpl.notes}</div></div>` : ''}
    <div class="section"><h3>Activities</h3>
      <div class="table-wrap"><table class="t compact"><thead><tr><th class="num">#</th><th>Activity</th><th class="num">Days</th><th class="num">Wait</th><th>After</th><th>After floor below</th><th>QC</th></tr></thead>
      <tbody>${tpl.steps.map((s, i) => html`<tr><td class="num mono">${i + 1}</td><td><b style="font-weight:560">${s.name}</b><span class="sub">${d.phases.get(s.phaseId)?.name || ''}${s.weather ? ` · ${WEATHER_TYPES[s.weather]}` : ''}</span></td><td class="num">${s.duration}</td><td class="num">${s.lag || ''}</td><td class="mono">${s.after.join(', ') || html`<span class="muted">—</span>`}</td><td class="mono">${s.afterPrev.join(', ') || html`<span class="muted">—</span>`}</td><td>${s.qcRequired ? icon('shield') : ''}</td></tr>`)}</tbody></table></div>
      <div class="small muted" style="margin-top:6px">${stepCount(tpl)}, ${plural(totalDays, 'working day')} of work in all per floor. “Wait” is working days after the activities it follows (curing, setting).</div>
    </div>
    <div class="section"><h3>Applied to</h3>${on.length ? html`<div class="chips">${on.map((l) => html`<span class="chip">${locationLabel(l)}</span>`)}</div>` : html`<div class="muted small">Not applied to any floor yet.</div>`}</div>`;
  return drawerLayout(app, { eyebrow: tpl.no, title: tpl.name, actions: String(acts), body });
}

function stepRow(app, s = {}, i = '') {
  return html`<div class="line-row tpl" data-line>
    <span class="mono muted tpl-n">${i}</span>
    <input type="hidden" value="${s.weather || ''}" data-field="weather">
    <input type="text" value="${s.name || ''}" placeholder="Activity, e.g. Shuttering" data-field="name" aria-label="Activity">
    ${select('', app.d.phaseList.map((p) => ({ value: p.id, label: p.code })), s.phaseId || app.d.phaseList[0]?.id, { attrs: 'data-field="phaseId" aria-label="Phase"' })}
    <input type="number" min="0" value="${s.duration ?? 1}" data-field="duration" aria-label="Days" title="Working days">
    <input type="number" min="0" value="${s.lag || ''}" placeholder="0" data-field="lag" aria-label="Wait" title="Wait after (working days)">
    <input type="text" value="${(s.after || []).join(', ')}" placeholder="e.g. 1, 2" data-field="after" aria-label="After activities" title="Numbers of earlier activities on the same floor">
    <input type="text" value="${(s.afterPrev || []).join(', ')}" placeholder="—" data-field="afterPrev" aria-label="After floor below" title="Numbers of activities on the floor below">
    ${select('', [{ value: 'true', label: 'QC' }, { value: 'false', label: 'No QC' }], String(s.qcRequired ?? app.d.qc.settings.newTasks), { attrs: 'data-field="qcRequired" aria-label="QC"' })}
    <button type="button" class="btn ghost icon" data-action="lines-remove" aria-label="Remove">${icon('x')}</button>
  </div>`;
}

function templateForm(app, id, seed = null) {
  const tpl = id ? app.db.templates.find((x) => x.id === id) : null;
  const src = tpl || seed || { name: '', notes: '', steps: [] };
  const body = html`<div class="form">
    ${field('Template name', input('name', src.name, { required: true, placeholder: 'e.g. Typical floor — Tower 1' }), { full: true })}
    <div class="field full" data-lines="steps"><label>Activities, in order</label>
      <div class="line-row tpl line-head"><span>#</span><span>Activity</span><span>Phase</span><span>Days</span><span>Wait</span><span>After #</span><span>After floor below #</span><span>QC</span><span></span></div>
      <template>${stepRow(app, {}, '+')}</template>
      <div class="lines lines-rows">${(src.steps.length ? src.steps : [{}]).map((s, i) => stepRow(app, s, i + 1))}</div>
      <div><button type="button" class="btn sm" data-action="lines-add" data-target="steps">${icon('plus')}Add activity</button></div>
      <span class="hint"><b>After #</b>: earlier activities on the same floor that must finish first. <b>After floor below #</b>: activities on the floor below that must finish first (e.g. slab of floor 2 after columns of floor 1). <b>Wait</b>: working days to wait after those (curing). Numbers are the row numbers, counted from 1 after you save.</span>
    </div>
    ${field('Notes', textarea('notes', src.notes), { full: true })}
  </div>`;
  app.modal({
    title: tpl ? `Edit ${tpl.no}` : 'New activity template',
    wide: true,
    body: String(body),
    submitLabel: tpl ? 'Save template' : 'Create template',
    onSubmit: async (form, data) => {
      const steps = collectLines(form, 'steps').filter((s) => s.name.trim());
      const payload = { name: data.name, notes: data.notes, steps };
      if (tpl) {
        await app.call('PATCH', `/templates/${tpl.id}`, withOrig(tpl, payload));
        app.toast(`${tpl.no} saved. Tasks already made from it don't change.`, 'good');
      } else {
        const r = await app.call('POST', '/templates', payload);
        app.toast('Template created.', 'good');
        app.openDrawer('template', r.created);
      }
    },
  });
}

/** A template from the tasks already on one floor, with their order and links kept. */
function fromFloorForm(app) {
  const locs = locationList(app).filter((l) => app.db.tasks.some((t) => t.locationId === l.id));
  app.modal({
    title: 'Template from a floor',
    body: String(html`<div class="form">
      ${field('Floor', select('loc', locs.map((l) => ({ value: l.id, label: `${locationLabel(l)} (${app.db.tasks.filter((t) => t.locationId === l.id).length} tasks)` })), locs[0]?.id), { full: true })}
      <div class="small muted full">Its tasks become the activities, in schedule order, with their durations, waits, QC and the links between them. Links to other floors aren't copied: set “After floor below” in the editor that opens next.</div>
    </div>`),
    submitLabel: 'Continue',
    onSubmit: async (form, data) => {
      const loc = app.db.locations.find((l) => l.id === data.loc);
      const tasks = app.d.taskList.filter((t) => t.locationId === loc.id);
      const idx = new Map(tasks.map((t, i) => [t.id, i + 1]));
      const steps = tasks.map((t, i) => ({
        name: t.activity || t.name.replace(` — ${locationLabel(loc)}`, ''),
        phaseId: t.phaseId,
        duration: t.duration,
        lag: t.lag || 0,
        after: t.prerequisites.map((p) => idx.get(p)).filter((n) => n && n < i + 1),
        afterPrev: [],
        qcRequired: !!t.qcRequired,
      }));
      setTimeout(() => templateForm(app, null, { name: `Typical floor (from ${locationLabel(loc)})`, notes: '', steps }), 0);
    },
  });
}

function applyForm(app, id) {
  const { d } = app;
  const list = app.db.templates || [];
  const tpl = list.find((x) => x.id === id) || list[0];
  const locs = locationList(app);
  const used = new Set(app.db.tasks.filter((t) => t.templateId === tpl.id).map((t) => t.locationId));
  const blocks = blocksOf(locs);
  const body = html`<div class="form">
    ${field('Template', select('tpl', list.map((x) => ({ value: x.id, label: `${x.no} · ${x.name} (${stepCount(x)})` })), tpl.id, { attrs: 'data-change="tpl-apply-switch"' }), { full: true })}
    <div class="field full"><label>Floors / units, bottom to top</label>
      <div class="loc-pick">${blocks.map((b) => html`<div class="loc-block"><div class="small"><b>${b || '(no block)'}</b> <a href="#" data-action="loc-pick-all" data-block="${b}">all</a> · <a href="#" data-action="loc-pick-none" data-block="${b}">none</a></div>
        <div class="loc-checks">${locs.filter((l) => l.block === b).map((l) => html`<label class="checkbox ${used.has(l.id) ? 'muted' : ''}"><input type="checkbox" name="locationIds" value="${l.id}" data-block="${b}" ${raw(used.has(l.id) ? 'disabled' : '')}>${l.name}${used.has(l.id) ? ' (done)' : ''}</label>`)}</div></div>`)}</div>
      <span class="hint">Greyed floors already have this template.</span>
    </div>
    ${field('Link each floor to the one below', select('chain', [{ value: 'true', label: 'Yes — use “After floor below”' }, { value: 'false', label: 'No — floors run independently' }], 'true'), { hint: 'Within the floors you tick, in this order. The first ticked floor also links to the floor below it, if that floor already has this template.' })}
    ${field('First activities start after', select('after', [{ value: '', label: '— nothing (start any time) —' }, ...d.taskList.map((t) => ({ value: t.id, label: `${t.no} ${t.name}` }))], ''), { hint: 'Optional: e.g. the structure sign-off, for activities that wait on nothing else.', full: true })}
  </div>`;
  app.modal({
    title: 'Apply a template to floors',
    wide: true,
    body: String(body),
    submitLabel: 'Make tasks',
    onSubmit: async (form, data) => {
      const ids = asArray(data.locationIds);
      if (!ids.length) throw new Error('Tick at least one floor.');
      const chosen = app.db.templates.find((x) => x.id === data.tpl);
      // The floor just below the first ticked one, in building order, if the template is already on it.
      const pos = locs.findIndex((l) => l.id === ids[0]);
      const below = pos > 0 && locs[pos - 1].block === locs[pos].block ? locs[pos - 1].id : null;
      const r = await app.call('POST', `/templates/${chosen.id}/apply`, { locationIds: ids, chain: data.chain, after: data.after ? [data.after] : [], prevLocationId: below });
      app.toast(`${plural(r.created.length, 'task')} made on ${plural(ids.length, 'floor')}.`, 'good');
      app.ui.schedule.mode = 'floors';
      app.render();
    },
  });
}

export const floorDrawers = { template: templateDrawer };

export const floorActions = {
  'loc-manage': (app) => locationsModal(app),
  'loc-edit': (app, el) => locationForm(app, el.dataset.id),
  'loc-delete': async (app, el) => {
    const l = app.db.locations.find((x) => x.id === el.dataset.id);
    await app.mutate('DELETE', `/locations/${l.id}`, undefined, `${locationLabel(l)} removed.`);
    locationsModal(app);
  },
  'loc-quickfill': (app, el) => {
    const form = el.closest('form');
    const a = parseInt(form.qfFrom.value, 10);
    const b = parseInt(form.qfTo.value, 10);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a || b - a > 200) return app.toast('Give a from and to floor number, e.g. 1 to 13.', 'error');
    const lines = [];
    for (let i = a; i <= b; i++) lines.push(i === 0 ? 'Ground floor' : `${ordinal(i)} floor`);
    const ta = form.querySelector('textarea[name="names"]');
    ta.value = [ta.value.trim(), ...lines].filter(Boolean).join('\n');
  },
  'tpl-list': (app) => templatesModal(app),
  'tpl-from-floor': (app) => {
    app.closeModal(false);
    fromFloorForm(app);
  },
  'tpl-edit': (app, el) => templateForm(app, el.dataset.id),
  'tpl-copy': (app, el) => {
    const tpl = app.db.templates.find((x) => x.id === el.dataset.id);
    templateForm(app, null, { ...tpl, name: `${tpl.name} (copy)` });
  },
  'tpl-delete': async (app, el) => {
    const tpl = app.db.templates.find((x) => x.id === el.dataset.id);
    if (!(await app.confirm({ title: `Delete ${tpl.no}?`, message: `“${tpl.name}” is removed. Tasks already made from it stay as they are.`, confirmLabel: 'Delete', danger: true }))) return;
    if (await app.mutate('DELETE', `/templates/${tpl.id}`, undefined, `${tpl.no} deleted.`)) app.closeDrawer();
  },
  'tpl-apply': (app, el) => applyForm(app, el.dataset.id),
  'tpl-apply-switch': (app, el) => applyForm(app, el.value),
  'loc-pick-all': (app, el) => el.closest('.loc-block').querySelectorAll('input[type=checkbox]:not(:disabled)').forEach((c) => (c.checked = true)),
  'loc-pick-none': (app, el) => el.closest('.loc-block').querySelectorAll('input[type=checkbox]').forEach((c) => (c.checked = false)),
};
