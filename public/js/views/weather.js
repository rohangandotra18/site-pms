import { html, raw, icon, pill, fmtDate, plural, timeAgo, emptyState, dateLabel } from '../ui.js';
import { barChart, legend } from '../charts.js';
import { weatherLabel, weatherRisk, WEATHER_TYPES, OBSERVED } from '../weather.js';

const dayName = (iso, today) => (iso === today ? 'Today' : dateLabel(new Date(`${iso}T00:00:00`), { weekday: 'short' }));

export function forecastStrip(app, days = 7, compact = false) {
  const { d } = app;
  const w = d.weather;
  if (!w) return '';
  return html`<div class="wx-strip ${compact ? 'compact' : ''}">${w.daily.slice(0, days).map((day) => {
    const risks = d.weatherRisks.filter((r) => r.date === day.date);
    const lbl = weatherLabel(day.code);
    return html`<div class="wx-day ${risks.length ? 'risk' : ''}" data-tip="${lbl.label} · ${day.tMax}° / ${day.tMin}°\nRain ${day.rainMm} mm (${day.rainProb}%) · wind ${day.windMax} km/h, gusts ${day.gustMax}${risks.length ? `\n\nAt risk:\n${risks.map((r) => `${r.task.no} — ${r.reason}`).join('\n')}` : ''}">
      <div class="wx-name">${dayName(day.date, d.today)}</div>
      ${icon(lbl.icon, 'wx-ic')}
      <div class="wx-t"><b>${day.tMax}°</b> <span class="muted">${day.tMin}°</span></div>
      <div class="wx-rain">${icon('droplet')}${day.rainProb}%</div>
      ${risks.length ? html`<div class="wx-flag">${icon('alert')}${risks.length}</div>` : ''}
    </div>`;
  })}</div>`;
}

function render(app) {
  const { db, d } = app;
  const w = d.weather;
  const p = db.project;
  const head = html`<div class="page-head">
    <div><h1>Weather & site conditions</h1><p>Live 14-day forecast for ${p.siteLabel || 'the site'}, checked against every weather-sensitive task in the schedule.</p></div>
    <div class="page-actions">${w ? html`<span class="muted small">Updated ${timeAgo(w.fetchedAt)}</span>` : ''}<button class="btn" data-action="weather-refresh">${icon('refresh')}Refresh</button>${app.can('admin') ? html`<button class="btn" data-action="go" data-href="#/admin" data-tab="project">${icon('mapPin')}Change site location</button>` : ''}</div>
  </div>`;
  if (!w) {
    return html`${head}<div class="card">${emptyState(app.weatherLoading || !app.weather ? 'Loading the forecast…' : 'No forecast available.', d.weatherError || '')}</div>`;
  }
  const cur = w.current;
  const curLbl = weatherLabel(cur?.code);
  const byTask = new Map();
  for (const r of d.weatherRisks) {
    if (!byTask.has(r.task.id)) byTask.set(r.task.id, []);
    byTask.get(r.task.id).push(r);
  }
  const rainBars = w.daily.map((day) => ({
    label: new Date(`${day.date}T00:00:00`).getDate(),
    value: day.rainMm,
    color: day.rainMm >= 10 ? 'var(--series-2)' : 'var(--series-1)',
    tip: `${fmtDate(day.date)}: ${day.rainMm} mm, ${day.rainProb}% chance\n${day.tMax}° / ${day.tMin}°, wind ${day.windMax} km/h`,
  }));
  const recent = (db.dailyLogs || []).slice(0, 14);
  const sensitive = db.tasks.filter((t) => t.weather && t.status !== 'done');

  return html`${head}
    ${d.weatherError ? html`<div class="notice warn" style="margin-bottom:16px">${icon('alertCircle')}<div>${d.weatherError}</div></div>` : ''}
    <div class="grid side" style="margin-bottom:16px">
      <div class="card wx-now">
        <div class="wx-now-main">${icon(curLbl.icon, 'wx-big')}<div><div class="wx-now-t">${cur ? Math.round(cur.temp) : '—'}°C</div><div class="ink2">${curLbl.label} now · ${w.label || p.siteLabel}</div></div></div>
        <dl class="kv" style="grid-template-columns:110px 1fr;margin-top:12px">
          <dt>Wind</dt><dd>${cur?.wind ?? '—'} km/h</dd><dt>Humidity</dt><dd>${cur?.humidity ?? '—'}%</dd><dt>Rain now</dt><dd>${cur?.rainMm ?? 0} mm</dd>
        </dl>
      </div>
      <div class="card"><div class="card-head"><div><h2>Rain forecast — 14 days</h2><div class="sub">Heavy days (10 mm +) stop concrete and earthworks</div></div>${raw(legend([{ name: 'Rain', color: 'var(--series-1)' }, { name: 'Heavy rain', color: 'var(--series-2)' }]))}</div>
        <div class="card-body">${raw(barChart(rainBars, { height: 170, yFmt: (v) => `${Math.round(v)} mm` }))}</div></div>
    </div>
    <div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Next 14 days</h2><span class="sub">hover a day for details · flagged days threaten scheduled work</span></div><div class="card-body">${forecastStrip(app, 14)}</div></div>
    <div class="grid two">
      <div class="card flush"><div class="card-head"><div><h2>Work at risk from the weather</h2><div class="sub">Scheduled weather-sensitive tasks that fall on bad-weather days</div></div><span class="badge ${byTask.size ? 'alert' : ''}">${byTask.size}</span></div>
        ${byTask.size
          ? html`<div class="table-wrap"><table class="t"><thead><tr><th>Task</th><th>Type</th><th>Days affected</th></tr></thead><tbody>${[...byTask.values()].map((rs) => {
              const t = rs[0].task;
              return html`<tr class="click" data-action="open" data-type="task" data-id="${t.id}"><td class="title"><b>${t.no} ${t.name}</b><span class="sub">${fmtDate(d.sched.byId[t.id].start)} – ${fmtDate(d.sched.byId[t.id].finish)}</span></td><td>${pill('warning', WEATHER_TYPES[t.weather], 'weather')}</td><td>${rs.map((r) => html`<div class="small"><b>${fmtDate(r.date)}</b> — ${r.reason}</div>`)}</td></tr>`;
            })}</tbody></table></div>`
          : html`<div class="empty"><b>No conflicts</b>${plural(sensitive.length, 'weather-sensitive task')} scheduled; none falls on a bad-weather day in the next two weeks.</div>`}
      </div>
      <div class="card flush"><div class="card-head"><div><h2>Observed on site</h2><div class="sub">From the site diary</div></div><a href="#/diary" class="small">Site diary</a></div>
        <div class="table-wrap"><table class="t compact"><thead><tr><th>Date</th><th>Conditions</th><th class="num">Rain</th><th class="num">Hours lost</th></tr></thead><tbody>${recent.map((l) => html`<tr class="click" data-action="open" data-type="log" data-id="${l.id}"><td>${fmtDate(l.date)}</td><td>${icon(OBSERVED[l.weather.condition]?.icon || 'cloud')} ${OBSERVED[l.weather.condition]?.label}${l.weather.tempMax != null ? ` · ${l.weather.tempMax}°` : ''}</td><td class="num">${l.weather.rainMm || 0} mm</td><td class="num">${l.hoursLost || '—'}</td></tr>`)}</tbody></table></div>
      </div>
    </div>
    <div class="card" style="margin-top:16px"><div class="card-head"><h2>Weather rules used</h2></div><div class="card-body small ink2">
      <b>Concrete pours:</b> rain ≥ 5 mm or ≥ 70% chance, frost ≤ 2°C, heat ≥ 35°C · <b>Earthworks:</b> rain ≥ 10 mm · <b>Roofing & waterproofing:</b> any rain (≥ 1 mm or ≥ 50%), wind ≥ 40 km/h · <b>External finishes:</b> rain ≥ 2 mm or ≤ 3°C · <b>Crane lifts & steel:</b> gusts ≥ 50 km/h or wind ≥ 38 km/h. Set each task's sensitivity when editing it in Schedule & tasks.
    </div></div>`;
}

export default {
  id: 'weather',
  label: 'Weather',
  icon: 'weather',
  badge: (app) => (app.d.weatherRisks.length ? { n: new Set(app.d.weatherRisks.map((r) => r.task.id)).size, kind: 'warn', title: 'Tasks at risk from the forecast' } : null),
  render,
  mount: (app) => app.loadWeather(),
  actions: {
    'weather-refresh': async (app) => {
      await app.loadWeather(true);
      app.toast(app.d.weatherError ? app.d.weatherError : 'Forecast refreshed.', app.d.weatherError ? 'error' : 'good');
    },
  },
};

export { weatherRisk };
