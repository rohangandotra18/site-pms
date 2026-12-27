import { html, icon, pill, woPill, avatar, money, fmtDate, plural, field, input, select, emptyState, collectLines, withOrig } from '../ui.js';
import { drawerLayout } from '../app.js';
import { diffDays } from '../schedule.js';
import { ledgerPosition } from '../labour.js';
import { t as tr } from '../i18n.js';

const STATUS = {
  active: ['good', 'Active', 'check'],
  on_leave: ['warning', 'On leave', 'clock'],
  inactive: ['neutral', 'Inactive', 'minus'],
};
const statusPill = (s) => pill(...(STATUS[s] || STATUS.active));

function render(app) {
  const { db, d } = app;
  const u = app.ui.workforce;
  const q = (u.q || '').trim().toLowerCase();
  const activeWOs = db.workOrders.filter((w) => ['open', 'in_progress'].includes(w.status));
  const assigned = (wid) => activeWOs.filter((w) => w.assigneeIds.includes(wid));
  const workers = db.workers
    .filter((w) => !u.crew || (w.crew || 'No crew') === u.crew)
    .filter((w) => !q || `${w.no} ${w.name} ${w.trade} ${w.crew}`.toLowerCase().includes(q))
    .sort((a, b) => (a.crew || '').localeCompare(b.crew || '') || a.name.localeCompare(b.name));
  const active = db.workers.filter((w) => w.status === 'active');
  const dailyCost = active.reduce((a, w) => a + w.dailyRate, 0);
  const busy = new Set(db.workOrders.filter((w) => w.status === 'in_progress').flatMap((w) => w.assigneeIds));
  const crews = [...new Set(db.workers.map((w) => w.crew || 'No crew'))].sort();
  const ts = timesheets(app);
  const paid30 = Object.values(ts).reduce((a, t) => a + t.cost30, 0);

  const crewCards = crews.map((c) => {
    const members = db.workers.filter((w) => (w.crew || 'No crew') === c);
    const trades = {};
    for (const m of members) trades[m.trade] = (trades[m.trade] || 0) + 1;
    const wos = activeWOs.filter((w) => w.assigneeIds.some((id) => members.some((m) => m.id === id)));
    return html`<div class="card crew-card ${u.crew === c ? 'selected' : ''}" style="cursor:pointer;${u.crew === c ? 'border-color:var(--accent)' : ''}" data-action="ui-set" data-key="workforce.crew" data-value="${u.crew === c ? '' : c}">
      <h3>${c}</h3>
      <div class="meta">${plural(members.length, 'person', 'people')} · ${money(members.filter((m) => m.status === 'active').reduce((a, m) => a + m.dailyRate, 0))}/day</div>
      <div class="trades">${Object.entries(trades).map(([t, n]) => html`<span class="pill outline">${n} × ${t}</span>`)}</div>
      <div class="meta" style="margin-top:8px">${wos.length ? `On ${wos.map((w) => w.no).join(', ')}` : 'No active work orders'}</div>
    </div>`;
  });

  return html`
    <div class="page-head">
      <div><h1>Workforce</h1><p>Crews, trades and day rates. Assign people to tasks through work orders.</p></div>
      <div class="page-actions">${app.can('workforce') ? html`<button class="btn primary" data-action="worker-new">${icon('plus')}Add worker</button>` : ''}</div>
    </div>
    <div class="tiles">
      <div class="tile"><div class="label">${icon('workforce')}Active workers</div><div class="value">${active.length}</div><div class="foot">${db.workers.filter((w) => w.status === 'on_leave').length} on leave · ${db.workers.length} on the roster</div></div>
      <div class="tile"><div class="label">${icon('halfCircle')}Working now</div><div class="value">${busy.size}</div><div class="foot">assigned to in-progress work orders</div></div>
      <div class="tile"><div class="label">${icon('coins')}Daily labour cost</div><div class="value">${money(dailyCost)}</div><div class="foot">all active workers, per day</div></div>
      <div class="tile"><div class="label">${icon('diary')}Labour paid, 30 days</div><div class="value">${money(paid30, { compact: true })}</div><div class="foot">from site-diary timesheets · ${money(d.labourPaid, { compact: true })} to date</div></div>
    </div>
    <div class="crew-cards">${crewCards}</div>
    ${contractorsCard(app)}
    <div class="toolbar">
      <label class="search">${icon('search')}<input type="search" placeholder="Search name, trade, crew" value="${u.q || ''}" data-input="ui-set" data-key="workforce.q" aria-label="Search workers"></label>
      ${u.crew ? html`<button class="btn sm" data-action="ui-set" data-key="workforce.crew" data-value="">${icon('x')}${u.crew}</button>` : ''}
    </div>
    <div class="card flush">${workers.length
      ? html`<div class="table-wrap"><table class="t">
        <thead><tr><th>Code</th><th>Name</th><th>Trade</th><th>Crew</th><th class="num">Day rate</th><th class="num">Hours 7 d</th><th class="num">Hours 30 d</th><th>Last on site</th><th>Current work</th><th>Status</th></tr></thead>
        <tbody>${workers.map((w) => {
          const a = assigned(w.id);
          return html`<tr class="click" data-action="open" data-type="worker" data-id="${w.id}">
            <td class="mono">${w.no}</td>
            <td><span style="display:inline-flex;align-items:center;gap:8px">${avatar(w.name)}<b style="font-weight:560">${w.name}</b></span></td>
            <td>${w.trade}</td><td>${w.crew || html`<span class="muted">—</span>`}</td>
            <td class="num">${money(w.dailyRate)}</td>
            <td class="num">${ts[w.id]?.h7 || html`<span class="muted">—</span>`}</td>
            <td class="num">${ts[w.id]?.h30 || html`<span class="muted">—</span>`}</td>
            <td class="nowrap small">${ts[w.id]?.last ? fmtDate(ts[w.id].last) : html`<span class="muted">—</span>`}</td>
            <td>${a.length ? html`<div class="chips">${a.map((x) => html`<span class="chip" data-action="open" data-type="wo" data-id="${x.id}" data-tip="${x.title}">${x.no}</span>`)}</div>` : html`<span class="muted small">Available</span>`}</td>
            <td>${statusPill(w.status)}</td>
          </tr>`;
        })}</tbody></table></div>`
      : emptyState('No workers found.')}</div>`;
}

/** Hours and cost per worker from the site diary. */
function timesheets(app) {
  const { db, d } = app;
  const out = {};
  for (const l of db.dailyLogs || []) {
    const age = diffDays(d.today, l.date);
    for (const a of l.attendance) {
      const t = (out[a.workerId] ||= { h7: 0, h30: 0, cost30: 0, days30: 0, last: null, total: 0 });
      const rate = d.workers.get(a.workerId)?.dailyRate || 0;
      t.total += a.hours;
      if (!t.last || l.date > t.last) t.last = l.date;
      if (age < 30) {
        t.h30 += a.hours;
        t.cost30 += (a.hours / 8) * rate;
        t.days30 += 1;
      }
      if (age < 7) t.h7 += a.hours;
    }
  }
  return out;
}

function workerDrawer(app, id) {
  const { db, d } = app;
  const w = d.workers.get(id);
  const wos = db.workOrders.filter((x) => x.assigneeIds.includes(id)).sort((a, b) => b.startDate.localeCompare(a.startDate));
  const acts = app.can('workforce')
    ? html`<button class="btn" data-action="worker-edit" data-id="${id}">${icon('edit')}Edit</button><button class="btn ghost danger" data-action="worker-delete" data-id="${id}">${icon('trash')}Remove</button>`
    : '';
  const body = html`
    <div class="section"><h3>Details</h3><dl class="kv">
      <dt>Trade</dt><dd>${w.trade}</dd><dt>Crew</dt><dd>${w.crew || '—'}</dd>
      <dt>Day rate</dt><dd>${money(w.dailyRate)}</dd><dt>Phone</dt><dd>${w.phone || '—'}</dd>
    </dl></div>
    <div class="section"><h3>Timesheet — last 14 diary days</h3>${(() => {
      const rows = (db.dailyLogs || []).slice(0, 14).map((l) => ({ l, a: l.attendance.find((x) => x.workerId === id) }));
      return html`<div class="table-wrap"><table class="t compact"><tbody>${rows.map(({ l, a }) => html`<tr class="click" data-action="open" data-type="log" data-id="${l.id}"><td>${fmtDate(l.date)}</td><td>${a ? (a.taskId ? `${d.tasks.get(a.taskId)?.no} ${d.tasks.get(a.taskId)?.name}` : 'Site / general') : html`<span class="muted">Not on site</span>`}</td><td class="num">${a ? `${a.hours} h` : '—'}</td></tr>`)}</tbody></table></div>`;
    })()}</div>
    <div class="section"><h3>Work orders (${wos.length})</h3>${wos.length
      ? html`<div class="list">${wos.map((x) => html`<div class="list-item click" data-action="open" data-type="wo" data-id="${x.id}"><span class="mono muted">${x.no}</span><div class="grow"><div class="title">${x.title}</div><div class="meta">${d.tasks.get(x.taskId)?.no} · ${fmtDate(x.startDate)} – ${fmtDate(x.dueDate)}</div></div>${woPill(x.status)}</div>`)}</div>`
      : html`<div class="muted small">Not assigned to any work orders yet.</div>`}</div>`;
  return drawerLayout(app, { eyebrow: w.no, title: w.name, pills: String(statusPill(w.status)), actions: String(acts), body });
}

// Labour contractors (thekedars): headcount by category from the site diary.
function contractorsCard(app) {
  const { db, d } = app;
  const list = db.labourContractors || [];
  const can = app.can('workforce');
  const since = (days) => d.today && (db.dailyLogs || []).filter((l) => l.date > addDaysIso(d.today, -days));
  const stats = (c) => {
    const rows = (logs) => logs.flatMap((l) => (l.headcount || []).filter((h) => h.contractorId === c.id));
    const today = rows((db.dailyLogs || []).filter((l) => l.date === d.today)).reduce((a, h) => a + h.count, 0);
    const r30 = rows(since(30));
    return { today, mandays30: r30.reduce((a, h) => a + h.count, 0), cost30: r30.reduce((a, h) => a + h.count * h.rate, 0) };
  };
  return html`<div class="card flush" style="margin-bottom:16px">
    <div class="card-head"><div><h2>Labour contractors</h2><div class="sub">Gangs supplied by a contractor, recorded as a daily headcount per category in the site diary</div></div>
      ${can ? html`<button class="btn sm" data-action="lc-new">${icon('plus')}Add contractor</button>` : ''}</div>
    ${list.length
      ? html`<div class="table-wrap"><table class="t compact"><thead><tr><th>Contractor</th><th>Categories &amp; day rates</th><th class="num">On site today</th><th class="num">Man-days, 30 d</th><th class="num">Cost, 30 d</th><th class="num">Due now</th><th></th></tr></thead><tbody>
        ${list.map((c) => {
          const st = stats(c);
          const pos = ledgerPosition(db.dailyLogs || [], db.labourPayments || [], c.id, d.today);
          return html`<tr class="click" data-action="open" data-type="contractor" data-id="${c.id}"><td><b style="font-weight:560">${c.name}</b><span class="sub">${[c.no, c.trade, c.contactName, c.phone].filter(Boolean).join(' · ')}${c.status === 'inactive' ? ' · inactive' : ''}</span></td>
            <td><div class="chips">${c.rates.map((r) => html`<span class="pill outline">${r.category} ${money(r.rate)}</span>`)}</div></td>
            <td class="num">${st.today || '—'}</td><td class="num">${st.mandays30 || '—'}</td><td class="num">${st.cost30 ? money(st.cost30) : '—'}</td>
            <td class="num">${pos.net > 0 ? html`<b>${money(pos.net)}</b>` : pos.net < 0 ? html`<span class="muted">${money(-pos.net)} advance</span>` : '—'}</td>
            <td class="nowrap" style="text-align:right">${can ? html`<button class="btn sm ghost icon" data-action="lc-edit" data-id="${c.id}" aria-label="Edit ${c.name}">${icon('edit')}</button><button class="btn sm ghost icon danger" data-action="lc-delete" data-id="${c.id}" aria-label="Delete ${c.name}">${icon('trash')}</button>` : ''}</td></tr>`;
        })}</tbody></table></div>`
      : html`<div class="card-body">${emptyState('No labour contractors yet. Add one to record daily headcount (e.g. 6 masons, 8 helpers) instead of naming every worker.')}</div>`}
  </div>`;
}
const addDaysIso = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

const METHOD = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', carry: 'Carried forward' };

function contractorDrawer(app, id) {
  const { db, d } = app;
  const c = (db.labourContractors || []).find((x) => x.id === id);
  if (!c) return null;
  const pays = (db.labourPayments || []).filter((p) => p.contractorId === id).sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no));
  const pos = ledgerPosition(db.dailyLogs || [], db.labourPayments || [], id, d.today);
  const can = app.can('workforce');
  const acts = can
    ? [html`<button class="btn" data-action="lp-advance" data-id="${id}">${icon('coins')}${tr('Pay advance')}</button>`, html`<button class="btn primary" data-action="lp-settle" data-id="${id}">${icon('check')}Settle</button>`, html`<button class="btn ghost" data-action="lc-edit" data-id="${id}">${icon('edit')}Edit</button>`].join('')
    : '';
  const body = html`
    <div class="section"><h3>Where things stand today</h3><dl class="kv">
      <dt>Settled up to</dt><dd>${pos.through ? fmtDate(pos.through, { year: true }) : 'Never settled'}</dd>
      <dt>Earned since</dt><dd><b>${money(pos.earned)}</b> · ${plural(pos.mandays, 'man-day')} from the site diary</dd>
      <dt>Advances to deduct</dt><dd>${money(pos.advanceTotal)} · ${plural(pos.advances.length, 'advance')}</dd>
      <dt>${pos.net >= 0 ? 'Net due to contractor' : 'Advance not yet earned'}</dt><dd><b style="font-size:16px">${money(Math.abs(pos.net))}</b></dd>
      <dt>Day rates</dt><dd>${c.rates.map((r) => `${r.category} ${money(r.rate)}`).join(' · ')}</dd>
      <dt>Contact</dt><dd>${[c.contactName, c.phone].filter(Boolean).join(' · ') || '—'}</dd>
    </dl></div>
    <div class="section"><h3>Payments</h3>${pays.length
      ? html`<div class="table-wrap"><table class="t compact"><thead><tr><th>Date</th><th>Entry</th><th class="num">Amount</th><th></th></tr></thead><tbody>${pays.map((p) => html`<tr>
          <td class="nowrap">${fmtDate(p.date)}</td>
          <td>${p.type === 'settlement'
            ? html`<b style="font-weight:600">Settlement</b> ${fmtDate(p.periodFrom)} – ${fmtDate(p.periodTo)}<span class="sub">${p.no} · earned ${money(p.earned)} (${plural(p.mandays, 'man-day')}) − advances ${money(p.advancesDeducted)} · ${METHOD[p.method] || p.method}${p.reference ? ` · ${p.reference}` : ''}</span>`
            : html`Advance${p.note ? ` — ${p.note}` : ''}<span class="sub">${p.no} · ${METHOD[p.method] || p.method}${p.reference ? ` · ${p.reference}` : ''}${p.settlementId ? ` · deducted in ${pays.find((x) => x.id === p.settlementId)?.no || 'a settlement'}` : ' · not yet deducted'}</span>`}</td>
          <td class="num"><b style="font-weight:600">${money(p.amount)}</b></td>
          <td>${can && p.type === 'advance' && !p.settlementId && p.method !== 'carry' ? html`<button class="btn sm ghost icon danger" data-action="lp-delete" data-id="${p.id}" aria-label="Delete ${p.no}">${icon('trash')}</button>` : ''}</td>
        </tr>`)}</tbody></table></div>`
      : html`<div class="muted small">No advances or settlements yet.</div>`}</div>`;
  return drawerLayout(app, { eyebrow: `${c.no} · Labour contractor`, title: c.name, actions: acts, body });
}

function advanceForm(app, id) {
  const c = app.db.labourContractors.find((x) => x.id === id);
  const body = html`<div class="form">
    ${field(tr('Date'), input('date', app.d.today, { type: 'date', required: true, max: app.d.today }))}
    ${field(tr('Amount'), input('amount', '', { type: 'number', min: 1, step: 'any', required: true }))}
    ${field(tr('Paid by'), select('method', [{ value: 'cash', label: tr('Cash') }, { value: 'upi', label: 'UPI' }, { value: 'bank', label: tr('Bank transfer') }], 'cash'))}
    ${field(tr('Reference'), input('reference', '', { placeholder: tr('UPI ref / voucher no.') }))}
    ${field(tr('Note'), input('note', '', { placeholder: tr('e.g. Weekly kharchi for 14 workers') }), { full: true })}
  </div>`;
  app.modal({
    title: tr('Advance to {name}', { name: c.name }),
    body: String(body),
    submitLabel: tr('Record advance'),
    onSubmit: async (form, data) => {
      if ((await app.call('POST', '/labourPayments', { ...data, contractorId: id })).queued) return;
      app.toast(`Advance of ${money(data.amount)} recorded. It will be deducted at the next settlement.`);
    },
  });
}

function settleForm(app, id) {
  const { db, d } = app;
  const c = db.labourContractors.find((x) => x.id === id);
  const preview = (to) => {
    const p = ledgerPosition(db.dailyLogs || [], db.labourPayments || [], id, to);
    return html`<dl class="kv">
      <dt>Period</dt><dd>${p.from ? fmtDate(p.from, { year: true }) : 'From the first diary entry'} – ${fmtDate(to, { year: true })}</dd>
      <dt>Earned</dt><dd>${money(p.earned)} · ${plural(p.mandays, 'man-day')}</dd>
      <dt>Less advances</dt><dd>− ${money(p.advanceTotal)} (${plural(p.advances.length, 'advance')})</dd>
      <dt>${p.net >= 0 ? 'Pay now' : 'Carried forward'}</dt><dd><b style="font-size:16px">${money(Math.abs(p.net))}</b>${p.net < 0 ? ' — advances were more than earnings; the rest stays as an advance' : ''}</dd>
    </dl>`;
  };
  const body = html`<div class="form">
    ${field('Settle up to', input('to', d.today, { type: 'date', required: true, max: d.today, attrs: 'data-settle-to' }), { hint: 'Usually the last day of the week (e.g. Saturday).' })}
    ${field('Paid by', select('method', [{ value: 'cash', label: 'Cash' }, { value: 'upi', label: 'UPI' }, { value: 'bank', label: 'Bank transfer' }], 'bank'))}
    ${field('Reference', input('reference', '', { placeholder: 'UTR / cheque / voucher no.' }))}
    ${field('Note', input('note', ''))}
    <div class="field full" data-settle-preview>${preview(d.today)}</div>
  </div>`;
  app.modal({
    title: `Settle ${c.name}`,
    body: String(body),
    submitLabel: 'Record settlement',
    onMount: (form) => {
      form.querySelector('[data-settle-to]').addEventListener('change', (e) => {
        if (e.target.value) form.querySelector('[data-settle-preview]').innerHTML = String(preview(e.target.value));
      });
    },
    onSubmit: async (form, data) => {
      await app.call('POST', `/labourContractors/${id}/settle`, data);
      app.toast('Settlement recorded. Headcount up to that date is now locked.');
    },
  });
}

function contractorForm(app, id) {
  const c = id ? (app.db.labourContractors || []).find((x) => x.id === id) : null;
  const rateRow = (r = {}) => html`<div class="line-row cat2" data-line>
    <input type="text" value="${r.category ?? ''}" placeholder="Category, e.g. Mason" data-field="category" list="lc-cats" aria-label="Category">
    <input type="number" min="0" step="any" value="${r.rate ?? ''}" placeholder="Day rate" data-field="rate" aria-label="Day rate">
    <button type="button" class="btn ghost icon" data-action="lines-remove" aria-label="Remove">${icon('x')}</button>
  </div>`;
  const body = html`<div class="form">
    ${field('Contractor / firm name', input('name', c?.name, { required: true, placeholder: 'e.g. M. Thakur Labour Supply' }), { full: true })}
    ${field('Contact person', input('contactName', c?.contactName))}
    ${field('Phone', input('phone', c?.phone, { type: 'tel' }))}
    ${field('Work type', input('trade', c?.trade, { placeholder: 'e.g. Masonry, RCC, shuttering' }))}
    ${field('Status', select('status', [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }], c?.status || 'active'))}
    <div class="field full" data-lines="rates"><label>Categories and day rate per head</label>
      <template>${rateRow()}</template>
      <div class="lines lines-rows">${(c?.rates || [{ category: 'Mason' }, { category: 'Helper' }]).map(rateRow)}</div>
      <div><button type="button" class="btn sm" data-action="lines-add" data-target="rates">${icon('plus')}Add category</button></div>
      <span class="hint">Changing a rate applies to new diary entries; past entries keep the rate they were logged at.</span>
      <datalist id="lc-cats">${['Mason', 'Helper', 'Carpenter', 'Bar bender', 'Painter', 'Plumber', 'Electrician', 'Welder', 'Tile fixer'].map((x) => html`<option value="${x}"></option>`)}</datalist>
    </div>
  </div>`;
  app.modal({
    title: c ? `Edit ${c.name}` : 'Add labour contractor',
    body: String(body),
    submitLabel: c ? 'Save changes' : 'Add contractor',
    onSubmit: async (form, data) => {
      const payload = { ...data, rates: collectLines(form, 'rates').filter((r) => r.category.trim()) };
      if (c) await app.call('PATCH', `/labourContractors/${c.id}`, withOrig(c, payload));
      else await app.call('POST', '/labourContractors', payload);
      app.toast(c ? 'Contractor saved.' : 'Contractor added.');
    },
  });
}

function workerForm(app, id) {
  const w = id ? app.d.workers.get(id) : null;
  const trades = [...new Set(app.db.workers.map((x) => x.trade))].sort();
  const crews = [...new Set(app.db.workers.map((x) => x.crew).filter(Boolean))].sort();
  const body = html`<div class="form">
    ${field('Full name', input('name', w?.name, { required: true }), { full: true })}
    ${field('Trade', input('trade', w?.trade, { required: true, list: 'trade-list', placeholder: 'e.g. Mason' }))}
    ${field('Crew', input('crew', w?.crew, { list: 'crew-list', placeholder: 'e.g. Masonry crew' }))}
    ${field('Day rate', input('dailyRate', w?.dailyRate ?? '', { type: 'number', min: 0, step: 'any' }))}
    ${field('Phone', input('phone', w?.phone, { type: 'tel' }))}
    ${field('Status', select('status', [{ value: 'active', label: 'Active' }, { value: 'on_leave', label: 'On leave' }, { value: 'inactive', label: 'Inactive' }], w?.status || 'active'))}
    <datalist id="trade-list">${trades.map((t) => html`<option value="${t}"></option>`)}</datalist>
    <datalist id="crew-list">${crews.map((t) => html`<option value="${t}"></option>`)}</datalist>
  </div>`;
  app.modal({
    title: w ? `Edit ${w.name}` : 'Add worker',
    body: String(body),
    submitLabel: w ? 'Save changes' : 'Add worker',
    onSubmit: async (form, data) => {
      if (w) await app.call('PATCH', `/workers/${w.id}`, withOrig(w, data));
      else await app.call('POST', '/workers', data);
      app.toast(w ? 'Worker saved.' : 'Worker added.');
    },
  });
}

export default {
  id: 'workforce',
  label: 'Workforce',
  icon: 'workforce',
  defaults: { q: '', crew: '' },
  render,
  drawers: { worker: workerDrawer, contractor: contractorDrawer },
  actions: {
    'worker-new': (app) => workerForm(app, null),
    'lc-new': (app) => contractorForm(app, null),
    'lp-advance': (app, el) => advanceForm(app, el.dataset.id),
    'lp-settle': (app, el) => settleForm(app, el.dataset.id),
    'lp-delete': async (app, el) => {
      const p = app.db.labourPayments.find((x) => x.id === el.dataset.id);
      if (!(await app.confirm({ title: `Delete advance ${p.no}?`, message: `${money(p.amount)} on ${fmtDate(p.date)}. Only possible before it is deducted in a settlement.`, confirmLabel: 'Delete', danger: true }))) return;
      await app.mutate('DELETE', `/labourPayments/${p.id}`, undefined, 'Advance deleted.');
    },
    'lc-edit': (app, el) => contractorForm(app, el.dataset.id),
    'lc-delete': async (app, el) => {
      const c = app.db.labourContractors.find((x) => x.id === el.dataset.id);
      if (!(await app.confirm({ title: `Remove ${c.name}?`, message: 'Only possible while they have no headcount in the site diary. Otherwise set them to Inactive.', confirmLabel: 'Remove', danger: true }))) return;
      await app.mutate('DELETE', `/labourContractors/${c.id}`, undefined, `${c.name} removed.`);
    },
    'worker-edit': (app, el) => workerForm(app, el.dataset.id),
    'worker-delete': async (app, el) => {
      const w = app.d.workers.get(el.dataset.id);
      if (!(await app.confirm({ title: `Remove ${w.name}?`, message: 'They will be removed from the roster. Past work orders keep their history. To keep them on record, set their status to Inactive instead.', confirmLabel: 'Remove', danger: true }))) return;
      if (await app.mutate('DELETE', `/workers/${w.id}`, undefined, `${w.name} removed.`)) app.closeDrawer();
    },
  },
};
