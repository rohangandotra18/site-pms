import { html, raw, icon, pill, avatar, money, qty, fmtDate, plural, field, input, select, textarea, collectLines, emptyState, dateLabel, withOrig } from '../ui.js';
import { drawerLayout } from '../app.js';
import { t as tr } from '../i18n.js';
import { photoSection, photoActions } from '../photos.js';
import { reportActions } from '../report.js';
import { addDays, diffDays } from '../schedule.js';
import { barChart, legend } from '../charts.js';
import { OBSERVED, weatherLabel } from '../weather.js';

const weekday = (iso) => dateLabel(new Date(`${iso}T00:00:00`), { weekday: 'short' });
const wIcon = (c) => OBSERVED[c]?.icon || 'cloud';
const wLabel = (c) => tr(OBSERVED[c]?.label || c);

export function weatherChip(w) {
  if (!w) return '';
  return html`<span class="wx-chip" data-tip="${wLabel(w.condition)}${w.rainMm ? ` · ${w.rainMm} mm rain` : ''}${w.windKmh ? ` · wind ${w.windKmh} km/h` : ''}">${icon(wIcon(w.condition))}${w.tempMax != null ? `${w.tempMax}°` : ''}${w.rainMm ? html`<span class="muted"> ${w.rainMm} mm</span>` : ''}</span>`;
}

function render(app) {
  const { db, d } = app;
  const u = app.ui.diary;
  const logs = db.dailyLogs || [];
  const today = d.today;
  const todayLog = d.logByDate.get(today);
  const last30 = logs.filter((l) => diffDays(today, l.date) < 30);
  const last7 = logs.filter((l) => diffDays(today, l.date) < 7);
  const hours7 = last7.reduce((a, l) => a + d.logHours(l), 0);
  const cost30 = last30.reduce((a, l) => a + d.logCost(l), 0);
  const lost30 = last30.reduce((a, l) => a + (l.hoursLost || 0), 0);
  const avgCrew = last7.length ? Math.round(last7.reduce((a, l) => a + d.logPeople(l), 0) / last7.length) : 0;

  // 30-day hours chart (one bar per calendar day, empty on days without a diary).
  const bars = [];
  for (let i = 29; i >= 0; i--) {
    const date = addDays(today, -i);
    const l = d.logByDate.get(date);
    const h = l ? d.logHours(l) : 0;
    const wet = l && ['rain', 'heavy_rain'].includes(l.weather.condition);
    bars.push({
      label: new Date(`${date}T00:00:00`).getDate(),
      value: h,
      color: wet ? 'var(--series-2)' : 'var(--series-1)',
      tip: l ? `${fmtDate(date)} · ${weekday(date)}\n${plural(d.logPeople(l), 'person', 'people')} · ${h} h · ${money(d.logCost(l))}\n${wLabel(l.weather.condition)}${l.weather.rainMm ? `, ${l.weather.rainMm} mm` : ''}${l.hoursLost ? ` · ${l.hoursLost} h lost` : ''}` : `${fmtDate(date)} · no diary entry`,
    });
  }

  const q = (u.q || '').trim().toLowerCase();
  const list = logs.filter((l) => !q || `${l.date} ${l.notes} ${wLabel(l.weather.condition)}`.toLowerCase().includes(q));
  const shown = list.slice(0, u.limit || 30);

  return html`
    <div class="page-head">
      <div><h1>${tr('Site diary')}</h1><p>${tr('The daily record of the site: who worked and on which task, materials used, weather and progress. Saving an entry updates stock, labour cost and task progress straight away.')}</p></div>
      <div class="page-actions">${app.can('sitelog')
        ? todayLog
          ? html`<button class="btn" data-action="open" data-type="log" data-id="${todayLog.id}">${icon('diary')}Open today's entry</button>`
          : html`<button class="btn primary" data-action="log-new">${icon('plus')}${tr("Write today's diary")}</button>`
        : ''}${app.can('sitelog') ? html`<button class="btn" data-action="log-new" data-past="1">${icon('calendar')}${tr('Back-date an entry')}</button>` : ''}</div>
    </div>
    ${!todayLog && app.can('sitelog') ? html`<div class="notice warn" style="margin-bottom:16px">${icon('clock')}<div><b>${tr('No diary entry for today yet.')}</b> ${tr('Record attendance, materials and weather before the end of the shift.')}</div></div>` : ''}
    <div class="tiles">
      <div class="tile"><div class="label"><span class="ic">${icon('hardhat')}</span>Average crew on site</div><div class="value">${avgCrew}</div><div class="foot">people per day, last 7 days</div></div>
      <div class="tile"><div class="label"><span class="ic">${icon('clock')}</span>Hours this week</div><div class="value">${qty(Math.round(hours7), 0)}</div><div class="foot">${plural(last7.length, 'day')} logged</div></div>
      <div class="tile"><div class="label"><span class="ic">${icon('coins')}</span>Labour cost, 30 days</div><div class="value">${money(cost30, { compact: true })}</div><div class="foot">${money(d.labourPaid, { compact: true })} since the diary began</div></div>
      <div class="tile"><div class="label"><span class="ic">${icon('rain')}</span>Hours lost to weather</div><div class="value">${lost30}</div><div class="foot">last 30 days</div></div>
    </div>
    <div class="card" style="margin-bottom:16px"><div class="card-head"><div><h2>Hours on site — last 30 days</h2><div class="sub">Each bar is one day's diary; hover for crew, cost and weather</div></div>${raw(legend([{ name: 'Dry day', color: 'var(--series-1)' }, { name: 'Rain day', color: 'var(--series-2)' }]))}</div>
      <div class="card-body">${raw(barChart(bars, { width: 1200, height: 230, labelEvery: 2, yFmt: (v) => `${Math.round(v)} h` }))}</div></div>
    <div class="toolbar"><label class="search">${icon('search')}<input type="search" placeholder="Search notes, dates, weather" value="${u.q || ''}" data-input="ui-set" data-key="diary.q" aria-label="Search diary"></label><span class="muted small">${plural(list.length, 'entry', 'entries')}</span></div>
    <div class="card flush">${shown.length
      ? html`<div class="table-wrap"><table class="t">
        <thead><tr><th>Date</th><th>Weather</th><th class="num">People</th><th class="num">Hours</th><th class="num">Labour</th><th>Materials used</th><th>Notes</th></tr></thead>
        <tbody>${shown.map((l) => html`<tr class="click" data-action="open" data-type="log" data-id="${l.id}">
          <td class="nowrap"><b style="font-weight:600">${fmtDate(l.date)}</b><span class="sub">${weekday(l.date)}${l.date === today ? ' · today' : ''}</span></td>
          <td class="nowrap">${weatherChip(l.weather)}${l.hoursLost ? html`<span class="sub">${l.hoursLost} h lost</span>` : ''}</td>
          <td class="num">${d.logPeople(l)}</td>
          <td class="num">${d.logHours(l)}</td>
          <td class="num">${money(d.logCost(l))}</td>
          <td>${l.materials.length ? html`<div class="chips">${l.materials.slice(0, 2).map((m) => html`<span class="pill outline">${qty(m.qty)} ${d.items.get(m.itemId)?.unit} ${d.items.get(m.itemId)?.name}</span>`)}${l.materials.length > 2 ? html`<span class="pill outline">+${l.materials.length - 2}</span>` : ''}</div>` : html`<span class="muted small">—</span>`}</td>
          <td class="small ink2" style="max-width:380px">${l.notes.length > 120 ? `${l.notes.slice(0, 120)}…` : l.notes}</td>
        </tr>`)}</tbody></table></div>
        ${list.length > shown.length ? html`<div style="padding:12px;text-align:center"><button class="btn" data-action="ui-set" data-key="diary.limit" data-value="${(u.limit || 30) + 30}">Show more</button></div>` : ''}`
      : emptyState('No diary entries yet.', app.can('sitelog') ? 'Write the first one with “Write today’s diary”.' : '')}</div>`;
}

function logDrawer(app, id) {
  const { d } = app;
  const l = d.logs.get(id);
  const byTask = new Map();
  for (const a of l.attendance) {
    const k = a.taskId || '';
    if (!byTask.has(k)) byTask.set(k, []);
    byTask.get(k).push(a);
  }
  const share = html`<button class="btn" data-action="log-share" data-id="${id}">${icon('message')}${tr('Share report')}</button>`;
  const acts = app.can('sitelog')
    ? html`<button class="btn primary" data-action="log-edit" data-id="${id}">${icon('edit')}Edit entry</button>${share}<button class="btn ghost danger" data-action="log-delete" data-id="${id}">${icon('trash')}Delete</button>`
    : share;
  const w = l.weather;
  const body = html`
    <div class="section"><h3>Weather on site</h3>
      <div class="wx-obs">${icon(wIcon(w.condition), 'lg')}<div><b>${wLabel(w.condition)}</b><div class="small ink2">${w.tempMax != null ? `High ${w.tempMax}°C` : ''}${w.tempMin != null ? ` · low ${w.tempMin}°C` : ''} · rain ${w.rainMm || 0} mm · wind ${w.windKmh || 0} km/h${l.hoursLost ? ` · ${l.hoursLost} h lost to weather` : ''}</div></div></div>
    </div>
    ${l.notes ? html`<div class="section"><h3>Notes</h3><div style="white-space:pre-wrap">${l.notes}</div></div>` : ''}
    <div class="section"><h3>Named workers (${l.attendance.length}) · ${money(d.logCost(l) - d.logContractCost(l))}</h3>
      ${[...byTask.entries()].map(([taskId, rows]) => {
        const t = taskId && d.tasks.get(taskId);
        return html`<div class="small" style="margin:10px 0 4px;font-weight:600">${t ? html`<a href="#" data-action="open" data-type="task" data-id="${t.id}">${t.no} ${t.name}</a>` : 'Site management / general'}</div>
          <div class="table-wrap"><table class="t compact"><tbody>${rows.map((a) => {
            const wk = d.workers.get(a.workerId);
            return html`<tr class="click" data-action="open" data-type="worker" data-id="${a.workerId}"><td>${wk?.name || 'Former worker'}<span class="sub">${wk?.trade || ''}</span></td><td class="num">${a.hours} h</td><td class="num">${money((a.hours / 8) * (wk?.dailyRate || 0))}</td></tr>`;
          })}</tbody></table></div>`;
      })}
      ${!l.attendance.length ? html`<div class="muted small">No named workers recorded.</div>` : ''}
    </div>
    ${(l.headcount || []).length ? html`<div class="section"><h3>Contractor labour (${l.headcount.reduce((a, h) => a + h.count, 0)} heads) · ${money(d.logContractCost(l))}</h3>
      <div class="table-wrap"><table class="t compact"><tbody>${l.headcount.map((h) => {
        const c = d.contractors.get(h.contractorId);
        const t = h.taskId && d.tasks.get(h.taskId);
        return html`<tr><td>${h.category}<span class="sub">${c?.name || 'Former contractor'}${t ? ` · ${t.no} ${t.name}` : ''}</span></td><td class="num">${h.count} × ${money(h.rate)}</td><td class="num">${money(h.count * h.rate)}</td></tr>`;
      })}</tbody></table></div></div>` : ''}
    <div class="section"><h3>Materials used</h3>${l.materials.length
      ? html`<div class="table-wrap"><table class="t compact"><tbody>${l.materials.map((m) => {
          const it = d.items.get(m.itemId);
          const t = m.taskId && d.tasks.get(m.taskId);
          return html`<tr class="click" data-action="open" data-type="item" data-id="${m.itemId}"><td>${it?.name}<span class="sub">${t ? `${t.no} ${t.name}` : 'General site use'}</span></td><td class="num">${qty(m.qty)} ${it?.unit}</td></tr>`;
        })}</tbody></table></div>`
      : html`<div class="muted small">No materials logged.</div>`}</div>
    ${photoSection(app, 'dailyLogs', l.id, { title: 'Site photos', canAdd: app.can('sitelog'), hint: 'No photos for this day. Add progress, slab, safety or incident photos as a record.' })}
    ${(l.progress || []).length ? html`<div class="section"><h3>Progress reported</h3><div class="list">${l.progress.map((p) => html`<div class="list-item click" data-action="open" data-type="task" data-id="${p.taskId}"><span class="mono muted">${d.tasks.get(p.taskId)?.no}</span><div class="grow"><div class="title">${d.tasks.get(p.taskId)?.name}</div></div><b>${p.progress}%</b></div>`)}</div></div>` : ''}
    <div class="small muted" style="margin-top:20px">Written by ${app.userName(l.authorId)}${l.updatedBy && l.updatedBy !== l.authorId ? ` · last edited by ${app.userName(l.updatedBy)}` : ''}</div>`;
  return drawerLayout(app, { eyebrow: `Site diary · ${weekday(l.date)}`, title: fmtDate(l.date, { year: true }), pills: String(weatherChip(l.weather)), actions: String(acts), body });
}

function logForm(app, id, { past = false } = {}) {
  const { db, d } = app;
  const l = id ? d.logs.get(id) : null;
  // Back-dating starts on the latest past day that has no entry yet (yesterday is usually written).
  let pastDay = addDays(d.today, -1);
  for (let i = 0; i < 60 && d.logByDate.get(pastDay); i++) pastDay = addDays(pastDay, -1);
  const date = l?.date || (past ? pastDay : d.today);
  const running = d.taskList.filter((t) => t.status === 'in_progress');
  const startable = d.taskList.filter((t) => ['ready', 'in_progress', 'on_hold'].includes(d.sched.byId[t.id].state));
  const taskOpts = [{ group: 'Running', options: running.map((t) => ({ value: t.id, label: `${t.no} ${t.name}` })) }, { group: 'Other open tasks', options: d.taskList.filter((t) => t.status !== 'done' && t.status !== 'in_progress').map((t) => ({ value: t.id, label: `${t.no} ${t.name}` })) }, { group: 'Finished', options: d.taskList.filter((t) => t.status === 'done').map((t) => ({ value: t.id, label: `${t.no} ${t.name}` })) }].filter((g) => g.options.length);

  // Default crew for a new day: people on in-progress work orders (at that WO's task) plus site staff.
  const defaults = {};
  if (!l) {
    for (const w of db.workOrders.filter((x) => x.status === 'in_progress')) for (const wid of w.assigneeIds) defaults[wid] ||= { hours: 8, taskId: w.taskId };
    for (const wk of db.workers) if (wk.crew === 'Site staff' && wk.status === 'active') defaults[wk.id] ||= { hours: 8, taskId: '' };
  }
  const att = Object.fromEntries((l?.attendance || []).map((a) => [a.workerId, a]));
  const crews = [...new Set(db.workers.map((w) => w.crew || 'No crew'))].sort();
  const workerRows = crews.map((c) => html`<div class="att-crew">${c}</div>${db.workers
    .filter((w) => (w.crew || 'No crew') === c && (w.status !== 'inactive' || att[w.id]))
    .map((w) => {
      const a = att[w.id] || defaults[w.id] || {};
      return html`<div class="line-row att" data-line>
        <input type="hidden" data-field="workerId" value="${w.id}">
        <span class="att-name">${w.name}<span class="muted small"> · ${w.trade}${w.status === 'on_leave' ? ' · on leave' : ''}</span></span>
        <input type="number" min="0" max="24" step="0.5" placeholder="—" value="${a.hours ?? ''}" data-field="hours" aria-label="Hours for ${w.name}">
        ${select('', taskOpts, a.taskId || '', { placeholder: tr('General / site'), attrs: `data-field="taskId" aria-label="Task for ${w.name}"` })}
      </div>`;
    })}`);

  const matRow = (m = {}) => html`<div class="line-row mat3" data-line>
    ${select('', db.items.map((it) => ({ value: it.id, label: `${it.name} (${qty(it.onHand)} ${it.unit} in stock)` })), m.itemId || '', { placeholder: tr('Material…'), attrs: 'data-field="itemId" aria-label="Material"' })}
    <input type="number" min="0" step="any" value="${m.qty ?? ''}" placeholder="${tr('Qty')}" data-field="qty" aria-label="Quantity">
    ${select('', taskOpts, m.taskId || '', { placeholder: tr('General use'), attrs: 'data-field="taskId" aria-label="Used on task"' })}
    <button type="button" class="btn ghost icon" data-action="lines-remove" aria-label="Remove">${icon('x')}</button>
  </div>`;
  // Contractor labour: one option per contractor category. A new day starts from the last entry's headcount.
  const lcs = (db.labourContractors || []).filter((c) => c.status === 'active' || (l?.headcount || []).some((h) => h.contractorId === c.id));
  const catOpts = lcs.map((c) => ({ group: c.name, options: c.rates.map((r) => ({ value: `${c.id}|${r.category}`, label: `${r.category} — ${money(r.rate)}/day` })) }));
  const lastLog = !l && (db.dailyLogs || []).filter((x) => x.date < date).sort((a, b) => b.date.localeCompare(a.date))[0];
  const startHeads = l ? l.headcount || [] : (lastLog?.headcount || []).filter((h) => lcs.some((c) => c.id === h.contractorId && c.status === 'active'));
  const headRow = (h = {}) => html`<div class="line-row mat3" data-line>
    ${select('', catOpts, h.contractorId ? `${h.contractorId}|${h.category}` : '', { placeholder: tr('Contractor & category…'), attrs: 'data-field="cat" aria-label="Contractor and category"' })}
    <input type="number" min="0" step="1" value="${h.count ?? ''}" placeholder="${tr('Heads')}" data-field="count" aria-label="Headcount">
    ${select('', taskOpts, h.taskId || '', { placeholder: tr('General / site'), attrs: 'data-field="taskId" aria-label="Task"' })}
    <button type="button" class="btn ghost icon" data-action="lines-remove" aria-label="Remove">${icon('x')}</button>
  </div>`;
  const prog = Object.fromEntries((l?.progress || []).map((p) => [p.taskId, p.progress]));
  const w = l?.weather || {};
  const fc = d.weather?.daily?.find((x) => x.date === date);

  const body = html`<div class="form">
    ${field(tr('Date'), input('date', date, { type: 'date', required: true, max: d.today }))}
    ${field(tr('Hours lost to weather'), input('hoursLost', l?.hoursLost ?? 0, { type: 'number', min: 0, max: 24, step: 0.5 }))}
    <div class="field full"><label>${tr('Weather on site')} ${fc && !l ? html`<button type="button" class="btn sm" data-action="log-fill-weather" style="margin-left:8px">${icon('weather')}${tr("Fill from today's forecast")}</button>` : ''}</label>
      <div class="wx-grid">
        ${select('w_condition', Object.entries(OBSERVED).map(([k, v]) => ({ value: k, label: tr(v.label) })), w.condition || 'clear')}
        <input type="number" name="w_tempMax" value="${w.tempMax ?? ''}" placeholder="${tr('High °C')}" aria-label="High temperature">
        <input type="number" name="w_tempMin" value="${w.tempMin ?? ''}" placeholder="${tr('Low °C')}" aria-label="Low temperature">
        <input type="number" name="w_rainMm" value="${w.rainMm ?? ''}" min="0" step="0.1" placeholder="${tr('Rain mm')}" aria-label="Rain in mm">
        <input type="number" name="w_windKmh" value="${w.windKmh ?? ''}" min="0" placeholder="${tr('Wind km/h')}" aria-label="Wind km/h">
      </div>
    </div>
    <div class="field full" data-lines="att"><label>${tr('Attendance — hours worked and the task each person worked on (leave blank if absent)')}</label>
      <div class="att-wrap lines-rows">${workerRows}</div>
    </div>
    ${lcs.length ? html`<div class="field full" data-lines="heads"><label>${tr('Contractor labour — headcount per category')}${!l && lastLog?.headcount?.length ? html` <span class="muted small">(${tr('copied from {date} — adjust', { date: fmtDate(lastLog.date) })})</span>` : ''}</label>
      <template>${headRow()}</template>
      <div class="lines lines-rows">${startHeads.map(headRow)}</div>
      <div><button type="button" class="btn sm" data-action="lines-add" data-target="heads">${icon('plus')}${tr('Add category')}</button></div>
    </div>` : ''}
    <div class="field full" data-lines="mat"><label>${tr('Materials used today (deducted from stock, except what was already issued to that task)')}</label>
      <template>${matRow()}</template>
      <div class="lines lines-rows">${(l?.materials || []).map(matRow)}</div>
      <div><button type="button" class="btn sm" data-action="lines-add" data-target="mat">${icon('plus')}${tr('Add material')}</button></div>
    </div>
    ${running.length ? html`<div class="field full" data-lines="prog"><label>${tr('Progress on running tasks (% complete — blank keeps it as is)')}</label>
      <div class="lines-rows">${running.map((t) => html`<div class="line-row prog" data-line><input type="hidden" data-field="taskId" value="${t.id}"><span>${t.no} ${t.name} <span class="muted small">now ${d.sched.byId[t.id].progress}%</span></span><input type="number" min="0" max="100" step="5" placeholder="%" value="${prog[t.id] ?? ''}" data-field="progress" aria-label="Progress for ${t.no}"></div>`)}</div></div>` : ''}
    ${field(tr('Notes — work done, deliveries, visitors, incidents, delays'), textarea('notes', l?.notes, { rows: 3 }), { full: true })}
  </div>`;
  app.modal({
    title: l ? `${tr('Site diary')} · ${fmtDate(l.date, { year: true })}` : tr('New site diary entry'),
    wide: true,
    body: String(body),
    submitLabel: l ? tr('Save entry') : tr('Save diary'),
    onMount: (form) => {
      form.fillWeather = () => {
        if (!fc) return;
        const cond = fc.rainMm > 10 ? 'heavy_rain' : fc.rainMm > 1 ? 'rain' : fc.tMin <= 0 ? 'frost' : fc.windMax >= 45 ? 'wind' : fc.code <= 1 ? 'clear' : 'cloudy';
        form.w_condition.value = cond;
        form.w_tempMax.value = fc.tMax;
        form.w_tempMin.value = fc.tMin;
        form.w_rainMm.value = fc.rainMm;
        form.w_windKmh.value = fc.windMax;
      };
    },
    onSubmit: async (form, data) => {
      const payload = {
        date: data.date,
        hoursLost: data.hoursLost,
        notes: data.notes,
        weather: { condition: data.w_condition, tempMax: data.w_tempMax, tempMin: data.w_tempMin, rainMm: data.w_rainMm, windKmh: data.w_windKmh },
        attendance: collectLines(form, 'att').filter((a) => Number(a.hours) > 0),
        headcount: collectLines(form, 'heads')
          .filter((h) => h.cat && Number(h.count) > 0)
          .map((h) => ({ contractorId: h.cat.split('|')[0], category: h.cat.slice(h.cat.indexOf('|') + 1), count: h.count, taskId: h.taskId })),
        materials: collectLines(form, 'mat').filter((m) => m.itemId && Number(m.qty) > 0),
        progress: collectLines(form, 'prog').filter((p) => p.progress !== ''),
      };
      const r = l ? await app.call('PATCH', `/dailyLogs/${l.id}`, withOrig(l, payload)) : await app.call('POST', '/dailyLogs', payload);
      if (r.queued) return; // saved offline; sent when the signal is back
      const heads = payload.headcount.reduce((a, h) => a + Number(h.count), 0);
      app.toast(`Diary saved — ${plural(payload.attendance.length + heads, 'person', 'people')}, ${payload.materials.length ? `${plural(payload.materials.length, 'material line')} recorded` : 'no materials'}.`);
      app.openDrawer('log', r.created, { replace: true });
    },
  });
}

export default {
  id: 'diary',
  label: 'Site diary',
  icon: 'diary',
  defaults: { q: '', limit: 30 },
  badge: (app) => (app.can('sitelog') && !app.d.logByDate.get(app.d.today) ? { n: '!', kind: 'warn', title: "Today's diary not written yet" } : null),
  render,
  drawers: { log: logDrawer },
  actions: {
    ...photoActions,
    ...reportActions,
    'log-new': (app, el) => logForm(app, null, { past: !!el.dataset.past }),
    'log-edit': (app, el) => logForm(app, el.dataset.id),
    'log-fill-weather': (app, el) => el.closest('form').fillWeather?.(),
    'log-delete': async (app, el) => {
      const l = app.d.logs.get(el.dataset.id);
      if (!(await app.confirm({ title: `Delete the diary for ${fmtDate(l.date)}?`, message: 'Attendance and hours for that day are removed, and any materials it logged go back into stock.', confirmLabel: 'Delete entry', danger: true }))) return;
      if (await app.mutate('DELETE', `/dailyLogs/${l.id}`, undefined, 'Diary entry deleted.')) app.closeDrawer();
    },
  },
};

export { weatherLabel };
