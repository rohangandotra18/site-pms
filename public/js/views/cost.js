// Cost & budget: the budget, what has been spent and is still on order, what the work done so far is worth
// against what it cost, where the final cost is heading, and the payments coming up. Figures from cost.js.
import { html, raw, icon, pill, money, pct, fmtDate, relDay, plural, progressCell, emptyState, meter, dateLabel } from '../ui.js';
import { lineChart, barChart, legend } from '../charts.js';
import { fromDays } from '../schedule.js';
import { costReport, paymentsDue, cashForecast } from '../cost.js';

const m = (n) => money(n, { compact: true });
const signed = (n) => `${n >= 0 ? '+' : '−'}${m(Math.abs(n))}`;
const overBy = (x) => x.used - x.ev;
/** Value of work done − its cost: green ahead, red over, "on budget" when it's within ₹500. */
const varCell = (v, partial = false) =>
  Math.abs(v) < 500
    ? html`<span class="muted">on budget</span>`
    : html`<span class="${v < 0 ? 'late-txt' : 'early-txt'}" ${raw(partial ? 'data-tip="Leaves out tasks with no cost recorded"' : '')}>${signed(v)}</span>`;
/** Forecast against budget: "+₹2.1L" in red, "−₹1.3L" in green, or "on budget" within half a percent. */
const vsBudget = (forecast, budget) => {
  const diff = forecast - budget;
  if (Math.abs(diff) <= Math.max(500, Math.abs(budget) * 0.005)) return html`<span class="muted">on budget</span>`;
  return html`<span class="${diff > 0 ? 'late-txt' : 'early-txt'}">${signed(diff)}</span>`;
};
const isOver = (x) => x.ev > 0 && overBy(x) > Math.max(1000, x.bac * 0.05);
// Parts of the money needed each month, bottom of the bar first.
const CASH = [
  ['labour', 'Labour & subcontract', 'var(--series-1)'],
  ['materials', 'Materials to buy', 'var(--series-3)'],
  ['orders', 'Placed orders', 'var(--series-2)'],
  ['due', 'Bills & balances due', 'var(--series-neutral)'],
];
/** "Nov 2026", or "Rest of Nov" for the month we're in. */
const cashMonth = (r, today, opts) => (r.key === today.slice(0, 7) ? `Rest of ${monthName(r.key, { month: 'short' })}` : monthName(r.key, opts));
/** Save CSV lines (with a BOM so Excel reads ₹ and accents). */
function download(name, lines) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}
const STATUS_WORD = { not_started: 'Not started', in_progress: 'In progress', on_hold: 'On hold', done: 'Done' };
const REF_TYPE = { purchaseOrders: 'po', subcontracts: 'subcontract', labourContractors: 'contractor', tasks: 'task' };
const monthName = (key, opts = { month: 'short', year: 'numeric' }) => dateLabel(new Date(`${key}-01T00:00:00`), opts);

const TABS = [
  ['all', 'All', (x) => x.bac > 0 || x.used > 0],
  ['over', 'Over cost', (x, C) => isOver(x)],
  ['missing', 'No cost recorded', (x, C) => C.missing.includes(x)],
  ['running', 'Under way', (x) => x.t.status === 'in_progress'],
];

/** Task rows as currently filtered and sorted. */
function taskRows(app, C) {
  const u = app.ui.cost;
  const tab = TABS.find(([k]) => k === u.tab) || TABS[0];
  const q = (u.q || '').trim().toLowerCase();
  const order = new Map(app.d.taskList.map((t, i) => [t.id, i]));
  return [...C.tasks.values()]
    .filter((x) => tab[2](x, C))
    .filter((x) => !q || `${x.t.no} ${x.t.name} ${app.d.phases.get(x.t.phaseId)?.name || ''}`.toLowerCase().includes(q))
    .sort((a, b) => (u.sort === 'over' ? overBy(b) - overBy(a) : u.sort === 'forecast' ? b.forecast - b.bac - (a.forecast - a.bac) : 0) || order.get(a.t.id) - order.get(b.t.id));
}

function render(app) {
  const { db, d } = app;
  const u = app.ui.cost;
  const head = (sub) => html`<div class="page-head"><div><h1>Cost & budget</h1><p>${sub}</p></div>
    <div class="page-actions">${app.can('admin') ? html`<button class="btn" data-action="go" data-href="#/admin" data-tab="project">${icon('settings')}Budget settings</button>` : ''}</div></div>`;
  if (!d.taskList.length) return html`${head('Add tasks with budgets to see the cost picture.')}${emptyState('No tasks yet.', 'Add tasks under Schedule & tasks.', 'coins')}`;

  const C = costReport(db, d, { partial: app.scoped });
  const P = paymentsDue(db, d);
  const s = d.sched;
  const target = C.target;
  const behind = C.pv - C.ev;

  // Chart: cumulative planned value, value of work done and cost of work, at each month end.
  const past = C.months.filter((x) => x.past);
  const lastOff = C.months.at(-1)?.off ?? s.nowOffset;
  const xTicks = C.months.map((x) => ({ x: x.off - Number(x.end.slice(8)) + 1, label: monthName(x.key, { month: 'short' }) }));
  const pts = (rows, k, offK = 'off') => [{ x: 0, y: 0 }, ...rows.filter((x) => x[offK] > 0).map((x) => ({ x: Math.min(x[offK], lastOff), y: x[k] }))];
  const monthAt = (x) => {
    const iso = fromDays(s.startDay + Math.round(x));
    return C.months.find((mm) => mm.key === iso.slice(0, 7)) || C.months.at(-1);
  };
  const chart = C.months.length
    ? lineChart(
        [
          { name: 'Planned value', color: 'var(--series-neutral)', dash: true, points: pts(C.months, 'pv') },
          { name: 'Value of work done', color: 'var(--series-1)', area: true, points: pts(past, 'ev', 'atOff') },
          { name: 'Cost of the work', color: 'var(--series-2)', points: pts(past, 'used', 'atOff') },
        ],
        {
          height: 240,
          area: true,
          yFmt: (v) => m(v),
          xTicks,
          marker: { x: s.nowOffset, label: 'Today' },
          hitStep: 10,
          tip: (x) => {
            const mm = monthAt(x);
            if (!mm) return '';
            const lines = [`${monthName(mm.key)}${mm.past && mm.end > d.today ? ' (to today)' : ''}`, `Planned value ${m(mm.pv)}`];
            if (mm.past) lines.push(`Value of work done ${m(mm.ev)}`, `Cost of the work ${m(mm.used)}`, `Spent in the month ${m(mm.month.total)}`);
            return lines.join('\n');
          },
        },
      )
    : '';

  const spendBars = past
    .filter((x, i) => x.month.total > 0 || past.slice(0, i).some((y) => y.month.total > 0))
    .map((x) => ({
      label: monthName(x.key, { month: 'short' }),
      value: x.month.total,
      tip: `${monthName(x.key)}\nLabour ${m(x.month.labour)}\nDeliveries received ${m(x.month.materials)}\nRA bills ${m(x.month.bills)}\nTotal ${m(x.month.total)}`,
    }));

  const F = cashForecast(db, d, C);
  const cashBars = F.months.map((r) => ({
    label: monthName(r.key, { month: 'short' }),
    value: r.total,
    segments: CASH.map(([k, , color]) => ({ value: r[k], color })),
    tip: [cashMonth(r, d.today), ...CASH.filter(([k]) => r[k] > 0.5).map(([k, l]) => `${l} ${m(r[k])}`), `Total ${m(r.total)}`].join('\n'),
  }));

  const tab = TABS.find(([k]) => k === u.tab) || TABS[0];
  const rows = taskRows(app, C);
  const all = [...C.tasks.values()];
  const overruns = C.overruns.slice(0, 6);
  const missingNos = C.missing.map((x) => x.t.no);

  return html`
    ${head('What the building was budgeted at, what has been spent and is on order, what the work done so far is worth against what it cost, and where the final cost is heading.')}
    ${app.scoped ? html`<div class="notice warn" style="margin-bottom:16px">${icon('eye')}<div>You see only your own part of the project, so these figures cover <b>your tasks only</b> and are compared with their budgets, not the whole building's.</div></div>` : ''}
    ${C.budget || app.scoped ? '' : html`<div class="notice info" style="margin-bottom:16px">${icon('info')}<div>No total budget is set for the project, so figures are compared with the task budgets (${m(C.bac)}).${app.can('admin') ? ' Set the total under Admin → Project settings.' : ''}</div></div>`}
    ${C.bac <= 0 ? html`<div class="notice warn" style="margin-bottom:16px">${icon('alertCircle')}<div>No task has a budget yet. Give tasks a labour / subcontract budget and their materials (Schedule & tasks → Edit) to measure the value of the work done.</div></div>` : ''}
    ${C.missing.length ? html`<div class="notice warn" style="margin-bottom:16px">${icon('alertCircle')}<div><b>${plural(C.missing.length, 'task')} done or under way ${C.missing.length === 1 ? 'has' : 'have'} little or no cost recorded</b> (${missingNos.slice(0, 6).join(', ')}${missingNos.length > 6 ? ` and ${missingNos.length - 6} more` : ''}; ${m(C.missingBudget)} of budget). The forecast counts ${C.missing.length === 1 ? 'it' : 'them'} at full budget. Their cost comes from the site diary (hours and materials against the task), deliveries on orders for the task, and RA bills; fees paid outside the app stay at budget.
      <div style="margin-top:6px"><button class="btn sm" data-action="ui-set" data-key="cost.tab" data-value="missing">Show them</button></div></div></div>` : ''}

    <div class="tiles">
      <div class="tile"><div class="label">${icon('coins')}Budget</div><div class="value">${m(target)}</div>
        <div class="foot">${C.budget
          ? C.unallocated >= 0
            ? html`<span>Tasks ${m(C.bac)} (labour ${m(C.labourBudget)}, materials ${m(C.materialBudget)}) · ${m(C.unallocated)} not given to tasks</span>`
            : html`${pill('serious', `Tasks add up to ${m(-C.unallocated)} more`, 'alertCircle')}<span>Task budgets ${m(C.bac)}</span>`
          : html`<span>Sum of task budgets (labour ${m(C.labourBudget)}, materials ${m(C.materialBudget)})</span>`}</div></div>
      <div class="tile"><div class="label">${icon('purchasing')}Spent so far</div><div class="value">${m(C.spent.total)} <small>${pct(target ? (C.spent.total / target) * 100 : 0)} of budget</small></div>
        ${meter(target ? (C.spent.total / target) * 100 : 0, { cls: C.spent.total > target ? 'bad' : '' })}
        <div class="foot"><span>Labour ${m(C.spent.labour)} · deliveries ${m(C.spent.materials)} · RA bills ${m(C.spent.bills)} · <b>${m(C.committed.total)}</b> more on order</span></div></div>
      <div class="tile"><div class="label">${icon('chart')}Value of work done</div><div class="value">${m(C.ev)} <small>${pct(C.bac ? (C.ev / C.bac) * 100 : 0)} of the work</small></div>
        <div class="foot">${C.bac && behind > C.bac * 0.005 ? pill('serious', `${m(behind)} behind plan`, 'clock') : pill('good', 'On plan', 'check')}<span>Planned by today ${m(C.pv)}</span></div></div>
      <div class="tile"><div class="label">${icon('flag')}Forecast final cost</div><div class="value">${m(C.eac)}</div>
        <div class="foot">${!C.target ? pill('neutral', 'No budget to compare with', 'info') : C.vac >= 0 ? pill('good', `${m(C.vac)} under budget`, 'check') : pill('critical', `${m(-C.vac)} over budget`, 'alert')}<span>${C.cpi == null ? 'No cost recorded against work yet' : html`Each ${money(1)} of cost did ${money(C.cpi, { cents: true })} of work${C.cpiReliable ? '' : ' (too early to rely on)'}`}</span></div></div>
    </div>

    <div class="grid side" style="margin-bottom:18px">
      <div class="stack">
      <div class="card">
        <div class="card-head"><div><h2>Value of work done vs its cost</h2><div class="sub">Running totals at each month end. Cost above value means the work is costing more than budgeted; value below plan means it's behind.</div></div>${raw(legend([{ name: 'Planned value', color: 'var(--series-neutral)', dash: true }, { name: 'Value of work done', color: 'var(--series-1)' }, { name: 'Cost of the work', color: 'var(--series-2)' }]))}</div>
        <div class="card-body">${chart ? raw(chart) : emptyState('Nothing to chart yet.', '', 'chart')}</div>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>Spending by month</h2><div class="sub">Labour from the site diary, deliveries received and RA bills certified. Hover a month for the split.</div></div></div>
        <div class="card-body">${spendBars.length ? raw(barChart(spendBars, { height: 180, yFmt: (v) => m(v), labelEvery: spendBars.length > 12 ? 2 : 1 })) : emptyState('No spending recorded yet.', '', 'coins')}</div>
      </div>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>Payments due — next 30 days</h2><div class="sub">${P.rows.length ? html`<b>${money(P.total)}</b> in all${P.rows.some((r) => r.overdue) ? ', including late deliveries' : ''}` : 'Bills, contractor balances and deliveries'}</div></div></div>
        <div class="card-body"><div class="list">${P.rows.length
          ? P.rows.slice(0, 6).map((r) => html`<div class="list-item click" data-action="open" data-type="${REF_TYPE[r.ref.type]}" data-id="${r.ref.id}">
              <span class="pay-ic ${r.kind}">${icon(r.kind === 'bill' ? 'file' : r.kind === 'labour' ? 'hardhat' : 'truck')}</span>
              <div class="grow"><div class="title">${r.title}</div><div class="meta">${r.meta}${r.kind === 'labour' ? '' : ' · '}${r.kind === 'labour' ? '' : r.overdue ? `was due ${fmtDate(r.date)}` : r.kind === 'bill' ? `certified ${fmtDate(r.date)}` : `${fmtDate(r.date)} · ${relDay(r.date)}`}</div></div>
              <div class="pay-amt"><b>${m(r.amount)}</b>${r.overdue ? pill('serious', 'Late', 'clock') : ''}</div>
            </div>`)
          : html`<div class="empty">Nothing due in the next 30 days.</div>`}
          ${P.rows.length > 6 ? html`<div class="small muted" style="padding:8px 2px 0">and ${plural(P.rows.length - 6, 'more payment')} (${m(P.rows.slice(6).reduce((a, r) => a + r.amount, 0))})</div>` : ''}</div>
          ${P.retention > 0 ? html`<div class="small muted" style="margin-top:10px">${icon('lock')} Retention held on RA bills: <b>${m(P.retention)}</b> (paid after the defects period).</div>` : ''}
          ${C.inStore > 0 ? html`<div class="small muted" style="margin-top:6px">${icon('box')} Materials in store now: <b>${m(C.inStore)}</b> at average cost.</div>` : ''}
        </div>
      </div>
    </div>

    <div class="card" style="margin-bottom:18px">
      <div class="card-head"><div><h2>Money needed — month by month</h2><div class="sub">${F.total > 0.5
        ? html`<b>${m(F.total)}</b> more to finish (forecast ${fmtDate(F.finish, { year: true })}) · <b>${m(F.next3)}</b> in the next 3 months${F.peak && F.months.length > 1 ? html` · most in ${monthName(F.peak.key)} (${m(F.peak.total)})` : ''}`
        : 'Nothing more to pay for on the current forecast.'}</div></div>
        <button class="btn sm" data-action="cost-cash-csv" data-tip="Download the months as a spreadsheet (CSV)">${icon('download')}Export</button></div>
      <div class="card-body">${F.months.length && F.total > 0.5
        ? html`<div class="cash-legend">${raw(legend(CASH.map(([, name, color]) => ({ name, color }))))}</div>
          <div class="cash-chart">${raw(barChart(cashBars, { width: 1100, height: 210, yFmt: (v) => m(v), labelEvery: cashBars.length > 14 ? 2 : 1 }))}</div>
          <div class="table-wrap"><table class="t compact cost-t cash-t">
            <thead><tr><th>Month</th>${CASH.map(([, l]) => html`<th class="num">${l}</th>`)}<th class="num">Total</th><th class="num">Running total</th></tr></thead>
            <tbody>${F.months.map((r) => html`<tr class="${F.peak === r && F.months.length > 1 ? 'peak' : ''}"><td class="nowrap"><b>${cashMonth(r, d.today, { month: 'short', year: 'numeric' })}</b>${F.peak === r && F.months.length > 1 ? html` <span class="pill warning">Most</span>` : ''}</td>
              ${CASH.map(([k]) => html`<td class="num">${r[k] > 0.5 ? m(r[k]) : html`<span class="muted">—</span>`}</td>`)}
              <td class="num"><b>${m(r.total)}</b></td><td class="num">${m(r.running)}</td></tr>`)}</tbody>
          </table></div>
          <p class="small muted" style="margin:10px 0 0">A guide for arranging funds: what's left of each unfinished task's labour / subcontract budget spread over its forecast working days${C.rateUsed < 1 ? ' (raised because work is running over budget)' : ''}; materials still to buy after what's in store and on order, in the month the task starts; placed orders in the month they're expected; certified bills and contractor balances now. Retention (${m(P.retention)}) is paid after the defects period and isn't included.</p>`
        : emptyState('Nothing more to pay for.', 'Every task is finished or fully paid for on the current forecast.', 'coins')}</div>
    </div>

    <div class="card" style="margin-bottom:18px">
      <div class="card-head"><div><h2>Phases</h2><div class="sub">Budget = task labour / subcontract budgets + materials. Variance = value of the work done − what it cost (negative is over cost). Click a phase to list its tasks below.</div></div></div>
      <div class="table-wrap"><table class="t compact cost-t">
        <thead><tr><th>Phase</th><th>Done</th><th class="num">Budget</th><th class="num">Value done</th><th class="num">Cost so far</th><th class="num">Variance</th><th class="num">On order</th><th class="num">Forecast final</th><th class="num">vs budget</th></tr></thead>
        <tbody>${C.phases.map((r) => html`<tr class="click" data-action="ui-set" data-key="cost.q" data-value="${r.phase.name}" data-tip="Show this phase's tasks below">
          <td class="title"><b>${r.phase.name}</b><span class="sub">${r.done}/${r.count} done${r.missing.length ? html` · <span class="warn-txt">${plural(r.missing.length, 'task')} with no cost recorded</span>` : ''}</span></td>
          <td>${progressCell(r.progress)}</td>
          <td class="num">${m(r.bac)}</td>
          <td class="num">${m(r.ev)}</td>
          <td class="num">${r.used ? m(r.used) : html`<span class="muted">—</span>`}</td>
          <td class="num">${r.missing.length === r.count || !(r.ev || r.used) ? html`<span class="muted">—</span>` : varCell(r.variance, r.missing.length)}</td>
          <td class="num">${r.committed ? m(r.committed) : html`<span class="muted">—</span>`}</td>
          <td class="num">${m(r.forecast)}</td>
          <td class="num">${vsBudget(r.forecast, r.bac)}</td>
        </tr>`)}
        ${C.unlinked.used || C.unlinked.committed ? html`<tr>
          <td class="title"><b>Not linked to a task</b><span class="sub">${[C.unlinked.kinds.has('bills') ? 'RA bills' : '', C.unlinked.kinds.has('labour') ? 'diary hours with no task' : '', C.committed.subcontracts ? 'subcontract balances' : ''].filter(Boolean).join(', ') || 'Orders with no task'}</span></td>
          <td></td><td class="num muted">—</td><td class="num muted">—</td>
          <td class="num">${C.unlinked.used ? m(C.unlinked.used) : html`<span class="muted">—</span>`}</td><td class="num muted">—</td>
          <td class="num">${C.unlinked.committed ? m(C.unlinked.committed) : html`<span class="muted">—</span>`}</td>
          <td class="num">${m(C.unlinked.used)}</td><td class="num muted">—</td>
        </tr>` : ''}</tbody>
        <tfoot><tr><td class="title"><b>Total</b></td><td>${progressCell(C.bac ? (C.ev / C.bac) * 100 : 0)}</td><td class="num"><b>${m(C.bac)}</b></td><td class="num"><b>${m(C.ev)}</b></td><td class="num"><b>${m(C.used.total)}</b></td>
          <td class="num"><b>${varCell(C.variance, C.missing.length)}</b></td><td class="num"><b>${m(C.committed.total)}</b></td><td class="num"><b>${m(C.eac)}</b></td>
          <td class="num"><b>${vsBudget(C.eac, C.bac)}</b></td></tr></tfoot>
      </table></div>
    </div>

    <div style="margin-bottom:18px">
      <div class="card">
        <div class="card-head"><div><h2>Costing more than the work is worth</h2><div class="sub">Tasks at least 30% done whose cost so far is above the value of the work done.</div></div></div>
        <div class="card-body"><div class="list">${overruns.length
          ? overruns.map((x) => html`<div class="list-item click" data-action="open" data-type="task" data-id="${x.t.id}">
              <div class="grow"><div class="title"><span class="mono muted">${x.t.no}</span> ${x.t.name}</div><div class="meta">${pct(x.progress)} done · value ${m(x.ev)} · cost ${m(x.used)} · budget ${m(x.bac)}</div></div>
              ${pill('serious', `${m(x.over)} over`, 'alertCircle')}
            </div>`)
          : html`<div class="empty">${icon('checkCircle')} No task is costing more than its work is worth.</div>`}</div></div>
      </div>
    </div>

    <details class="card how" ${raw(u.how ? 'open' : '')} style="margin-bottom:18px">
      <summary class="card-head"><h2>How the figures are worked out</h2><span class="sub">${icon('chevronDown')}</span></summary>
      <div class="card-body"><dl class="kv wide">
        <dt>Budget</dt><dd>${C.budget ? `The project's total budget (${m(C.budget)}, Admin → Project). ` : ''}Task budgets: each task's labour / subcontract budget plus its materials at today's average cost — ${m(C.bac)} in all.</dd>
        <dt>Spent so far</dt><dd>Labour from the site diary (named workers' hours ÷ 8 × day rate, contractor headcount × day rate) ${m(C.spent.labour)}, deliveries received on purchase orders with GST ${m(C.spent.materials)}, and RA bills certified (gross + GST) ${m(C.spent.bills)}.</dd>
        <dt>On order</dt><dd>What is still to come on placed orders (${m(C.committed.orders)}) and the unbilled balance of active subcontracts (${m(C.committed.subcontracts)}).</dd>
        <dt>Value of work done</dt><dd>Each task's budget × its % complete. Planned by today: each task's budget × how far through its planned dates today is.</dd>
        <dt>Cost of the work</dt><dd>Labour and RA bills as above, plus the materials actually used — issued to a task or logged against it in the diary, whichever is more — at average cost (${m(C.used.materials)}). Material bought but still in store isn't counted, so buying early doesn't look like an overrun.</dd>
        <dt>Forecast final cost</dt><dd>Cost so far plus what's left of each task's budget. If work so far has cost more than it's worth, the rest is assumed to run over at the same rate; savings so far aren't assumed to continue, so the rest is taken at budget${C.cpi != null ? ` (now: ${money(C.cpi, { cents: true })} of work per ${money(1)} of cost${C.cpiReliable ? '' : ', too early to rely on'} — remaining work ${C.rateUsed < 1 ? `at ${pct((1 / C.rateUsed) * 100)} of budget` : 'at budget'})` : ''}. Tasks done or under way with little or no cost recorded count at their full budget. Overheads not booked to tasks (site staff, hire, insurance) come out of the part of the budget not given to tasks.</dd>
      </dl></div>
    </details>

    <div class="card-head" style="padding:0 0 10px"><div><h2>Tasks</h2><div class="sub">Budget, value of the work done, its cost so far, what's on order for it and its forecast final cost.</div></div></div>
    <div class="toolbar">
      <div class="seg">${TABS.map(([k, l, fn]) => html`<button class="${tab[0] === k ? 'on' : ''}" data-action="ui-set" data-key="cost.tab" data-value="${k}">${l} <span class="count ${k === 'over' && all.some((x) => fn(x, C)) ? 'alert' : ''}">${all.filter((x) => fn(x, C)).length}</span></button>`)}</div>
      <label class="search">${icon('search')}<input type="search" placeholder="Search tasks or phases" value="${u.q || ''}" data-input="ui-set" data-key="cost.q" aria-label="Search tasks"></label>
      <button class="btn" data-action="cost-csv" data-tip="Download this list as a spreadsheet (CSV) — opens in Excel or Google Sheets">${icon('download')}Export</button>
      <select data-change="ui-set" data-key="cost.sort" aria-label="Sort">${[['order', 'Schedule order'], ['over', 'Most over cost first'], ['forecast', 'Biggest forecast overrun first']].map(([v, l]) => html`<option value="${v}" ${raw(u.sort === v ? 'selected' : '')}>${l}</option>`)}</select>
    </div>
    <div class="card flush">${rows.length
      ? html`<div class="table-wrap"><table class="t cost-t">
        <thead><tr><th>No.</th><th>Task</th><th>Done</th><th class="num">Budget</th><th class="num">Value done</th><th class="num">Cost so far</th><th class="num">Variance</th><th class="num">On order</th><th class="num">Forecast final</th></tr></thead>
        <tbody>${rows.map((x) => {
          const miss = C.missing.includes(x);
          return html`<tr class="click" data-action="open" data-type="task" data-id="${x.t.id}">
          <td class="mono">${x.t.no}</td>
          <td class="title"><b>${x.t.name}</b><span class="sub">${d.phases.get(x.t.phaseId)?.name || ''}</span></td>
          <td>${progressCell(x.progress)}</td>
          <td class="num">${m(x.bac)}</td>
          <td class="num">${x.ev ? m(x.ev) : html`<span class="muted">—</span>`}</td>
          <td class="num">${miss ? html`<span class="warn-txt" data-tip="Little or no cost recorded for work that is done or under way">${x.used ? m(x.used) : 'none'}</span>` : x.used ? m(x.used) : html`<span class="muted">—</span>`}</td>
          <td class="num">${miss || !x.ev ? html`<span class="muted">—</span>` : varCell(x.ev - x.used)}</td>
          <td class="num">${x.committed ? m(x.committed) : html`<span class="muted">—</span>`}</td>
          <td class="num">${m(x.forecast)}${x.forecast - x.bac > Math.max(1000, x.bac * 0.02) ? html`<span class="sub late-txt">${signed(x.forecast - x.bac)}</span>` : ''}</td>
        </tr>`;
        })}</tbody></table></div>`
      : emptyState('No tasks here.', '', 'coins')}</div>`;
}

export default {
  id: 'cost',
  label: 'Cost & budget',
  icon: 'coins',
  defaults: { tab: 'all', q: '', sort: 'order', how: '' },
  render,
  // Keep "How the figures are worked out" open across redraws once opened.
  mount(app, root) {
    root.querySelector('details.how')?.addEventListener('toggle', (e) => {
      app.ui.cost.how = e.target.open ? '1' : '';
    });
  },
  actions: {
    'cost-cash-csv': (app) => {
      const C = costReport(app.db, app.d, { partial: app.scoped });
      const F = cashForecast(app.db, app.d, C);
      const r0 = (n) => Math.round(n);
      const lines = [['Month', ...CASH.map(([, l]) => l), 'Total', 'Running total'], ...F.months.map((r) => [cashMonth(r, app.d.today, { month: 'short', year: 'numeric' }), ...CASH.map(([k]) => r0(r[k])), r0(r.total), r0(r.running)])].map((l) => l.join(','));
      download(`money-needed-${app.d.today}.csv`, lines);
      app.toast(`${plural(F.months.length, 'month')} exported.`);
    },
    'cost-csv': (app) => {
      const C = costReport(app.db, app.d, { partial: app.scoped });
      const rows = taskRows(app, C);
      const cell = (v) => {
        const s = String(v ?? '');
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const r0 = (n) => Math.round(n);
      const head = ['No.', 'Task', 'Phase', 'Status', 'Completion %', 'Labour / subcontract budget', 'Materials budget', 'Budget', 'Value of work done', 'Cost so far', 'Variance (value − cost)', 'On order', 'Forecast final cost', 'Forecast vs budget', 'Cost recorded'];
      const lines = [head, ...rows.map((x) => [x.t.no, x.t.name, app.d.phases.get(x.t.phaseId)?.name || '', STATUS_WORD[x.t.status] || x.t.status, Math.round(x.progress), r0(x.labourBudget), r0(x.materialBudget), r0(x.bac), r0(x.ev), r0(x.used), C.missing.includes(x) || !x.ev ? '' : r0(x.ev - x.used), r0(x.committed), r0(x.forecast), r0(x.forecast - x.bac), C.missing.includes(x) ? 'little or none' : x.used ? 'yes' : ''])].map((l) => l.map(cell).join(','));
      download(`task-costs-${app.d.today}.csv`, lines);
      app.toast(`${plural(rows.length, 'task')} exported.`);
    },
  },
};
