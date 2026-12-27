// Progress report: a printable weekly or monthly report for the client, owner or head office —
// progress in the period against the plan, work finished and running, the look-ahead, issues,
// money, quality, drawings, site diary and photos. Built from the data already in the app and
// printed (or saved as PDF) through the browser's print window.

import { html, raw, esc, fmtDate, money, pct, plural, field, input, select, dateLabel, printDoc } from './ui.js';
import { costReport, cashForecast } from './cost.js';
import { lineChart } from './charts.js';
import { addDays, toDays, fromDays, diffDays } from './schedule.js';
import { computePace } from './pace.js';
import { progressCurves } from './progress.js';
import { lookahead, lookaheadPrint, LA_PRINT_CSS } from './lookahead.js';
import { attentionList } from './views/overview.js';
import { OBSERVED } from './weather.js';

const PERIODS = [
  { value: 'thisweek', label: 'This week (Monday to today)' },
  { value: 'lastweek', label: 'Last week (Monday to Sunday)' },
  { value: 'thismonth', label: 'This month so far' },
  { value: 'lastmonth', label: 'Last month' },
  { value: 'custom', label: 'Choose dates' },
];

/** [from, to] (ISO, inclusive) for a period preset, as of today. */
export function periodDates(kind, today) {
  const dow = (new Date(`${today}T00:00:00`).getDay() + 6) % 7; // Monday = 0
  const monday = addDays(today, -dow);
  const first = `${today.slice(0, 8)}01`;
  switch (kind) {
    case 'lastweek':
      return [addDays(monday, -7), addDays(monday, -1)];
    case 'thismonth':
      return [first, today];
    case 'lastmonth': {
      const end = addDays(first, -1);
      return [`${end.slice(0, 8)}01`, end];
    }
    default:
      return [monday, today];
  }
}

const canSeeMoney = (app) => app.can('manage') || app.can('admin') || app.canView('purchasing');

/** Ask for the period and what to include, then print. */
export function openProgressReport(app) {
  const today = app.d.today;
  const [from, to] = periodDates('thisweek', today);
  const money_ = canSeeMoney(app);
  const box = (name, label, on = true) => html`<label class="checkbox"><input type="checkbox" name="${name}" value="1" ${raw(on ? 'checked' : '')}>${label}</label>`;
  app.modal({
    title: 'Progress report',
    body: String(html`<p class="small muted" style="margin:0 0 12px">A printable report of progress against the plan for the client, owner or head office. It opens your browser’s print window — choose “Save as PDF” to email or WhatsApp it.</p>
      <div class="form">
        ${field('Period', select('period', PERIODS, 'thisweek'), { full: true })}
        ${field('From', input('from', from, { type: 'date', required: true, max: today }))}
        ${field('To', input('to', to, { type: 'date', required: true, max: today }))}
        <div class="field full"><label>Include</label><div class="report-opts">
          ${box('lookahead', 'Look-ahead for the next 3 weeks')}
          ${money_ ? box('money', 'Money (cost, orders, deliveries, bills)') : ''}
          ${box('diary', 'Day-by-day site diary')}
          ${box('photos', 'Photos taken in the period (up to 9)')}
        </div></div>
      </div>`),
    submitLabel: 'Print / save PDF',
    onMount(form) {
      const sel = form.querySelector('[name="period"]');
      const f = form.querySelector('[name="from"]');
      const t = form.querySelector('[name="to"]');
      sel.addEventListener('change', () => {
        if (sel.value === 'custom') return f.focus();
        [f.value, t.value] = periodDates(sel.value, today);
      });
      const custom = () => (sel.value = 'custom');
      f.addEventListener('input', custom);
      t.addEventListener('input', custom);
    },
    onSubmit(form, data) {
      const a = data.from;
      const b = data.to > today ? today : data.to;
      if (!/^\d{4}-\d\d-\d\d$/.test(a || '') || !/^\d{4}-\d\d-\d\d$/.test(b || '')) throw new Error('Choose the dates for the report.');
      if (a > b) throw new Error('“From” has to be on or before “To”.');
      printProgressReport(app, { from: a, to: b, lookahead: !!data.lookahead, money: money_ && !!data.money, diary: !!data.diary, photos: !!data.photos });
    },
  });
}

/** Everything the report shows, worked out from the data (no HTML). Exported for tests. */
export function reportData(app, { from, to }) {
  const { db, d } = app;
  const s = d.sched;
  const tasks = d.taskList;
  const off = (iso) => toDays(iso) - s.startDay;
  const inP = (iso) => !!iso && iso >= from && iso <= to;
  // Progress at the start of the first day, and at the end of the last day (today: as it stands now).
  const xA = Math.min(s.nowOffset, Math.max(0, off(from)));
  const xB = Math.min(s.nowOffset, off(to) + 1);
  const curves = progressCurves(tasks, s);
  const progress = { start: curves.actual(xA), end: curves.actual(xB), plannedStart: curves.planned(xA), plannedEnd: curves.planned(xB) };
  const phases = d.byPhase
    .filter((x) => x.tasks.length)
    .map(({ phase, tasks: list }) => {
      const c = progressCurves(list, s);
      return { phase, count: list.length, done: list.filter((t) => t.status === 'done').length, start: c.actual(xA), end: c.actual(xB), planned: c.planned(xB) };
    });
  const node = (t) => s.byId[t.id];
  const finished = tasks.filter((t) => t.status === 'done' && inP(t.actualEnd)).sort((x, y) => x.actualEnd.localeCompare(y.actualEnd));
  const started = tasks.filter((t) => inP(t.actualStart)).sort((x, y) => x.actualStart.localeCompare(y.actualStart));
  const running = tasks.filter((t) => t.status === 'in_progress' || t.status === 'on_hold').sort((x, y) => node(x).fES - node(y).fES);
  const overdue = tasks.filter((t) => node(t).overdue);
  const P = tasks.length && !app.scoped ? computePace(db.project, tasks, s) : null;

  // Site diary in the period (up to today).
  const logs = (db.dailyLogs || []).filter((l) => inP(l.date)).sort((x, y) => x.date.localeCompare(y.date));
  let workingDays = 0;
  for (let o = off(from); o <= Math.min(off(to), s.nowOffset); o++) if (s.calendar.isWorking(o)) workingDays += 1;
  const site = {
    logs,
    workingDays,
    diaryDays: logs.length,
    peopleDays: logs.reduce((a, l) => a + d.logPeople(l), 0),
    hours: logs.reduce((a, l) => a + d.logHours(l), 0),
    labourCost: logs.reduce((a, l) => a + d.logCost(l), 0),
    hoursLost: logs.reduce((a, l) => a + (Number(l.hoursLost) || 0), 0),
    rainDays: logs.filter((l) => ['rain', 'heavy_rain'].includes(l.weather?.condition)).length,
  };
  site.avgPeople = logs.length ? site.peopleDays / logs.length : 0;

  // Money: orders placed with vendors, deliveries received (GRNs) and bills certified in the period.
  const placed = db.purchaseOrders.filter((p) => inP(p.orderDate) && !['draft', 'pending_approval', 'approved', 'cancelled'].includes(p.status));
  const grns = [];
  for (const p of db.purchaseOrders) {
    const rs = (p.receipts || []).filter((r) => inP(r.date));
    if (!rs.length) continue;
    const got = {};
    for (const r of rs) for (const l of r.lines || []) got[l.itemId] = (got[l.itemId] || 0) + (Number(l.qty) || 0);
    // Value at the order's prices and tax, for just what arrived in the period.
    const value = d.poTax({ ...p, lines: p.lines.map((l) => ({ ...l, inPeriod: Math.min(l.qty, got[l.itemId] || 0) })) }, 'inPeriod').total;
    grns.push({ po: p, receipts: rs, value });
  }
  const bills = (db.raBills || []).filter((b) => inP(b.date) && ['certified', 'paid'].includes(b.status));
  // Where the money stands today (the same figures as the Cost & budget page) and the next three months' needs.
  const C = costReport(db, d);
  const F = cashForecast(db, d, C);
  const moneyData = {
    C,
    next: F.months.slice(0, 3),
    placed,
    placedValue: placed.reduce((a, p) => a + d.poTotal(p), 0),
    grns,
    grnValue: grns.reduce((a, g) => a + g.value, 0),
    bills,
    billsGross: bills.reduce((a, b) => a + (b.gross || 0), 0),
    billsNet: bills.reduce((a, b) => a + (b.net || 0), 0),
  };

  // Quality and drawings.
  const insp = (db.inspections || []).filter((q) => inP(q.date));
  const checks = insp.filter((q) => q.kind === 'inspection' || q.kind === 'recheck');
  const quality = {
    passed: checks.filter((q) => q.result === 'pass').length,
    failed: checks.filter((q) => q.result === 'fail').length,
    repairs: insp.filter((q) => q.kind === 'repair').length,
    failures: checks.filter((q) => q.result === 'fail'),
    openRepairs: tasks.filter((t) => d.qc.get(t.id)?.next?.kind === 'repair').length,
  };
  const revs = [];
  for (const dw of db.drawings) for (const r of dw.revisions || []) revs.push({ dw, r });
  const drawings = {
    uploaded: revs.filter((x) => inP(x.r.uploadedAt?.slice(0, 10))),
    approved: revs.filter((x) => x.r.status === 'approved' && inP(x.r.reviewedAt?.slice(0, 10))),
    forReview: db.drawings.filter((dw) => d.drawingStatus(dw) === 'for_review').length,
    changes: db.drawings.filter((dw) => d.drawingStatus(dw) === 'changes_requested').length,
    openComments: db.drawingComments.filter((c) => c.status === 'open').length,
  };

  const photos = (db.photos || [])
    .filter((p) => inP((p.takenAt || p.at || '').slice(0, 10)))
    .sort((x, y) => (y.takenAt || y.at).localeCompare(x.takenAt || x.at));

  const issues = attentionList(app).filter((a) => a.kind === 'critical' || a.kind === 'serious');
  return { from, to, xA, xB, curves, progress, phases, finished, started, running, overdue, P, site, money: moneyData, quality, drawings, photos, issues };
}

const CSS = `@page{size:A4;margin:14mm 12mm}
body{margin:0;font-size:11px;line-height:1.4;color:#1a1d23;--series-1:#2a78d6;--series-2:#eb6834;--series-neutral:#8a8892;--grid:#e4e7ec;--muted:#6b7280;--critical:#d03b3b;--critical-ink:#b42318}
h1{font-size:19px;margin:0}h2{font-size:13px;margin:18px 0 4px;padding-bottom:3px;border-bottom:2px solid #1a1d23;break-after:avoid}
.head{display:flex;justify-content:space-between;gap:16px;align-items:flex-end;border-bottom:3px solid #2a78d6;padding-bottom:8px}
.head .r{text-align:right;color:#444}.sub{color:#555}.muted{color:#6b7280}
table{margin-top:6px;font-size:10.5px}th{background:#f0f2f5;font-weight:650}td,th{border-color:#c9ced6;padding:3px 6px}
tr{break-inside:avoid}.n{text-align:right;white-space:nowrap}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:10px}
.kpi{border:1px solid #c9ced6;border-radius:6px;padding:6px 8px;break-inside:avoid}.kpi span{display:block;color:#555;font-size:9.5px;text-transform:uppercase;letter-spacing:.03em}.kpi b{display:block;font-size:16px;margin:1px 0}.kpi small{color:#555}
.up{color:#137a4c}.down{color:#b42318}
.bar{height:7px;background:#e8ebf0;border-radius:4px;overflow:hidden;min-width:60px}.bar i{display:block;height:100%;background:#2a78d6}
.chart{width:100%;height:auto;margin-top:4px}.c-grid{stroke:var(--grid);stroke-width:1}.c-axis{fill:var(--muted);font-size:10px;font-family:system-ui,sans-serif}.c-marker{stroke:var(--critical);stroke-width:1.2;stroke-dasharray:3 3}.c-marker-label{fill:var(--critical-ink);font-size:10px;font-weight:650;font-family:system-ui,sans-serif}.c-band{fill:#2a78d6;opacity:.09}.c-band-label{fill:#2a78d6;font-size:10px;font-weight:650;font-family:system-ui,sans-serif}
.legend{display:flex;gap:14px;color:#444;font-size:10px;margin-top:2px}.legend i{display:inline-block;width:16px;height:0;border-top:2px solid;vertical-align:middle;margin-right:4px}
.photos{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:8px}.photos figure{margin:0;break-inside:avoid}.photos img{width:100%;height:150px;object-fit:cover;border-radius:4px;border:1px solid #c9ced6}.photos figcaption{font-size:9.5px;color:#444;margin-top:2px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.note{color:#555;font-size:10px;margin-top:4px}.bad{color:#b42318}
.sig{display:flex;justify-content:space-between;margin-top:42px;break-inside:avoid}.sig div{border-top:1px solid #555;width:28%;padding-top:4px}`;

const signed = (n, unit = '') => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(Math.round(n))}${unit}`;

function printProgressReport(app, opts) {
  const { db, d } = app;
  const s = d.sched;
  const p = db.project;
  const R = reportData(app, opts);
  const node = (t) => s.byId[t.id];
  const phaseName = (t) => d.phases.get(t.phaseId)?.name || '';
  const period = `${fmtDate(R.from, { year: true })} – ${fmtDate(R.to, { year: true })}`;
  const days = diffDays(R.to, R.from) + 1;
  const pr = R.progress;
  const gained = pr.end - pr.start;
  const plannedGain = pr.plannedEnd - pr.plannedStart;
  const variance = pr.end - pr.plannedEnd;
  const bar = (v) => raw(`<div class="bar"><i style="width:${Math.max(0, Math.min(100, v)).toFixed(1)}%"></i></div>`);
  const pillH = (kind, label) => raw(`<span class="pill ${kind}">${esc(label)}</span>`);

  // S-curve for the whole project with the period shaded.
  const endX = Math.max(s.baselineEnd, s.forecastEnd);
  const xs = [];
  for (let x = 0; x <= endX; x += 7) xs.push(x);
  if (xs.at(-1) !== endX) xs.push(endX);
  const now = s.nowOffset;
  const dayIso = (x) => fromDays(s.startDay + x);
  const ticks = [];
  for (let x = 0; x <= endX; x++) if (dayIso(x).endsWith('-01')) ticks.push({ x, label: dateLabel(new Date(`${dayIso(x)}T00:00:00`), { month: 'short' }) });
  const step = Math.ceil(ticks.length / 14);
  const chart = lineChart(
    [
      { name: 'Planned', color: 'var(--series-neutral)', dash: true, points: xs.map((x) => ({ x, y: R.curves.planned(x) })) },
      { name: 'Actual', color: 'var(--series-1)', area: true, points: xs.filter((x) => x <= now).concat(now).map((x) => ({ x, y: R.curves.actual(x) })) },
      { name: 'Forecast', color: 'var(--series-1)', dash: true, points: [now, ...xs.filter((x) => x > now)].map((x) => ({ x, y: R.curves.actual(x) })) },
    ],
    { height: 190, yMax: 100, yFmt: (v) => `${Math.round(v)}%`, xTicks: ticks.filter((_, i) => i % step === 0), marker: { x: now, label: 'Today' }, area: true, band: { from: R.xA, to: Math.max(R.xA + 1, R.xB), label: days > 10 ? 'This report' : '' } },
  );

  const P = R.P;
  const vsTarget = P ? diffDays(P.finish.expected, P.finish.target) : null;
  const S = R.site;
  const M = R.money;
  const Q = R.quality;
  const DW = R.drawings;

  const kpis = html`<div class="kpis">
    <div class="kpi"><span>Overall progress</span><b>${pct(pr.end)}</b><small>${signed(gained, ' pts')} in the period (plan ${signed(plannedGain, ' pts')})</small></div>
    <div class="kpi"><span>Against the plan</span><b class="${variance < -0.5 ? 'down' : 'up'}">${signed(variance, ' pts')}</b><small>planned ${pct(pr.plannedEnd)} by ${fmtDate(R.to)}</small></div>
    <div class="kpi"><span>Expected handover</span><b>${fmtDate(P ? P.finish.expected : s.forecastFinish, { year: true })}</b><small>${P ? (vsTarget > 0 ? `${vsTarget} days after target (${fmtDate(P.finish.target, { year: true })})` : `${-vsTarget} days before target`) : `plan ${fmtDate(s.baselineFinish, { year: true })}`}</small></div>
    <div class="kpi"><span>Tasks</span><b>${R.finished.length} finished</b><small>${R.started.length} started · ${R.running.length} running · ${R.overdue.length} overdue</small></div>
    <div class="kpi"><span>On site</span><b>${S.diaryDays ? `${Math.round(S.avgPeople)} a day` : '—'}</b><small>${S.diaryDays ? `${plural(S.diaryDays, 'diary day')} of ${S.workingDays} working · ${Math.round(S.peopleDays)} person-days` : 'no site diary in the period'}</small></div>
    <div class="kpi"><span>Weather</span><b>${S.rainDays ? plural(S.rainDays, 'rain day') : 'No rain'}</b><small>${S.hoursLost ? `${Math.round(S.hoursLost)} h lost on site` : 'no hours lost'}</small></div>
    <div class="kpi"><span>Quality checks</span><b>${Q.passed + Q.failed ? `${Q.passed} passed` : '—'}</b><small>${Q.failed} failed · ${Q.openRepairs} repair${Q.openRepairs === 1 ? '' : 's'} open now</small></div>
    <div class="kpi"><span>Drawings</span><b>${DW.approved.length} approved</b><small>${DW.uploaded.length} revision${DW.uploaded.length === 1 ? '' : 's'} issued · ${DW.forReview} awaiting review</small></div>
  </div>`;

  const phaseTable = html`<table><thead><tr><th>Phase</th><th class="n">Tasks</th><th class="n">Start of period</th><th class="n">End of period</th><th class="n">Change</th><th class="n">Planned</th><th class="n">vs plan</th><th style="width:22%"></th></tr></thead><tbody>${R.phases.map(
    (x) => html`<tr><td>${x.phase.name}</td><td class="n">${x.done}/${x.count}</td><td class="n">${pct(x.start)}</td><td class="n"><b>${pct(x.end)}</b></td><td class="n">${x.end - x.start >= 0.5 ? signed(x.end - x.start, ' pts') : '—'}</td><td class="n">${pct(x.planned)}</td><td class="n ${x.end - x.planned < -0.5 ? 'down' : ''}">${Math.abs(x.end - x.planned) >= 0.5 ? signed(x.end - x.planned, ' pts') : 'on plan'}</td><td>${bar(x.end)}</td></tr>`,
  )}</tbody></table>`;

  const vsPlanTxt = (t) => {
    const late = diffDays(t.actualEnd, node(t).baselineFinish);
    return late > 0 ? html`<span class="down">${plural(late, 'day')} late</span>` : late < 0 ? html`<span class="up">${plural(-late, 'day')} early</span>` : 'on time';
  };
  const finishedTable = R.finished.length
    ? html`<table><thead><tr><th>No.</th><th>Task</th><th>Phase</th><th>Started</th><th>Finished</th><th>vs plan</th></tr></thead><tbody>${R.finished.map((t) => html`<tr><td>${t.no}</td><td>${t.name}</td><td>${phaseName(t)}</td><td>${fmtDate(t.actualStart)}</td><td>${fmtDate(t.actualEnd)}</td><td>${vsPlanTxt(t)}</td></tr>`)}</tbody></table>`
    : html`<p class="muted">No tasks finished in this period.</p>`;
  const runningTable = R.running.length
    ? html`<table><thead><tr><th>No.</th><th>Task</th><th>Owner</th><th>Started</th><th class="n">Done</th><th>Forecast finish</th><th>Plan</th><th></th></tr></thead><tbody>${R.running.map((t) => {
        const n = node(t);
        return html`<tr><td>${t.no}</td><td>${t.name}${t.status === 'on_hold' ? ' (on hold)' : ''}</td><td>${t.ownerId ? app.userName(t.ownerId) : '—'}</td><td>${fmtDate(t.actualStart || n.start)}</td><td class="n">${pct(n.progress)}</td><td>${fmtDate(n.finish)}</td><td>${fmtDate(n.baselineFinish)}</td><td>${n.critical ? pillH('serious', 'Critical') : ''}${n.overdue ? pillH('serious', 'Overdue') : ''}</td></tr>`;
      })}</tbody></table>`
    : html`<p class="muted">Nothing is running right now.</p>`;

  // Look-ahead from today, with a day grid.
  let laHtml = '';
  if (opts.lookahead) {
    const L = lookahead(db, d, { days: 21 });
    laHtml = `${String(html`<h2>Look-ahead — next 3 weeks (${fmtDate(L.from)} – ${fmtDate(L.to, { year: true })})</h2>`)}${lookaheadPrint(app, d, L)}`;
  }

  // Who is handling each issue: only managers see everyone's action items, so only their report says.
  const whoCol = app.can('manage');
  const issuesHtml = R.issues.length
    ? html`<table><thead><tr><th style="width:15%"></th><th>Issue</th><th>Detail</th>${whoCol ? html`<th style="width:18%">Who’s on it</th>` : ''}</tr></thead><tbody>${R.issues.slice(0, 15).map((a) => html`<tr><td>${pillH(a.kind, a.label)}</td><td>${a.text}</td><td>${a.meta}</td>${whoCol ? html`<td>${a.handlers?.length ? `${app.userName(a.handlers[0].assigneeId)}, by ${fmtDate(a.handlers[0].dueDate)}${d.actionOverdue(a.handlers[0]) ? ' (overdue)' : ''}` : a.isAction ? '' : html`<span class="muted">nobody yet</span>`}</td>` : ''}</tr>`)}</tbody></table>${R.issues.length > 15 ? html`<div class="note">+ ${R.issues.length - 15} more in the app.</div>` : ''}`
    : html`<p class="muted">No serious issues open.</p>`;

  const moneyHtml = opts.money
    ? html`<h2>Money</h2>
      <table><tbody>
        <tr><td>Budget</td><td class="n">${money(M.C.target)}</td><td>Spent so far (labour, deliveries, RA bills)</td><td class="n"><b>${money(M.C.spent.total)}</b> (${pct(M.C.target ? (M.C.spent.total / M.C.target) * 100 : 0)})</td></tr>
        <tr><td>Still on order (orders, subcontract balances)</td><td class="n">${money(M.C.committed.total)}</td><td>Value of work done / its cost</td><td class="n">${money(M.C.ev)} / ${money(M.C.used.total)}</td></tr>
        <tr><td>Forecast final cost</td><td class="n"><b>${money(M.C.eac)}</b></td><td>Against the budget</td><td class="n">${!M.C.target ? 'no budget set' : M.C.vac >= 0 ? `${money(M.C.vac)} under` : html`<b class="bad">${money(-M.C.vac)} over</b>`}</td></tr>
        <tr><td>Orders placed in the period</td><td class="n">${M.placed.length ? `${plural(M.placed.length, 'order')} · ${money(M.placedValue)}` : 'none'}</td><td>Deliveries received in the period</td><td class="n">${M.grns.length ? `${plural(M.grns.reduce((a, g) => a + g.receipts.length, 0), 'GRN')} · ${money(M.grnValue)}` : 'none'}</td></tr>
        <tr><td>Labour in the period (site diary)</td><td class="n">${S.labourCost ? money(S.labourCost) : 'none recorded'}</td><td>RA bills certified in the period</td><td class="n">${M.bills.length ? `${plural(M.bills.length, 'bill')} · ${money(M.billsGross)} gross / ${money(M.billsNet)} net` : 'none'}</td></tr>
        ${M.next.length ? html`<tr><td>Money needed — next 3 months</td><td class="n" colspan="3">${raw(M.next.map((r) => `${esc(r.key === d.today.slice(0, 7) ? `rest of ${dateLabel(new Date(`${r.key}-01T00:00:00`), { month: 'short' })}` : dateLabel(new Date(`${r.key}-01T00:00:00`), { month: 'short', year: 'numeric' }))} <b>${esc(money(r.total))}</b>`).join(' · '))}</td></tr>` : ''}
      </tbody></table>
      ${M.C.missing.length ? html`<div class="note">${plural(M.C.missing.length, 'task')} done or under way ${M.C.missing.length === 1 ? 'has' : 'have'} little or no cost recorded; the forecast counts ${M.C.missing.length === 1 ? 'it' : 'them'} at full budget.</div>` : ''}
      ${M.placed.length ? html`<table><thead><tr><th>Order</th><th>Vendor</th><th>Placed</th><th>Expected</th><th class="n">Value</th></tr></thead><tbody>${M.placed.map((po) => html`<tr><td>${po.no}</td><td>${d.vendors.get(po.vendorId)?.name || ''}</td><td>${fmtDate(po.orderDate)}</td><td>${fmtDate(po.expectedDate)}</td><td class="n">${money(d.poTotal(po))}</td></tr>`)}</tbody></table>` : ''}`
    : '';

  const qualityHtml = Q.failures.length || DW.uploaded.length
    ? html`<div class="two">
        <div><h2>Quality</h2>${Q.failures.length ? html`<table><thead><tr><th>Check</th><th>Task</th><th>Date</th><th>Note</th></tr></thead><tbody>${Q.failures.map((q) => html`<tr><td>${q.no}</td><td>${d.tasks.get(q.taskId)?.no || ''}</td><td>${fmtDate(q.date)}</td><td>${q.notes || ''}</td></tr>`)}</tbody></table>` : html`<p class="muted">${Q.passed ? `All ${plural(Q.passed, 'check')} in the period passed.` : 'No QC checks in the period.'}</p>`}</div>
        <div><h2>Drawings issued</h2>${DW.uploaded.length ? html`<table><thead><tr><th>Drawing</th><th>Rev</th><th>Issued</th><th>Status</th></tr></thead><tbody>${DW.uploaded.map((x) => html`<tr><td>${x.dw.no} ${x.dw.title}</td><td>${x.r.rev}</td><td>${fmtDate(x.r.uploadedAt.slice(0, 10))}</td><td>${{ approved: 'Approved', for_review: 'For review', changes_requested: 'Changes requested', superseded: 'Superseded' }[x.r.status] || x.r.status}</td></tr>`)}</tbody></table>` : html`<p class="muted">No new revisions in the period.</p>`}</div>
      </div>`
    : '';

  const diaryHtml = opts.diary
    ? html`<h2>Site diary</h2>${S.logs.length
        ? html`<table><thead><tr><th>Date</th><th class="n">People</th><th class="n">Hours</th><th>Weather</th><th>Notes</th></tr></thead><tbody>${S.logs.map((l) => html`<tr><td class="n" style="text-align:left">${dateLabel(new Date(`${l.date}T00:00:00`), { weekday: 'short', day: 'numeric', month: 'short' })}</td><td class="n">${d.logPeople(l)}</td><td class="n">${Math.round(d.logHours(l))}${l.hoursLost ? ` (−${l.hoursLost})` : ''}</td><td>${weatherText(l.weather)}</td><td>${(l.notes || '').length > 180 ? `${l.notes.slice(0, 180)}…` : l.notes || ''}</td></tr>`)}</tbody></table>`
        : html`<p class="muted">No site diary entries in the period.</p>`}`
    : '';

  const photos = opts.photos ? R.photos.slice(0, 9) : [];
  const photoHtml = opts.photos
    ? html`<h2>Photos</h2>${photos.length
        ? html`<div class="photos">${photos.map((ph) => html`<figure><img src="/files/${ph.file}" alt=""><figcaption>${fmtDate((ph.takenAt || ph.at).slice(0, 10))}${ph.caption ? ` · ${ph.caption}` : ''}${photoWhere(app, ph) ? ` · ${photoWhere(app, ph)}` : ''}</figcaption></figure>`)}</div>${R.photos.length > photos.length ? html`<div class="note">${R.photos.length - photos.length} more photos from the period are in the app.</div>` : ''}`
        : html`<p class="muted">No photos were taken in this period.</p>`}`
    : '';

  const body = html`<style>${raw(CSS)}${raw(LA_PRINT_CSS)}</style>
    <div class="head">
      <div><div class="sub">Progress report</div><h1>${p.name}</h1><div class="sub">${[p.location, p.client].filter(Boolean).join(' · ')}</div></div>
      <div class="r"><b>${period}</b><br>${plural(days, 'day')} · prepared by ${app.user?.name || ''}<br>printed ${fmtDate(d.today, { year: true })}</div>
    </div>
    ${kpis}
    <h2>Progress — planned vs actual</h2>
    ${raw(chart)}
    <div class="legend"><span><i style="border-color:#8a8892;border-top-style:dashed"></i>Planned</span><span><i style="border-color:#2a78d6"></i>Actual</span><span><i style="border-color:#2a78d6;border-top-style:dashed"></i>Forecast</span><span>Shaded: this report’s period. % of all work, weighted by task duration.</span></div>
    <h2>Progress by phase</h2>
    ${phaseTable}
    <h2>Work finished in the period</h2>
    ${finishedTable}
    <h2>Work in progress (today)</h2>
    ${runningTable}
    ${raw(laHtml)}
    <h2>Issues needing attention (today)</h2>
    ${issuesHtml}
    ${moneyHtml}
    ${qualityHtml}
    ${diaryHtml}
    ${photoHtml}
    <div class="sig"><div>Prepared by<br><b>${app.user?.name || ''}</b></div><div>Checked by (project manager)</div><div>Client representative</div></div>`;
  printDoc(`Progress report ${R.from} to ${R.to} — ${p.name}`, String(body));
  app.toast('Report ready — use the print window to print it or save it as a PDF.');
}

function weatherText(w) {
  if (!w) return '';
  return `${OBSERVED[w.condition]?.label || w.condition || ''}${w.rainMm ? ` ${w.rainMm} mm` : ''}${w.tempMax != null ? ` · ${w.tempMax}°` : ''}`;
}

function photoWhere(app, ph) {
  const d = app.d;
  if (ph.refType === 'tasks') return d.tasks.get(ph.refId)?.no || '';
  if (ph.refType === 'purchaseOrders') return d.pos.get(ph.refId)?.no || '';
  if (ph.refType === 'dailyLogs') return 'site diary';
  if (ph.refType === 'inspections') return 'QC';
  return '';
}

