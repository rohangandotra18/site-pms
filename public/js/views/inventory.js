import { html, raw, icon, pill, stockPill, taskPill, poPill, money, qty, fmtDate, relDay, plural, field, input, select, textarea, emptyState, unitDatalist, withOrig } from '../ui.js';
import { drawerLayout } from '../app.js';
import { poForm } from './purchasing.js';
import { consumptionCheck } from '../consumption.js';
import { addDays } from '../schedule.js';

const TABS = [
  ['all', 'All'],
  ['short', 'Shortfall'],
  ['low', 'Low stock'],
  ['ok', 'OK'],
];

function render(app) {
  const { db, d } = app;
  const u = app.ui.inventory;
  const q = (u.q || '').trim().toLowerCase();
  const items = db.items
    .filter((it) => u.tab === 'all' || d.stock[it.id].status === u.tab)
    .filter((it) => !u.cat || it.category === u.cat)
    .filter((it) => !q || `${it.no} ${it.name} ${it.category} ${it.location}`.toLowerCase().includes(q));
  const cats = [...new Set(db.items.map((i) => i.category))].sort();
  const value = db.items.reduce((a, i) => a + d.stock[i.id].value, 0);
  const onOrderValue = db.purchaseOrders
    .filter((p) => ['ordered', 'partially_received'].includes(p.status))
    .reduce((a, p) => a + p.lines.reduce((x, l) => x + (l.qty - l.receivedQty) * l.unitPrice, 0), 0);
  const short = db.items.filter((i) => d.stock[i.id].status === 'short');
  const low = db.items.filter((i) => d.stock[i.id].status === 'low');
  const canInv = app.can('inventory');
  const canBuy = app.can('purchasing');

  return html`
    <div class="page-head">
      <div><h1>Inventory</h1><p>Stock on site against what upcoming tasks need. “Need (30 d)” counts materials for tasks forecast to start within 30 days that haven't been issued yet.</p></div>
      <div class="page-actions">${canInv ? html`<button class="btn primary" data-action="item-new">${icon('plus')}New item</button>` : ''}</div>
    </div>
    <div class="tiles">
      <div class="tile"><div class="label">${icon('coins')}Stock value on site</div><div class="value">${money(value, { compact: true })}</div><div class="foot">${plural(db.items.length, 'item')} tracked</div></div>
      <div class="tile clickable" data-action="ui-set" data-key="inventory.tab" data-value="short"><div class="label">${icon('alert')}Shortfalls (next 30 days)</div><div class="value">${short.length}</div><div class="foot">${short.length ? `${short.slice(0, 2).map((i) => i.name).join(', ')}${short.length > 2 ? '…' : ''}` : 'Upcoming work is covered'}</div></div>
      <div class="tile clickable" data-action="ui-set" data-key="inventory.tab" data-value="low"><div class="label">${icon('alertCircle')}Below reorder level</div><div class="value">${low.length}</div><div class="foot">covered for now, but running low</div></div>
      <div class="tile"><div class="label">${icon('truck')}On order</div><div class="value">${money(onOrderValue, { compact: true })}</div><div class="foot">${plural(db.purchaseOrders.filter((p) => ['ordered', 'partially_received'].includes(p.status)).length, 'open order')}</div></div>
    </div>
    <div class="toolbar"><div class="seg">
      <button class="${u.view !== 'log' ? 'on' : ''}" data-action="ui-set" data-key="inventory.view" data-value="stock">${icon('inventory')}Stock levels</button>
      <button class="${u.view === 'log' ? 'on' : ''}" data-action="ui-set" data-key="inventory.view" data-value="log">${icon('diary')}Material log <span class="count">${db.movements.length}</span></button>
      <button class="${u.view === 'use' ? 'on' : ''}" data-action="ui-set" data-key="inventory.view" data-value="use">${icon('chart')}Consumption check${d.consumption.some((c) => c.status === 'over') ? html` <span class="count alert">${d.consumption.filter((c) => c.status === 'over').length}</span>` : ''}</button>
    </div></div>
    ${u.view === 'log' ? movementLog(app) : u.view === 'use' ? consumptionTable(app) : stockTable(app, { items, cats, canInv, canBuy })}`;
}

const MOVE_TYPE = {
  receipt: ['good', 'Delivery in', 'download'],
  issue: ['info', 'Used / issued', 'arrowRight'],
  adjustment: ['warning', 'Adjustment', 'refresh'],
  opening: ['neutral', 'Opening stock', 'box'],
};

function movementLog(app) {
  const { db, d } = app;
  const u = app.ui.inventory;
  const q = (u.lq || '').trim().toLowerCase();
  const rows = [...db.movements]
    .filter((m) => !u.ltype || m.type === u.ltype)
    .filter((m) => !u.litem || m.itemId === u.litem)
    .filter((m) => !q || `${m.note} ${d.items.get(m.itemId)?.name} ${m.date}`.toLowerCase().includes(q))
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.id).localeCompare(String(a.id)));
  const shown = rows.slice(0, u.llimit || 60);
  const refLink = (m) => {
    if (!m.ref) return html`<span class="muted">—</span>`;
    if (m.ref.type === 'purchaseOrders') return html`<a href="#" data-action="open" data-type="po" data-id="${m.ref.id}">${d.pos.get(m.ref.id)?.no || 'PO'}</a>`;
    if (m.ref.type === 'tasks') return html`<a href="#" data-action="open" data-type="task" data-id="${m.ref.id}">${d.tasks.get(m.ref.id)?.no || 'Task'}</a>`;
    if (m.ref.type === 'dailyLogs') return html`<a href="#" data-action="open" data-type="log" data-id="${m.ref.id}">Diary ${fmtDate(d.logs.get(m.ref.id)?.date)}</a>`;
    return '';
  };
  const inQty = rows.filter((m) => m.qty > 0).length;
  return html`
    <div class="toolbar">
      <div class="seg"><button class="${!u.ltype ? 'on' : ''}" data-action="ui-set" data-key="inventory.ltype" data-value="">All</button>${Object.entries(MOVE_TYPE).map(([k, v]) => html`<button class="${u.ltype === k ? 'on' : ''}" data-action="ui-set" data-key="inventory.ltype" data-value="${k}">${v[1]}</button>`)}</div>
      ${select('litem', [{ value: '', label: 'All materials' }, ...db.items.map((i) => ({ value: i.id, label: i.name }))], u.litem || '', { attrs: 'data-change="ui-set" data-key="inventory.litem" aria-label="Material"' })}
      <label class="search">${icon('search')}<input type="search" placeholder="Search the log" value="${u.lq || ''}" data-input="ui-set" data-key="inventory.lq" aria-label="Search material log"></label>
      <span class="muted small">${plural(rows.length, 'movement')} · ${inQty} in, ${rows.length - inQty} out</span>
    </div>
    <div class="card flush">${shown.length
      ? html`<div class="table-wrap"><table class="t">
        <thead><tr><th>Date</th><th>Material</th><th>Type</th><th class="num">Quantity</th><th>Details</th><th>Source</th><th>By</th></tr></thead>
        <tbody>${shown.map((m) => {
          const it = d.items.get(m.itemId);
          return html`<tr>
            <td class="nowrap">${fmtDate(m.date)}</td>
            <td><a href="#" data-action="open" data-type="item" data-id="${m.itemId}">${it?.name || 'Deleted item'}</a></td>
            <td>${pill(...(MOVE_TYPE[m.type] || MOVE_TYPE.adjustment))}</td>
            <td class="num" style="font-weight:650;color:${m.qty > 0 ? 'var(--good-ink)' : 'var(--ink)'}">${m.qty > 0 ? '+' : '−'}${qty(Math.abs(m.qty))} <span class="muted" style="font-weight:400">${it?.unit || ''}</span></td>
            <td class="small ink2">${m.note}</td>
            <td class="nowrap">${refLink(m)}</td>
            <td class="nowrap small">${app.userName(m.userId)}</td>
          </tr>`;
        })}</tbody></table></div>
        ${rows.length > shown.length ? html`<div style="padding:12px;text-align:center"><button class="btn" data-action="ui-set" data-key="inventory.llimit" data-value="${(u.llimit || 60) + 60}">Show more</button></div>` : ''}`
      : emptyState('No movements match.')}</div>`;
}

function stockTable(app, { items, cats, canInv, canBuy }) {
  const { db, d } = app;
  const u = app.ui.inventory;
  return html`
    <div class="toolbar">
      <div class="seg">${TABS.map(([k, l]) => html`<button class="${u.tab === k ? 'on' : ''}" data-action="ui-set" data-key="inventory.tab" data-value="${k}">${l} <span class="count">${k === 'all' ? db.items.length : db.items.filter((i) => d.stock[i.id].status === k).length}</span></button>`)}</div>
      <label class="search">${icon('search')}<input type="search" placeholder="Search materials" value="${u.q || ''}" data-input="ui-set" data-key="inventory.q" aria-label="Search materials"></label>
      ${select('cat', [{ value: '', label: 'All categories' }, ...cats.map((c) => ({ value: c, label: c }))], u.cat || '', { attrs: 'data-change="ui-set" data-key="inventory.cat" aria-label="Category"' })}
    </div>
    <div class="card flush">${items.length
      ? html`<div class="table-wrap"><table class="t">
        <thead><tr><th>SKU</th><th>Material</th><th class="num">On hand</th><th class="num">Reorder at</th><th class="num">On order</th><th class="num">Need (30 d)</th><th class="num">Need (all)</th><th>Status</th><th class="num">Value</th><th></th></tr></thead>
        <tbody>${items.map((it) => {
          const st = d.stock[it.id];
          return html`<tr class="click" data-action="open" data-type="item" data-id="${it.id}">
            <td class="mono">${it.no}</td>
            <td class="title"><b>${it.name}</b><span class="sub">${it.category}${it.location ? ` · ${it.location}` : ''}</span></td>
            <td class="num"><b style="font-weight:600">${qty(it.onHand)}</b> <span class="muted">${it.unit}</span></td>
            <td class="num">${it.reorderLevel ? qty(it.reorderLevel) : html`<span class="muted">—</span>`}</td>
            <td class="num">${st.onOrder ? qty(st.onOrder) : html`<span class="muted">—</span>`}</td>
            <td class="num">${st.need30 ? qty(st.need30) : html`<span class="muted">—</span>`}</td>
            <td class="num">${st.needAll ? qty(st.needAll) : html`<span class="muted">—</span>`}</td>
            <td>${st.status === 'short' ? html`<span data-tip="Short by ${qty(st.shortBy)} ${it.unit} even after open orders arrive">${stockPill('short')}</span>` : stockPill(st.status)}</td>
            <td class="num">${money(st.value)}</td>
            <td class="nowrap" style="text-align:right">
              ${canInv ? html`<button class="btn sm" data-action="item-adjust" data-id="${it.id}" data-tip="Add or remove stock" aria-label="Add or remove stock: ${it.name}">${icon('refresh')}</button>` : ''}
              ${canBuy && st.status !== 'ok' && st.vendors.length ? html`<button class="btn sm" data-action="item-reorder" data-id="${it.id}">${icon('purchasing')}Reorder</button>` : ''}
            </td>
          </tr>`;
        })}</tbody></table></div>`
      : emptyState('No materials match.', canInv && !db.items.length ? 'Add the materials you track with “New item”.' : '')}</div>`;
}

const USE_STATUS = { over: ['critical', 'Over allowance', 'alert'], under: ['warning', 'Less than planned', 'alertCircle'], ok: ['good', 'Within allowance', 'check'], none: ['neutral', 'No finished work yet', 'minus'] };
const pctTxt = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(1)}%`);

/** Theoretical vs actual consumption for materials with an allowed wastage % (cement, steel…). */
function consumptionTable(app) {
  const { d } = app;
  const list = d.consumption;
  if (!list.length) return html`<div class="card">${emptyState('Set an "Allowed wastage %" on materials such as cement and steel (Edit item) to check what finished work used against what it should have needed.')}</div>`;
  return html`<div class="card flush">
    <div class="card-head"><div><h2>Consumption check</h2><div class="sub">Finished tasks: planned quantity vs what they actually took, plus general use and stock-count losses. Material on running tasks is shown as work in progress, not judged yet.</div></div></div>
    <div class="table-wrap"><table class="t">
      <thead><tr><th>Material</th><th>Status</th><th class="num">Variance</th><th class="num">Allowed</th><th class="num">Excess value</th><th class="num">Planned (finished work)</th><th class="num">Used on it</th><th class="num">General use</th><th class="num">Stock losses</th><th class="num">On running work</th></tr></thead>
      <tbody>${list.map((c) => {
        const it = c.item;
        return html`<tr class="click" data-action="open" data-type="item" data-id="${it.id}">
          <td><b style="font-weight:560">${it.name}</b><span class="sub">${it.no} · per ${it.unit}</span></td>
          <td>${pill(...USE_STATUS[c.status])}</td>
          <td class="num"><b>${pctTxt(c.variance)}</b></td><td class="num">${qty(c.allowance * 100, 1)}%</td>
          <td class="num">${c.excessValue > 0 ? money(c.excessValue) : '—'}</td>
          <td class="num">${qty(c.theoretical)}</td><td class="num">${qty(c.actual)}</td><td class="num">${c.general ? qty(c.general) : '—'}</td><td class="num">${c.losses ? qty(c.losses) : '—'}</td>
          <td class="num">${c.wip ? html`${qty(c.wip)}<span class="sub">≈${qty(c.wipExpected)} due by progress</span>` : '—'}</td>
        </tr>`;
      })}</tbody></table></div>
    <div class="card-body small muted">Over allowance usually means wastage, theft, or usage logged against the wrong task. Less than planned can mean usage not yet logged. Excess value is the cost of material used beyond the allowance.</div>
  </div>`;
}

/** How fast an item is used: stock that went out (issued, used in the diary, lost), per day, over the
 * last `window` days or since its first movement if that is later. null with under 14 days of history. */
export function usageRate(movements, itemId, today, window = 90) {
  const mine = movements.filter((m) => m.itemId === itemId);
  if (!mine.length) return null;
  const first = mine.reduce((a, m) => (m.date < a ? m.date : a), today);
  const from = [first, addDays(today, -window)].sort().at(-1);
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
  if (days < 14) return null;
  const out = mine.filter((m) => m.qty < 0 && m.date >= from && m.date <= today).reduce((a, m) => a - m.qty, 0);
  return out > 0 ? { perDay: out / days, days, out } : null;
}
/** Reorder level that covers the lead time with 25% to spare, rounded to the unit. */
export function suggestedReorder(perDay, leadDays, unit) {
  const raw = perDay * leadDays * 1.25;
  return ['MT', 't', 'cum', 'm³', 'brass'].includes(unit) ? Math.ceil(raw * 2) / 2 : Math.ceil(raw);
}

function itemDrawer(app, id) {
  const { db, d } = app;
  const it = d.items.get(id);
  const st = d.stock[id];
  // Newest first by date: back-dated diary entries add movements out of order.
  const moves = db.movements.filter((m) => m.itemId === id).map((m, i) => ({ m, i })).sort((a, b) => b.m.date.localeCompare(a.m.date) || b.i - a.i).slice(0, 25).map((x) => x.m);
  const best = st.vendors[0];
  const fastest = [...st.vendors].sort((a, b) => a.leadTimeDays - b.leadTimeDays)[0];
  const acts = [];
  if (app.can('inventory')) acts.push(html`<button class="btn" data-action="item-adjust" data-id="${id}">${icon('refresh')}Adjust stock</button>`, html`<button class="btn" data-action="item-edit" data-id="${id}">${icon('edit')}Edit</button>`);
  if (app.can('purchasing') && st.vendors.length) acts.push(html`<button class="btn ${st.status !== 'ok' ? 'primary' : ''}" data-action="item-reorder" data-id="${id}">${icon('purchasing')}Reorder</button>`);
  if (app.can('indent')) acts.push(html`<button class="btn" data-action="ind-for-item" data-id="${id}">${icon('inbox')}Raise indent</button>`);
  if (app.can('inventory')) acts.push(html`<button class="btn ghost danger" data-action="item-delete" data-id="${id}">${icon('trash')}Delete</button>`);

  const body = html`
    ${st.status === 'short' ? html`<div class="notice crit">${icon('alert')}<div><b>Short by ${qty(st.shortBy)} ${it.unit}</b> for tasks starting in the next 30 days, even after open orders arrive.</div></div>` : ''}
    <div class="section"><h3>Stock position</h3><dl class="kv">
      <dt>On hand</dt><dd><b>${qty(it.onHand)} ${it.unit}</b> · ${money(st.value)} at ${money(it.unitCost, { cents: true })}/${it.unit}</dd>
      <dt>Reorder level</dt><dd>${it.reorderLevel ? `${qty(it.reorderLevel)} ${it.unit}` : 'Not set'}${(() => {
        const u = usageRate(db.movements, id, d.today);
        if (!u) return '';
        const lead = best?.leadTimeDays || 7;
        const sugg = suggestedReorder(u.perDay, lead, it.unit);
        if (!sugg || Math.abs(sugg - (it.reorderLevel || 0)) < 1e-9) return '';
        return html`<span class="sub">Suggested ${qty(sugg)} ${it.unit}: uses ${qty(u.perDay)}/day (last ${u.days} days) × ${lead}-day lead time + 25% safety${app.can('inventory') ? html` · <a href="#" data-action="item-use-reorder" data-id="${id}" data-value="${sugg}">use it</a>` : ''}</span>`;
      })()}</dd>
      <dt>On order</dt><dd>${st.onOrder ? `${qty(st.onOrder)} ${it.unit}` : '—'}</dd>
      <dt>Needed (30 days)</dt><dd>${qty(st.need30)} ${it.unit}</dd>
      <dt>Needed (rest of job)</dt><dd>${qty(st.needAll)} ${it.unit}</dd>
      <dt>After all demand</dt><dd>${st.projected < 0 ? html`<span style="color:var(--critical-ink);font-weight:600">${qty(st.projected)} ${it.unit}</span> — still to buy` : `${qty(st.projected)} ${it.unit} spare`}</dd>
      <dt>Location</dt><dd>${it.location || '—'}</dd>
      <dt>HSN · GST</dt><dd>${it.hsn || '—'} · ${it.gstRate ?? 0}%</dd>
    </dl></div>
    ${(() => {
      if (it.wastagePct == null || it.wastagePct === '') return '';
      const c = consumptionCheck(db, it);
      return html`<div class="section"><h3>Consumption check · allowed ${qty(c.allowance * 100, 1)}% ${pill(...USE_STATUS[c.status])}</h3>
        <p class="small ink2" style="margin:0 0 8px">Finished work: planned ${qty(c.theoretical)} ${it.unit}, used ${qty(c.total)} ${it.unit} (${qty(c.actual)} on tasks${c.general ? `, ${qty(c.general)} general` : ''}${c.losses ? `, ${qty(c.losses)} stock losses` : ''}) → <b>${pctTxt(c.variance)}</b>${c.excessValue > 0 ? ` · ${money(c.excessValue)} beyond allowance` : ''}.</p>
        ${c.rows.length ? html`<div class="table-wrap"><table class="t compact"><thead><tr><th>Task</th><th class="num">Planned</th><th class="num">Used</th><th class="num">Variance</th></tr></thead><tbody>${c.rows.map((r) => html`<tr class="click" data-action="open" data-type="task" data-id="${r.task.id}"><td>${r.task.no} ${r.task.name}<span class="sub">${r.done ? 'Finished' : `Running · ${r.task.progress}% done`}</span></td><td class="num">${qty(r.planned)}</td><td class="num">${qty(r.used)}</td><td class="num">${r.done ? html`<span style="${r.variance > c.allowance ? 'color:var(--critical-ink);font-weight:600' : ''}">${pctTxt(r.variance)}</span>` : html`<span class="muted">in progress</span>`}</td></tr>`)}</tbody></table></div>` : ''}
      </div>`;
    })()}
    <div class="section"><h3>Upcoming demand</h3>${st.demand.length
      ? html`<div class="list">${st.demand.map((x) => html`<div class="list-item click" data-action="open" data-type="task" data-id="${x.task.id}"><span class="mono muted">${x.task.no}</span><div class="grow"><div class="title">${x.task.name}</div><div class="meta">Starts ${fmtDate(x.start)} (${relDay(x.start)})</div></div><span class="num small"><b>${qty(x.qty)}</b> ${it.unit}</span></div>`)}</div>`
      : html`<div class="muted small">No unfinished task needs this material.</div>`}</div>
    <div class="section"><h3>Vendors for this material</h3>${st.vendors.length
      ? html`<div class="table-wrap"><table class="t compact"><thead><tr><th>Vendor</th><th class="num">Price</th><th class="num">Lead time</th><th></th></tr></thead><tbody>${st.vendors.map(
          (v) => html`<tr class="click" data-action="open" data-type="vendor" data-id="${v.vendor.id}"><td>${v.vendor.name}<span class="sub">★ ${v.vendor.rating.toFixed(1)} · ${v.vendor.paymentTerms || '—'}</span></td><td class="num">${money(v.price, { cents: true })}</td><td class="num">${plural(v.leadTimeDays, 'day')}</td><td><div class="chips">${v === best && st.vendors.length > 1 ? pill('good', 'Best price', 'coins') : ''}${v === fastest && st.vendors.length > 1 && fastest.leadTimeDays < best.leadTimeDays ? pill('info', 'Fastest', 'clock') : ''}</div></td></tr>`,
        )}</tbody></table></div>`
      : html`<div class="muted small">No vendor lists this item yet. Add it to a vendor's price list.</div>`}</div>
    ${st.incoming.length ? html`<div class="section"><h3>Incoming deliveries</h3><div class="list">${st.incoming.map((x) => html`<div class="list-item click" data-action="open" data-type="po" data-id="${x.po.id}"><span class="mono muted">${x.po.no}</span><div class="grow"><div class="title">${d.vendors.get(x.po.vendorId)?.name}</div><div class="meta">Expected ${fmtDate(x.po.expectedDate)} (${relDay(x.po.expectedDate)})</div></div><span class="small">${qty(x.qty)} ${it.unit}</span>${d.poLate(x.po) ? pill('serious', 'Late', 'clock') : poPill(x.po.status)}</div>`)}</div></div>` : ''}
    <div class="section"><h3>Stock movements</h3>${moves.length
      ? html`<div class="table-wrap"><table class="t compact"><thead><tr><th>Date</th><th>Movement</th><th class="num">Qty</th></tr></thead><tbody>${moves.map((m) => html`<tr><td class="nowrap">${fmtDate(m.date)}</td><td>${m.note}<span class="sub">${app.userName(m.userId)}</span></td><td class="num" style="font-weight:600">${m.qty > 0 ? '+' : ''}${qty(m.qty)}</td></tr>`)}</tbody></table></div>`
      : html`<div class="muted small">No movements recorded.</div>`}</div>`;
  return drawerLayout(app, { eyebrow: `${it.no} · ${it.category}`, title: it.name, pills: String(stockPill(st.status)), actions: acts.join(''), body });
}

function itemForm(app, id) {
  const it = id ? app.d.items.get(id) : null;
  const cats = [...new Set(app.db.items.map((i) => i.category))].sort();
  const body = html`<div class="form">
    ${field('Material name', input('name', it?.name, { required: true, placeholder: 'e.g. Rebar 20 mm' }), { full: true })}
    ${field('Category', input('category', it?.category, { list: 'cat-list' }))}
    ${field('Unit', input('unit', it?.unit, { required: true, placeholder: 'bag, MT, cum, sqft, nos…', list: 'unit-list' }))}
    ${field('Unit cost', input('unitCost', it?.unitCost ?? '', { type: 'number', min: 0, step: 'any' }))}
    ${field('HSN code', input('hsn', it?.hsn, { placeholder: 'e.g. 2523' }))}
    ${field('GST rate (%)', input('gstRate', it?.gstRate ?? 18, { type: 'number', min: 0, max: 100, step: 'any' }), { hint: 'Copied onto new purchase orders. Check the current rate for this HSN.' })}
    ${field('Reorder level', input('reorderLevel', it?.reorderLevel ?? '', { type: 'number', min: 0, step: 'any' }), { hint: 'Flag as low stock at or below this quantity.' })}
    ${it ? '' : field('Opening stock', input('onHand', '', { type: 'number', min: 0, step: 'any' }))}
    ${field('Allowed wastage %', input('wastagePct', it?.wastagePct ?? '', { type: 'number', min: 0, max: 100, step: 'any', placeholder: 'blank = don\'t check' }), { hint: 'Checks finished work against planned use, e.g. cement 2%, steel 3%.' })}
    ${field('Storage location', input('location', it?.location, { placeholder: 'e.g. Store A' }))}
    <datalist id="cat-list">${cats.map((c) => html`<option value="${c}"></option>`)}</datalist>${unitDatalist()}
  </div>`;
  app.modal({
    title: it ? `Edit ${it.no}` : 'New inventory item',
    body: String(body),
    submitLabel: it ? 'Save changes' : 'Create item',
    onSubmit: async (form, data) => {
      if (it) await app.call('PATCH', `/items/${it.id}`, withOrig(it, data));
      else {
        const r = await app.call('POST', '/items', data);
        app.openDrawer('item', r.created, { replace: true });
      }
      app.toast(it ? 'Item saved.' : 'Item created.');
    },
  });
}

function adjustForm(app, id) {
  const it = app.d.items.get(id);
  const tasks = app.d.taskList.filter((t) => t.status !== 'done');
  const body = html`
    <p class="ink2" style="margin:0 0 12px">${it.name} — <b>${qty(it.onHand)} ${it.unit}</b> on hand.</p>
    <div class="form">
      <div class="field full"><span class="label">Movement</span><div class="radio-row">
        <label><input type="radio" name="direction" value="in" checked> Add stock (delivery without PO, return)</label>
        <label><input type="radio" name="direction" value="out"> Remove stock (issue, wastage)</label>
      </div></div>
      ${field(`Quantity (${it.unit})`, input('qty', '', { type: 'number', min: 0, step: 'any', required: true }))}
      ${field('Issued to task (optional)', select('taskId', tasks.map((t) => ({ value: t.id, label: `${t.no} ${t.name}` })), '', { placeholder: '— none —' }))}
      ${field('Note', input('note', '', { placeholder: 'e.g. Stock count correction' }), { full: true })}
    </div>`;
  app.modal({
    title: `Adjust stock · ${it.no}`,
    body: String(body),
    submitLabel: 'Record movement',
    onSubmit: async (form, data) => {
      await app.call('POST', `/items/${id}/adjust`, data);
      app.toast('Stock updated.');
    },
  });
}

function reorder(app, id) {
  const it = app.d.items.get(id);
  const st = app.d.stock[id];
  const v = st.vendors[0];
  if (!v) {
    app.toast('No vendor lists this item yet.', 'error');
    return;
  }
  const target = Math.max(st.need30 + it.reorderLevel - it.onHand - st.onOrder, st.shortBy, it.reorderLevel || 1);
  // Order whole vendor units (e.g. whole brass of sand), else half-units for bulk materials.
  const rounded = v.packUnit && v.packSize > 0
    ? Math.round(Math.ceil(target / v.packSize - 1e-9) * v.packSize * 1000) / 1000
    : ['t', 'MT', 'm³', 'cum', 'brass'].includes(it.unit) ? Math.ceil(target * 2) / 2 : Math.ceil(target);
  poForm(app, null, { vendorId: v.vendor.id, lines: [{ itemId: id, qty: rounded, unitPrice: v.price }], taskId: st.demand[0]?.task.id || '' });
}

export default {
  id: 'inventory',
  label: 'Inventory',
  icon: 'inventory',
  defaults: { tab: 'all', q: '', cat: '', view: 'stock', ltype: '', litem: '', lq: '', llimit: 60 },
  badge: (app) => {
    const n = app.db.items.filter((i) => app.d.stock[i.id].status === 'short').length;
    return n ? { n, kind: 'alert', title: 'Material shortfalls' } : null;
  },
  render,
  drawers: { item: itemDrawer },
  actions: {
    'item-new': (app) => itemForm(app, null),
    'item-edit': (app, el) => itemForm(app, el.dataset.id),
    'item-adjust': (app, el) => adjustForm(app, el.dataset.id),
    'item-reorder': (app, el) => reorder(app, el.dataset.id),
    'item-use-reorder': async (app, el) => {
      const it = app.d.items.get(el.dataset.id);
      await app.mutate('PATCH', `/items/${it.id}`, withOrig(it, { reorderLevel: Number(el.dataset.value) }), `${it.name}: reorder level set to ${el.dataset.value} ${it.unit}.`);
    },
    'item-delete': async (app, el) => {
      const it = app.d.items.get(el.dataset.id);
      if (!(await app.confirm({ title: `Delete ${it.no}?`, message: `“${it.name}” and its movement history will be removed. Vendors will no longer list it.`, confirmLabel: 'Delete item', danger: true }))) return;
      if (await app.mutate('DELETE', `/items/${it.id}`, undefined, `${it.no} deleted.`)) app.closeDrawer();
    },
  },
};
