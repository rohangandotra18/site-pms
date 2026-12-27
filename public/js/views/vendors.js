import { html, icon, pill, poPill, money, qty, fmtDate, plural, field, input, select, textarea, collectLines, emptyState, packNote, unitDatalist, withOrig } from '../ui.js';
import { drawerLayout } from '../app.js';
import { gstStateName } from '../gst.js';

const stars = (r) => `★ ${Number(r || 0).toFixed(1)}`;

function render(app) {
  const { db, d } = app;
  const u = app.ui.vendors;
  const q = (u.q || '').trim().toLowerCase();
  const list = db.vendors
    .filter((v) => !q || `${v.no} ${v.name} ${v.category} ${v.contactName} ${v.catalog.map((c) => d.items.get(c.itemId)?.name).join(' ')}`.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name));
  const multi = db.items.filter((it) => d.stock[it.id].vendors.length > 1);
  const uncovered = db.items.filter((it) => !d.stock[it.id].vendors.length);
  const totalSpend = Object.values(d.vendorStats).reduce((a, s) => a + s.spend, 0);

  return html`
    <div class="page-head">
      <div><h1>Vendors</h1><p>Who supplies each material, at what price and lead time.</p></div>
      <div class="page-actions">${app.can('vendors') ? html`<button class="btn primary" data-action="vendor-new">${icon('plus')}New vendor</button>` : ''}</div>
    </div>
    <div class="tiles">
      <div class="tile"><div class="label">${icon('vendors')}Vendors</div><div class="value">${db.vendors.length}</div><div class="foot">${[...new Set(db.vendors.map((v) => v.category))].length} categories</div></div>
      <div class="tile"><div class="label">${icon('coins')}Committed spend</div><div class="value">${money(totalSpend, { compact: true })}</div><div class="foot">placed and received orders</div></div>
      <div class="tile"><div class="label">${icon('layers')}Materials with competing quotes</div><div class="value">${multi.length}</div><div class="foot">compare below</div></div>
      <div class="tile"><div class="label">${icon('alertCircle')}Materials with no vendor</div><div class="value">${uncovered.length}</div><div class="foot">${uncovered.slice(0, 2).map((i) => i.name).join(', ') || 'Every item has a supplier'}</div></div>
    </div>
    <div class="toolbar"><label class="search">${icon('search')}<input type="search" placeholder="Search vendors or materials" value="${u.q || ''}" data-input="ui-set" data-key="vendors.q" aria-label="Search vendors"></label></div>
    <div class="card flush" style="margin-bottom:16px">${list.length
      ? html`<div class="table-wrap"><table class="t">
        <thead><tr><th>Code</th><th>Vendor</th><th>Supplies</th><th>Contact</th><th class="num">Avg lead</th><th class="num">Rating</th><th class="num">Open POs</th><th class="num">Spend</th></tr></thead>
        <tbody>${list.map((v) => {
          const s = d.vendorStats[v.id];
          return html`<tr class="click" data-action="open" data-type="vendor" data-id="${v.id}">
            <td class="mono">${v.no}</td>
            <td class="title"><b>${v.name}</b><span class="sub">${v.category}</span></td>
            <td>${v.catalog.length ? html`<div class="chips">${v.catalog.slice(0, 3).map((c) => html`<span class="pill outline">${d.items.get(c.itemId)?.name}</span>`)}${v.catalog.length > 3 ? html`<span class="pill outline">+${v.catalog.length - 3}</span>` : ''}</div>` : html`<span class="muted small">No price list</span>`}</td>
            <td class="nowrap">${v.contactName || '—'}<span class="sub">${v.phone || ''}</span></td>
            <td class="num">${s.avgLead ? `${Math.round(s.avgLead)} d` : '—'}</td>
            <td class="num">${stars(v.rating)}</td>
            <td class="num">${s.open || '—'}</td>
            <td class="num">${money(s.spend)}</td>
          </tr>`;
        })}</tbody></table></div>`
      : emptyState('No vendors found.')}</div>
    ${multi.length
      ? html`<div class="card"><div class="card-head"><h2>Price comparison</h2><span class="sub">materials offered by more than one vendor</span></div>
      <div class="card-body flush"><div class="table-wrap"><table class="t compact"><thead><tr><th>Material</th><th>Cheapest</th><th>Alternatives</th><th class="num">Spread</th></tr></thead><tbody>
      ${multi.map((it) => {
        const vs = d.stock[it.id].vendors;
        const best = vs[0];
        const spread = best.price > 0 ? ((vs[vs.length - 1].price - best.price) / best.price) * 100 : null; // a 0 price has no % spread
        return html`<tr class="click" data-action="open" data-type="item" data-id="${it.id}"><td><b style="font-weight:560">${it.name}</b><span class="sub">per ${it.unit}</span></td>
          <td>${best.vendor.name}<span class="sub">${money(best.price, { cents: true })}${best.packUnit ? ` (${packNote(best)})` : ''} · ${plural(best.leadTimeDays, 'day')}</span></td>
          <td>${vs.slice(1).map((v) => html`<div>${v.vendor.name} <span class="muted small">${money(v.price, { cents: true })}${v.packUnit ? ` (${packNote(v)})` : ''} · ${plural(v.leadTimeDays, 'day')}</span></div>`)}</td>
          <td class="num">${spread == null ? '—' : `${spread.toFixed(1)}%`}</td></tr>`;
      })}</tbody></table></div></div></div>`
      : ''}`;
}

function vendorDrawer(app, id) {
  const { d } = app;
  const v = d.vendors.get(id);
  const s = d.vendorStats[id];
  const acts = [];
  if (app.can('purchasing') && v.catalog.length) acts.push(html`<button class="btn primary" data-action="po-new" data-vendor="${id}">${icon('purchasing')}New purchase order</button>`);
  if (app.can('vendors')) acts.push(html`<button class="btn" data-action="vendor-edit" data-id="${id}">${icon('edit')}Edit vendor & prices</button>`, html`<button class="btn ghost danger" data-action="vendor-delete" data-id="${id}">${icon('trash')}Delete</button>`);
  const body = html`
    <div class="section"><h3>Contact</h3><dl class="kv">
      <dt>Contact</dt><dd>${v.contactName || '—'}</dd>
      <dt>Phone</dt><dd>${v.phone ? html`<a href="tel:${v.phone}">${v.phone}</a>` : '—'}</dd>
      <dt>Email</dt><dd>${v.email ? html`<a href="mailto:${v.email}">${v.email}</a>` : '—'}</dd>
      <dt>Address</dt><dd>${v.address || '—'}</dd>
      <dt>Payment terms</dt><dd>${v.paymentTerms || '—'}</dd>
      <dt>GSTIN</dt><dd>${v.gstin ? html`<span class="mono">${v.gstin}</span> <span class="muted">· ${gstStateName(v.gstin.slice(0, 2))}</span>` : 'Unregistered (no GST)'}</dd>
      <dt>Rating</dt><dd>${stars(v.rating)} / 5</dd>
      <dt>Spend</dt><dd>${money(s.spend)} across ${plural(s.pos.length, 'order')}</dd>
    </dl></div>
    <div class="section"><h3>Price list</h3>${v.catalog.length
      ? html`<div class="table-wrap"><table class="t compact"><thead><tr><th>Material</th><th class="num">Price</th><th class="num">Lead time</th><th></th></tr></thead><tbody>${v.catalog.map((c) => {
          const it = d.items.get(c.itemId);
          const others = d.stock[c.itemId]?.vendors || [];
          const isBest = others.length > 1 && others[0].vendor.id === id;
          return html`<tr class="click" data-action="open" data-type="item" data-id="${c.itemId}"><td>${it?.name}<span class="sub">per ${it?.unit}</span></td><td class="num">${c.packUnit ? html`${packNote(c)}<span class="sub">${money(c.price, { cents: true })}/${it?.unit} · ${qty(c.packSize, 3)} ${it?.unit} per ${c.packUnit}</span>` : money(c.price, { cents: true })}</td><td class="num">${plural(c.leadTimeDays, 'day')}</td><td>${isBest ? pill('good', 'Best price', 'coins') : others.length > 1 ? html`<span class="small muted">best ${money(others[0].price, { cents: true })}</span>` : ''}</td></tr>`;
        })}</tbody></table></div>`
      : html`<div class="muted small">No prices yet.</div>`}</div>
    <div class="section"><h3>Purchase orders</h3>${s.pos.length
      ? html`<div class="list">${[...s.pos].reverse().map((p) => html`<div class="list-item click" data-action="open" data-type="po" data-id="${p.id}"><span class="mono muted">${p.no}</span><div class="grow"><div class="title">${money(d.poTotal(p))}</div><div class="meta">${p.status === 'draft' ? 'Draft' : `Ordered ${fmtDate(p.orderDate)}`} · expected ${fmtDate(p.expectedDate)}</div></div>${poPill(p.status)}</div>`)}</div>`
      : html`<div class="muted small">No orders yet.</div>`}</div>`;
  return drawerLayout(app, { eyebrow: `${v.no} · ${v.category}`, title: v.name, actions: acts.join(''), body });
}

function catRow(app, c = {}) {
  return html`<div class="line-row cat" data-line>
    ${select('', app.db.items.map((it) => ({ value: it.id, label: `${it.no} · ${it.name} (${it.unit})` })), c.itemId || '', { placeholder: 'Choose material…', attrs: 'data-field="itemId" aria-label="Material"' })}
    <input type="number" min="0" step="any" value="${c.packUnit ? c.packPrice : c.price ?? ''}" placeholder="Price" data-field="price" aria-label="Price">
    <input type="text" value="${c.packUnit || ''}" placeholder="optional" list="unit-list" data-field="packUnit" aria-label="Vendor's unit">
    <input type="number" min="0" step="any" value="${c.packSize ?? ''}" placeholder="—" data-field="packSize" aria-label="Stock units in one vendor unit">
    <input type="number" min="0" step="1" value="${c.leadTimeDays ?? ''}" placeholder="Lead days" data-field="leadTimeDays" aria-label="Lead time in days">
    <button type="button" class="btn ghost icon" data-action="lines-remove" aria-label="Remove">${icon('x')}</button>
  </div>`;
}

export function vendorForm(app, id) {
  const v = id ? app.d.vendors.get(id) : null;
  const body = html`<div class="form">
    ${field('Vendor name', input('name', v?.name, { required: true }), { full: true })}
    ${field('Category', input('category', v?.category, { placeholder: 'e.g. Steel' }))}
    ${field('Contact person', input('contactName', v?.contactName))}
    ${field('Phone', input('phone', v?.phone, { type: 'tel' }))}
    ${field('Email', input('email', v?.email, { type: 'email' }))}
    ${field('Address', input('address', v?.address), { full: true })}
    ${field('Payment terms', input('paymentTerms', v?.paymentTerms, { placeholder: 'e.g. 30 days credit' }))}
    ${field('GSTIN', input('gstin', v?.gstin, { placeholder: '27ABCDE1234F1Z5', attrs: 'maxlength="15" style="text-transform:uppercase"' }), { hint: 'Leave blank for an unregistered vendor (no GST charged).' })}
    ${field('Rating (0–5)', input('rating', v?.rating ?? '', { type: 'number', min: 0, max: 5, step: 0.1 }))}
    <div class="field full" data-lines="catalog"><label>Price list</label>
      <div class="line-row cat line-head"><span>Material</span><span>Price</span><span>Vendor sells in</span><span>Stock units in one</span><span>Lead time (days)</span><span></span></div>
      <template>${catRow(app)}</template>
      <div class="lines lines-rows">${(v?.catalog || []).map((c) => catRow(app, c))}</div>
      <div><button type="button" class="btn sm" data-action="lines-add" data-target="catalog">${icon('plus')}Add material</button></div>
      <span class="hint">Leave "Vendor sells in" blank when the vendor prices in your stock unit. Otherwise enter the price per vendor unit — e.g. sand stocked in cum but sold by the brass: sells in <b>brass</b>, <b>2.832</b> cum in one, price per brass. Orders and stock stay in your unit.</span>${unitDatalist()}
    </div>
  </div>`;
  app.modal({
    title: v ? `Edit ${v.name}` : 'New vendor',
    wide: true,
    body: String(body),
    submitLabel: v ? 'Save changes' : 'Create vendor',
    onSubmit: async (form, data) => {
      const catalog = collectLines(form, 'catalog')
        .filter((c) => c.itemId)
        .map((c) => (c.packUnit.trim() ? { itemId: c.itemId, leadTimeDays: c.leadTimeDays, packUnit: c.packUnit, packSize: c.packSize, packPrice: c.price } : { itemId: c.itemId, leadTimeDays: c.leadTimeDays, price: c.price }));
      const payload = { ...data, catalog };
      if (v) await app.call('PATCH', `/vendors/${v.id}`, withOrig(v, payload));
      else {
        const r = await app.call('POST', '/vendors', payload);
        app.openDrawer('vendor', r.created, { replace: true });
      }
      app.toast(v ? 'Vendor saved.' : 'Vendor created.');
    },
  });
}

export default {
  id: 'vendors',
  label: 'Vendors',
  icon: 'vendors',
  defaults: { q: '' },
  render,
  drawers: { vendor: vendorDrawer },
  actions: {
    'vendor-new': (app) => vendorForm(app, null),
    'vendor-edit': (app, el) => vendorForm(app, el.dataset.id),
    'vendor-delete': async (app, el) => {
      const v = app.d.vendors.get(el.dataset.id);
      if (!(await app.confirm({ title: `Delete ${v.name}?`, message: 'The vendor and their price list will be removed.', confirmLabel: 'Delete vendor', danger: true }))) return;
      if (await app.mutate('DELETE', `/vendors/${v.id}`, undefined, `${v.name} deleted.`)) app.closeDrawer();
    },
  },
};
