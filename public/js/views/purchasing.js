import { html, raw, esc, icon, pill, poPill, money, qty, fmtDate, relDay, plural, field, input, select, textarea, collectLines, meter, emptyState, packQty, withOrig, timeAgo, fmtDateTime } from '../ui.js';
import { linkify } from '../links.js';
import { drawerLayout } from '../app.js';
import { addDays } from '../schedule.js';
import { poTax, gstStateName } from '../gst.js';
import { photoSection } from '../photos.js';
import { t as tr } from '../i18n.js';
import { vendorForm } from './vendors.js';

const TABS = [
  ['open', 'Open'],
  ['draft', 'Drafts'],
  ['pending_approval', 'Awaiting approval'],
  ['ordered', 'Awaiting delivery'],
  ['received', 'Received'],
  ['cancelled', 'Cancelled'],
  ['all', 'All'],
];
const inTab = (tab, p) => {
  switch (tab) {
    case 'open':
      return ['draft', 'pending_approval', 'approved', 'ordered', 'partially_received'].includes(p.status);
    case 'pending_approval':
      return ['pending_approval', 'approved'].includes(p.status);
    case 'ordered':
      return ['ordered', 'partially_received'].includes(p.status);
    case 'all':
      return true;
    default:
      return p.status === tab;
  }
};

function itemsSummary(app, po) {
  const names = po.lines.map((l) => app.d.items.get(l.itemId)?.name || 'Item');
  return names.length <= 2 ? names.join(', ') : `${names.slice(0, 2).join(', ')} +${names.length - 2} more`;
}

function receivedPct(po) {
  const total = po.lines.reduce((a, l) => a + l.qty * l.unitPrice, 0);
  const got = po.lines.reduce((a, l) => a + l.receivedQty * l.unitPrice, 0);
  return total ? (got / total) * 100 : 0;
}

function render(app) {
  const { db, d } = app;
  const u = app.ui.purchasing;
  const q = (u.q || '').trim().toLowerCase();
  const rows = db.purchaseOrders
    .filter((p) => inTab(u.tab, p))
    .filter((p) => !q || `${p.no} ${d.vendors.get(p.vendorId)?.name} ${itemsSummary(app, p)}`.toLowerCase().includes(q))
    .sort((a, b) => b.no.localeCompare(a.no, undefined, { numeric: true }));
  const open = db.purchaseOrders.filter((p) => ['ordered', 'partially_received'].includes(p.status));
  // Still to come, incl. GST (like every other total): the order total less what has been received.
  const openValue = open.reduce((a, p) => a + d.poTotal(p) - d.poReceivedValue(p), 0);
  const weekEnd = addDays(d.today, 7);
  const dueWeek = open.filter((p) => p.expectedDate >= d.today && p.expectedDate <= weekEnd);
  const late = open.filter(d.poLate);
  const drafts = db.purchaseOrders.filter((p) => p.status === 'draft');
  const waiting = db.purchaseOrders.filter((p) => p.status === 'pending_approval');

  return html`
    <div class="page-head">
      <div><h1>Purchase orders</h1><p>Order materials from vendors. Receiving a delivery adds it to inventory automatically.</p></div>
      <div class="page-actions">${app.can('purchasing') ? html`<button class="btn primary" data-action="po-new">${icon('plus')}New purchase order</button>` : ''}</div>
    </div>
    <div class="tiles">
      <div class="tile"><div class="label">${icon('truck')}Awaiting delivery</div><div class="value">${money(openValue, { compact: true })}</div><div class="foot">${plural(open.length, 'order')} placed with vendors</div></div>
      <div class="tile"><div class="label">${icon('calendar')}Due this week</div><div class="value">${dueWeek.length}</div><div class="foot">${dueWeek.map((p) => p.no).join(', ') || 'No deliveries due'}</div></div>
      <div class="tile"><div class="label">${icon('clock')}Late deliveries</div><div class="value">${late.length}</div><div class="foot">${late.length ? raw(String(pill('serious', 'Chase vendors', 'clock'))) : 'Everything on time'}</div></div>
      <div class="tile"><div class="label">${icon('edit')}Drafts</div><div class="value">${drafts.length}</div><div class="foot">${money(drafts.reduce((a, p) => a + d.poTotal(p), 0))} not yet ordered</div></div>
      <div class="tile clickable" data-action="ui-set" data-key="purchasing.tab" data-value="pending_approval" tabindex="0" role="button"><div class="label">${icon('coins')}Awaiting approval</div><div class="value">${waiting.length}</div><div class="foot">${d.approvalLimit ? `Orders above ${money(d.approvalLimit)} need a manager's approval` : 'Approval is switched off (Admin → Project)'}</div></div>
    </div>
    <div class="toolbar">
      <div class="seg">${TABS.map(([k, l]) => html`<button class="${u.tab === k ? 'on' : ''}" data-action="ui-set" data-key="purchasing.tab" data-value="${k}">${l} <span class="count">${db.purchaseOrders.filter((p) => inTab(k, p)).length}</span></button>`)}</div>
      <label class="search">${icon('search')}<input type="search" placeholder="Search orders, vendors, items" value="${u.q || ''}" data-input="ui-set" data-key="purchasing.q" aria-label="Search orders"></label>
    </div>
    <div class="card flush">${rows.length
      ? html`<div class="table-wrap"><table class="t">
        <thead><tr><th>PO</th><th>Vendor</th><th>Items</th><th>Ordered</th><th>Expected</th><th class="num">Total</th><th>Received</th><th>Status</th></tr></thead>
        <tbody>${rows.map((p) => {
          const t = p.taskId && d.tasks.get(p.taskId);
          return html`<tr class="click" data-action="open" data-type="po" data-id="${p.id}">
            <td class="mono">${p.no}</td>
            <td class="title"><b>${d.vendors.get(p.vendorId)?.name}</b>${t || p.indentId ? html`<span class="sub">${[p.indentId ? (app.db.indents || []).find((x) => x.id === p.indentId)?.no : '', t ? `for ${t.no} ${t.name}` : ''].filter(Boolean).join(' · ')}</span>` : ''}</td>
            <td>${itemsSummary(app, p)}</td>
            <td class="nowrap">${['draft', 'pending_approval', 'approved'].includes(p.status) ? html`<span class="muted">—</span>` : fmtDate(p.orderDate)}</td>
            <td class="nowrap">${fmtDate(p.expectedDate)}${['ordered', 'partially_received'].includes(p.status) ? html`<span class="sub">${relDay(p.expectedDate)}</span>` : ''}</td>
            <td class="num">${money(d.poTotal(p))}</td>
            <td style="min-width:110px">${['draft', 'pending_approval', 'approved', 'cancelled'].includes(p.status) ? html`<span class="muted">—</span>` : html`<div class="progress-cell">${meter(receivedPct(p), { cls: receivedPct(p) >= 100 ? 'good thin' : 'thin' })}<span class="pct">${Math.round(receivedPct(p))}%</span></div>`}</td>
            <td><div class="chips">${poPill(p.status)}${d.poLate(p) ? pill('serious', 'Late', 'clock') : ''}</div></td>
          </tr>`;
        })}</tbody></table></div>`
      : emptyState('No purchase orders here.')}</div>`;
}

function poDrawer(app, id) {
  const { d } = app;
  const p = d.pos.get(id);
  const v = d.vendors.get(p.vendorId);
  const t = p.taskId && d.tasks.get(p.taskId);
  const can = app.can('purchasing');
  const manager = app.can('manage');
  const overLimit = d.poNeedsApproval(p);
  const acts = [];
  if (manager && p.status === 'pending_approval') {
    acts.push(html`<button class="btn primary" data-action="po-approve" data-id="${id}">${icon('check')}Approve</button>`, html`<button class="btn" data-action="po-reject" data-id="${id}">Send back</button>`);
  }
  if (can) {
    if (p.status === 'draft') {
      if (overLimit && !manager) acts.push(html`<button class="btn primary" data-action="po-submit" data-id="${id}">${icon('send')}Send for approval</button>`);
      else acts.push(html`<button class="btn primary" data-action="po-place" data-id="${id}">${icon('truck')}Place order</button>`);
      acts.push(html`<button class="btn" data-action="po-edit" data-id="${id}">${icon('edit')}Edit</button>`, html`<button class="btn ghost danger" data-action="po-delete" data-id="${id}">${icon('trash')}Delete</button>`);
    }
    if (p.status === 'approved') acts.push(html`<button class="btn primary" data-action="po-place" data-id="${id}">${icon('truck')}Place order</button>`);
    if (['pending_approval', 'approved'].includes(p.status) && (!manager || d.poRequester(p) === app.user?.id || p.status === 'approved')) acts.push(html`<button class="btn" data-action="po-withdraw" data-id="${id}">${icon('arrowLeft')}Back to draft</button>`);
    if (['ordered', 'pending_approval', 'approved'].includes(p.status) && p.lines.every((l) => !l.receivedQty)) acts.push(html`<button class="btn ghost" data-action="po-cancel" data-id="${id}">${icon('x')}Cancel order</button>`);
  }
  // Receiving is its own permission, so the store can do the goods receipt without raising orders.
  if (['ordered', 'partially_received'].includes(p.status) && app.can('receive')) acts.unshift(html`<button class="btn primary" data-action="po-receive" data-id="${id}">${icon('download')}${tr('Receive delivery')}</button>`);
  if (manager && !['received', 'cancelled'].includes(p.status)) acts.push(html`<button class="btn" data-action="ai-new" data-ref-type="purchaseOrders" data-ref-id="${id}">${icon('checkCircle')}Action item</button>`);
  const EVENT = { submitted: 'sent it for approval', approved: 'approved it', rejected: 'sent it back', withdrawn: 'took it back to draft', placed: 'placed it with the vendor', cancelled: 'cancelled it' };
  const trail = (p.approvals || []).filter((e) => e.action !== 'placed' || (p.approvals || []).some((x) => x.action === 'submitted'));
  const vendorCat = d.vendors.get(p.vendorId)?.catalog || [];
  const cat = (l) => vendorCat.find((c) => c.itemId === l.itemId);
  const tx = d.poTax(p);
  const lines = p.lines.map((l) => {
    const it = d.items.get(l.itemId);
    return html`<tr class="click" data-action="open" data-type="item" data-id="${l.itemId}"><td>${it?.name || 'Item'}<span class="sub">${it?.no}</span></td><td class="num">${qty(l.qty)} ${it?.unit}${packQty(cat(l), l.qty) ? html`<span class="sub">${packQty(cat(l), l.qty)}</span>` : ''}</td><td class="num">${qty(l.receivedQty)}</td><td class="num">${money(l.unitPrice, { cents: true })}</td><td class="num">${tx.registered ? `${l.gstRate ?? 0}%` : '—'}</td><td class="num">${money(l.qty * l.unitPrice)}</td></tr>`;
  });
  const sumRow = (label, val, strong = false) => html`<tr><td colspan="5" style="text-align:right;${strong ? 'font-weight:650' : ''}">${label}</td><td class="num" style="${strong ? 'font-weight:650' : ''}">${money(val, { cents: !strong })}</td></tr>`;
  const taxRows = !tx.registered
    ? html`<tr><td colspan="6" class="small muted" style="text-align:right">Vendor has no GSTIN — no GST charged.</td></tr>`
    : tx.interstate
      ? sumRow(`IGST (${gstStateName(tx.vendorState)} → site)`, tx.igst)
      : html`${sumRow('CGST', tx.cgst)}${sumRow('SGST', tx.sgst)}`;
  const approvalNotice = p.status === 'pending_approval'
    ? html`<div class="notice warn">${icon('clock')}<div><b>Waiting for a manager's approval.</b> ${money(d.poTotal(p))} is above the ${money(d.approvalLimit)} limit. Sent by ${app.userName(d.poRequester(p))}.${manager ? ' Approve it, or send it back with a reason.' : ' Managers have been notified.'}</div></div>`
    : p.status === 'approved'
      ? html`<div class="notice info">${icon('checkCircle')}<div><b>Approved.</b> Place it with the vendor when ready.</div></div>`
      : p.status === 'draft' && (p.approvals || []).at(-1)?.action === 'rejected'
        ? html`<div class="notice crit">${icon('alertCircle')}<div><b>Sent back by ${app.userName(p.approvals.at(-1).by)}:</b> ${p.approvals.at(-1).note}</div></div>`
        : p.status === 'draft' && overLimit
          ? html`<div class="notice">${icon('info')}<div>This order comes to more than ${money(d.approvalLimit)}, so ${manager ? 'placing it records your approval.' : 'a manager has to approve it before it can be placed.'}</div></div>`
          : '';
  const body = html`
    ${approvalNotice}
    ${d.poLate(p) ? html`<div class="notice warn">${icon('clock')}<div><b>Delivery is late.</b> Expected ${fmtDate(p.expectedDate)} (${relDay(p.expectedDate)}). Contact ${v?.contactName || 'the vendor'}${v?.phone ? ` on ${v.phone}` : ''}.</div></div>` : ''}
    <div class="section"><h3>Order</h3><dl class="kv">
      <dt>Vendor</dt><dd><a href="#" data-action="open" data-type="vendor" data-id="${v?.id}">${v?.name}</a>${v?.paymentTerms ? html` <span class="muted">· ${v.paymentTerms}</span>` : ''}</dd>
      <dt>Order date</dt><dd>${['draft', 'pending_approval', 'approved'].includes(p.status) ? 'Not placed yet' : fmtDate(p.orderDate, { year: true })}</dd>
      <dt>Expected</dt><dd>${fmtDate(p.expectedDate, { year: true })}${['ordered', 'partially_received'].includes(p.status) ? ` (${relDay(p.expectedDate)})` : ''}</dd>
      ${p.receivedDate ? html`<dt>Received</dt><dd>${fmtDate(p.receivedDate, { year: true })}</dd>` : ''}
      ${p.indentId ? html`<dt>Indent</dt><dd><a href="#" data-action="open" data-type="indent" data-id="${p.indentId}">${(app.db.indents || []).find((x) => x.id === p.indentId)?.no || 'Indent'}</a> <span class="muted">· raised by ${app.userName((app.db.indents || []).find((x) => x.id === p.indentId)?.requestedBy)}</span></dd>` : ''}
      <dt>For task</dt><dd>${t ? html`<a href="#" data-action="open" data-type="task" data-id="${t.id}">${t.no} ${t.name}</a>` : '—'}</dd>
      <dt>Raised by</dt><dd>${p.createdBy ? app.userName(p.createdBy) : '—'}</dd>
    </dl></div>
    <div class="section"><h3>Lines</h3><div class="table-wrap"><table class="t compact"><thead><tr><th>Item</th><th class="num">Ordered</th><th class="num">Received</th><th class="num">Unit price</th><th class="num">GST</th><th class="num">Amount</th></tr></thead>
      <tbody>${lines}${sumRow('Taxable value', tx.taxable)}${taxRows}${sumRow('Total', tx.total, true)}</tbody></table></div></div>
    ${p.notes ? html`<div class="section"><h3>Notes</h3><div class="notes-text" style="white-space:pre-wrap">${linkify(p.notes)}</div></div>` : ''}
    ${trail.length ? html`<div class="section"><h3>Approval trail</h3><div class="list">${trail.map((e) => html`<div class="activity-item"><span class="avatar">${(app.userName(e.by) || '?').split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase()}</span><div><b>${app.userName(e.by)}</b> ${EVENT[e.action] || e.action}${e.note ? html` — “${e.note}”` : ''}<div class="when" title="${fmtDateTime(e.at)}">${timeAgo(e.at)}</div></div></div>`)}</div></div>` : ''}
    ${(p.receipts || []).length ? html`<div class="section"><h3>Goods received notes (${p.receipts.length})</h3><div class="list">${[...p.receipts].reverse().map((g) => html`<div class="list-item">
      <span class="mono muted">${g.no}</span>
      <div class="grow"><div class="title">${fmtDate(g.date)} · challan ${g.challanNo} · ${g.vehicleNo}</div>
        <div class="meta">${g.lines.map((l) => `${qty(l.qty)} ${d.items.get(l.itemId)?.unit || ''} ${d.items.get(l.itemId)?.name || ''}`).join(', ') || 'Nothing accepted'}${(g.rejected || []).length ? ` · rejected: ${g.rejected.map((l) => `${qty(l.qty)} ${d.items.get(l.itemId)?.unit || ''}${l.reason ? ` (${l.reason})` : ''}`).join(', ')}` : ''}${g.ewayBill ? ` · e-way ${g.ewayBill}` : ''} · ${app.userName(g.receivedBy)}</div></div>
      <button type="button" class="btn sm ghost" data-action="grn-print" data-po="${p.id}" data-id="${g.id}">${icon('download')}Print</button>
    </div>`)}</div></div>` : ''}
    ${['draft', 'pending_approval', 'approved'].includes(p.status) ? '' : photoSection(app, 'purchaseOrders', p.id, { title: 'Delivery photos', canAdd: app.can('purchasing') || app.can('inventory'), hint: 'Photograph the challan, the truck number and the material as it arrives.' })}`;
  return drawerLayout(app, { eyebrow: p.no, title: v?.name || 'Purchase order', pills: [poPill(p.status), d.poLate(p) ? pill('serious', 'Late', 'clock') : ''].join(''), actions: acts.join(''), body });
}

function lineRow(app, l = {}) {
  return html`<div class="line-row po" data-line>
    ${select('', app.db.items.map((it) => ({ value: it.id, label: `${it.no} · ${it.name} (${it.unit})` })), l.itemId || '', { placeholder: 'Choose item…', attrs: 'data-field="itemId" data-change="po-line-item" aria-label="Item"' })}
    <input type="number" min="0" step="any" value="${l.qty ?? ''}" placeholder="Qty" data-field="qty" aria-label="Quantity">
    <input type="number" min="0" step="any" value="${l.unitPrice ?? ''}" placeholder="Unit price" data-field="unitPrice" aria-label="Unit price">
    <span class="amt" data-amt></span>
    <button type="button" class="btn ghost icon" data-action="lines-remove" aria-label="Remove line">${icon('x')}</button>
  </div>`;
}

/** A purchase order needs a vendor: say so (and offer to add one) instead of showing an empty list. */
export function noVendors(app) {
  const canAdd = app.can('vendors');
  app.modal({
    title: 'Add a vendor first',
    body: String(html`<p style="margin-top:0">This project has no vendors yet, so there is no one to order from.</p><p class="ink2">${canAdd ? 'Add the vendor (name, GSTIN, and the items they supply with prices). Then make the purchase order.' : 'Ask procurement or an administrator to add the vendor under Materials → Vendors.'}</p>`),
    submitLabel: canAdd ? 'Add vendor' : 'OK',
    onSubmit: () => {
      if (canAdd) setTimeout(() => vendorForm(app, null), 0);
    },
  });
}

/** preset: { vendorId, lines, taskId } when reordering from inventory. */
export function poForm(app, id, preset = {}) {
  const { d } = app;
  if (!app.db.vendors.length) return noVendors(app);
  const p = id ? d.pos.get(id) : null;
  const vendorId = p?.vendorId || preset.vendorId || '';
  const lines = p?.lines || preset.lines || [{}];
  const orderDate = p?.orderDate || d.today;
  const linkedTask = p?.taskId || preset.taskId || '';
  const body = html`<div class="form">
    ${field('Vendor', select('vendorId', app.db.vendors.map((v) => ({ value: v.id, label: `${v.name} — ${v.category}` })), vendorId, { required: true, placeholder: 'Choose vendor…', attrs: 'data-change="po-vendor"' }), { full: true })}
    <div class="field full" data-lines="po"><label>Items</label>
      <div class="line-row po line-head"><span>Item</span><span>Quantity</span><span>Unit price</span><span style="text-align:right">Amount</span><span></span></div>
      <template>${lineRow(app)}</template>
      <div class="lines lines-rows">${lines.map((l) => lineRow(app, l))}</div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px"><button type="button" class="btn sm" data-action="lines-add" data-target="po">${icon('plus')}Add line</button><span>Total <b data-po-total>—</b></span></div>
      <span class="hint" data-vendor-hint></span>
      <span class="hint" data-approval-hint style="color:var(--serious-ink, inherit)"></span>
    </div>
    ${field('Order date', input('orderDate', orderDate, { type: 'date' }))}
    ${field('Expected delivery', input('expectedDate', p?.expectedDate || '', { type: 'date', attrs: 'data-expected' }), { hint: 'Filled from the vendor lead time — change if agreed otherwise.' })}
    ${field('For task (optional)', select('taskId', d.taskList.filter((t) => t.status !== 'done' || t.id === linkedTask).map((t) => ({ value: t.id, label: `${t.no} ${t.name}` })), linkedTask, { placeholder: '— none —' }), { full: true })}
    ${field('Notes for the vendor', textarea('notes', p?.notes, { rows: 2 }), { full: true })}
  </div>`;

  const recalc = (form) => {
    const vendor = d.vendors.get(form.querySelector('[name=vendorId]').value);
    let total = 0;
    let maxLead = 0;
    const missing = [];
    const packs = [];
    form.querySelectorAll('[data-lines="po"] .lines-rows [data-line]').forEach((row) => {
      const itemId = row.querySelector('[data-field=itemId]').value;
      const q = Number(row.querySelector('[data-field=qty]').value) || 0;
      const price = Number(row.querySelector('[data-field=unitPrice]').value) || 0;
      total += q * price;
      row.querySelector('[data-amt]').textContent = q && price ? money(q * price) : '';
      const cat = vendor?.catalog.find((c) => c.itemId === itemId);
      if (cat) maxLead = Math.max(maxLead, cat.leadTimeDays);
      if (cat && q && packQty(cat, q)) packs.push(`${qty(q)} ${d.items.get(itemId)?.unit} = ${packQty(cat, q)}`);
      else if (itemId && vendor) missing.push(d.items.get(itemId)?.name);
    });
    // GST on the draft lines (rates from each item), split as CGST/SGST or IGST.
    const draft = { lines: [...form.querySelectorAll('[data-lines="po"] .lines-rows [data-line]')].map((row) => {
      const it = d.items.get(row.querySelector('[data-field=itemId]').value);
      return { qty: Number(row.querySelector('[data-field=qty]').value) || 0, unitPrice: Number(row.querySelector('[data-field=unitPrice]').value) || 0, gstRate: it?.gstRate ?? 0 };
    }) };
    const tx = poTax(draft, vendor, app.db.project);
    const needs = d.approvalLimit > 0 && tx.total > d.approvalLimit + 0.005 && !app.can('manage');
    form.querySelector('[data-po-total]').textContent = `${money(tx.total, { cents: true })}${tx.gst ? ` incl. ${tx.interstate ? 'IGST' : 'CGST + SGST'} ${money(tx.gst, { cents: true })}` : ''}`;
    const approvalHint = form.querySelector('[data-approval-hint]');
    if (approvalHint) approvalHint.textContent = needs ? `Above ${money(d.approvalLimit)}: it will be sent to a manager for approval instead of straight to the vendor.` : '';
    const submit = form.querySelector('button[type=submit][value=primary]');
    if (submit && !p) submit.textContent = needs ? 'Send for approval' : 'Place order';
    const hint = form.querySelector('[data-vendor-hint]');
    hint.textContent = vendor ? `${vendor.name}: lead time ${maxLead || '—'} days${packs.length ? ` · ${packs.join(', ')}` : ''}${missing.length ? ` · not on their price list: ${missing.join(', ')}` : ''}` : '';
    const exp = form.querySelector('[data-expected]');
    if (vendor && !exp.dataset.touched) exp.value = addDays(form.querySelector('[name=orderDate]').value || d.today, maxLead || 7);
  };

  app.modal({
    title: p ? `Edit ${p.no}` : 'New purchase order',
    wide: true,
    body: String(body),
    submitLabel: p ? 'Save draft' : 'Place order',
    extraButtons: p ? '' : String(html`<button type="submit" class="btn left" value="draft">Save as draft</button>`),
    onMount: (form) => {
      const exp = form.querySelector('[data-expected]');
      if (p) exp.dataset.touched = '1';
      exp.addEventListener('input', () => (exp.dataset.touched = '1'));
      form.addEventListener('input', () => recalc(form));
      form.addEventListener('change', () => setTimeout(() => recalc(form)));
      form.addEventListener('click', () => setTimeout(() => recalc(form)));
      form.recalc = () => recalc(form);
      recalc(form);
    },
    onSubmit: async (form, data, submitter) => {
      const payload = {
        vendorId: data.vendorId,
        orderDate: data.orderDate,
        expectedDate: data.expectedDate,
        taskId: data.taskId || null,
        notes: data.notes,
        lines: collectLines(form, 'po').filter((l) => l.itemId),
      };
      if (p) {
        await app.call('PATCH', `/purchaseOrders/${p.id}`, withOrig(p, payload));
        app.toast(`${p.no} saved.`);
      } else {
        payload.status = submitter === 'draft' ? 'draft' : 'ordered';
        const r = await app.call('POST', '/purchaseOrders', payload);
        const made = app.d.pos.get(r.created);
        app.toast(made?.status === 'draft' ? 'Draft saved.' : made?.status === 'pending_approval' ? `${made.no} sent to a manager for approval.` : 'Order placed.');
        app.openDrawer('po', r.created, { replace: true });
      }
    },
  });
}

function receiveForm(app, id) {
  const { d, db } = app;
  const p = d.pos.get(id);
  const v = d.vendors.get(p.vendorId);
  const open = p.lines.filter((l) => l.qty - l.receivedQty > 0);
  const threshold = db.project.ewayThreshold ?? 50000;
  const body = html`<div class="form">
    ${field(tr('Challan / invoice no.'), input('challanNo', '', { required: true, placeholder: tr('As printed on the delivery challan') }))}
    ${field(tr('Challan date'), input('challanDate', d.today, { type: 'date', max: d.today }))}
    ${field(tr('Vehicle no.'), input('vehicleNo', '', { required: true, placeholder: 'MH12AB1234 (or HAND)', attrs: 'style="text-transform:uppercase" autocapitalize="characters"' }))}
    ${field(tr('E-way bill no.'), input('ewayBill', '', { placeholder: '12 digits', attrs: 'inputmode="numeric" data-eway' }), { hint: '' })}
    <div class="field full"><label>${tr("Quantities — accepted goes into stock; rejected (short, damaged, wrong grade) doesn't")}</label>
      <div class="table-wrap"><table class="t compact"><thead><tr><th>${tr('Item')}</th><th class="num">${tr('Still due')}</th><th style="width:110px">${tr('Accepted')}</th><th style="width:100px">${tr('Rejected')}</th><th>${tr('Reason')}</th></tr></thead>
      <tbody>${open.map((l) => {
        const it = d.items.get(l.itemId);
        const left = Math.round((l.qty - l.receivedQty) * 1000) / 1000;
        return html`<tr><td>${it?.name}<span class="sub">${it?.no}</span></td><td class="num">${qty(left)} ${it?.unit}</td>
          <td><input type="number" min="0" max="${left}" step="any" name="rcv-${l.itemId}" value="${left}" style="width:100%" data-rcv-price="${l.unitPrice * (1 + (l.gstRate || 0) / 100)}" aria-label="Accepted ${it?.name}"></td>
          <td><input type="number" min="0" step="any" name="rej-${l.itemId}" placeholder="0" style="width:100%" aria-label="Rejected ${it?.name}"></td>
          <td><input type="text" name="why-${l.itemId}" placeholder="e.g. 6 bags torn" style="width:100%" aria-label="Reason ${it?.name}"></td></tr>`;
      })}</tbody></table></div>
      <span class="hint" data-eway-hint></span>
    </div>
    ${field(tr('Note'), input('note', '', { placeholder: 'e.g. Unloaded at block yard; checked by storekeeper' }), { full: true })}
  </div>`;
  app.modal({
    title: `${tr('Goods received')} · ${p.no} · ${v?.name || ''}`,
    wide: true,
    body: String(body),
    submitLabel: tr('Record GRN & add to stock'),
    onMount: (form) => {
      const update = () => {
        const value = [...form.querySelectorAll('[data-rcv-price]')].reduce((a, el) => a + (Number(el.value) || 0) * Number(el.dataset.rcvPrice), 0);
        const hint = form.querySelector('[data-eway-hint]');
        hint.textContent = `${tr('Value accepted incl. GST: {v}', { v: money(value) })}${threshold && value > threshold ? ` — ${tr('above {t}, so this load should carry an e-way bill.', { t: money(threshold) })}` : ''}`;
        form.querySelector('[data-eway]').placeholder = threshold && value > threshold ? 'Needed for this load' : '12 digits';
      };
      form.addEventListener('input', update);
      update();
    },
    onSubmit: async (form, data) => {
      const lines = open.map((l) => ({ itemId: l.itemId, qty: Number(data[`rcv-${l.itemId}`]) || 0, rejected: Number(data[`rej-${l.itemId}`]) || 0, reason: data[`why-${l.itemId}`] || '' }));
      const r = await app.call('POST', `/purchaseOrders/${id}/receive`, { ...data, lines });
      if (r.queued) return;
      const grn = app.d.pos.get(id)?.receipts?.find((g) => g.id === r.created);
      app.toast(`${grn?.no || 'GRN'} recorded — inventory updated.`);
    },
  });
}

/** Printable goods received note, for signatures and the vendor's bill file. */
function printGrn(app, poId, grnId) {
  const { d, db } = app;
  const p = d.pos.get(poId);
  const g = (p.receipts || []).find((x) => x.id === grnId);
  const v = d.vendors.get(p.vendorId);
  // Print from a hidden frame: works where pop-ups are blocked (most phones).
  document.querySelector('iframe[data-print]')?.remove();
  const frame = document.createElement('iframe');
  frame.dataset.print = g.no;
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  document.body.appendChild(frame);
  const w = frame.contentWindow;
  const row = (l, rej) => {
    const it = d.items.get(l.itemId);
    return `<tr><td>${esc(it?.no || '')}</td><td>${esc(it?.name || '')}</td><td>${esc(it?.hsn || '')}</td><td class="n">${qty(l.qty)} ${esc(it?.unit || '')}</td><td>${rej ? `Rejected${l.reason ? ` — ${esc(l.reason)}` : ''}` : 'Accepted'}</td></tr>`;
  };
  w.document.write(`<!doctype html><meta charset="utf-8"><title>${esc(g.no)}</title><style>body{font:13px system-ui,sans-serif;margin:32px;color:#111}h1{font-size:20px;margin:0}table{width:100%;border-collapse:collapse;margin-top:14px}td,th{border:1px solid #999;padding:6px 8px;text-align:left}.n{text-align:right}.kv td{border:none;padding:2px 12px 2px 0}.sig{display:flex;justify-content:space-between;margin-top:56px}.sig div{border-top:1px solid #555;width:28%;padding-top:4px}@media print{button{display:none}}</style>
    <h1>Goods Received Note ${esc(g.no)}</h1><div>${esc(db.project.name)} · ${esc(db.project.location || '')}</div>
    <table class="kv"><tr><td>Date</td><td><b>${fmtDate(g.date, { year: true })}</b></td><td>Purchase order</td><td><b>${esc(p.no)}</b></td></tr>
    <tr><td>Vendor</td><td><b>${esc(v?.name || '')}</b></td><td>GSTIN</td><td>${esc(v?.gstin || 'Unregistered')}</td></tr>
    <tr><td>Challan / invoice</td><td><b>${esc(g.challanNo)}</b>${g.challanDate ? ` · ${fmtDate(g.challanDate, { year: true })}` : ''}</td><td>Vehicle</td><td><b>${esc(g.vehicleNo)}</b></td></tr>
    <tr><td>E-way bill</td><td>${esc(g.ewayBill || '—')}</td><td>Received by</td><td>${esc(app.userName(g.receivedBy))}</td></tr></table>
    <table><thead><tr><th>Code</th><th>Material</th><th>HSN</th><th class="n">Quantity</th><th>Status</th></tr></thead><tbody>${g.lines.map((l) => row(l, false)).join('')}${(g.rejected || []).map((l) => row(l, true)).join('')}</tbody></table>
    ${g.note ? `<p>Note: ${esc(g.note)}</p>` : ''}
    <div class="sig"><div>Storekeeper</div><div>Site engineer</div><div>Driver / vendor representative</div></div>`);
  w.document.close();
  setTimeout(() => w.print(), 100);
}

export default {
  id: 'purchasing',
  label: 'Purchase orders',
  icon: 'purchasing',
  defaults: { tab: 'open', q: '' },
  badge: (app) => {
    const n = app.db.purchaseOrders.filter(app.d.poLate).length;
    return n ? { n, kind: 'alert', title: 'Late deliveries' } : null;
  },
  render,
  drawers: { po: poDrawer },
  actions: {
    'po-new': (app, el) => poForm(app, null, el.dataset.vendor ? { vendorId: el.dataset.vendor } : {}),
    'po-edit': (app, el) => poForm(app, el.dataset.id),
    'po-receive': (app, el) => receiveForm(app, el.dataset.id),
    'grn-print': (app, el) => printGrn(app, el.dataset.po, el.dataset.id),
    'po-vendor': () => {},
    'po-line-item': (app, el) => {
      const form = el.closest('form');
      const vendor = app.d.vendors.get(form.querySelector('[name=vendorId]').value);
      const cat = vendor?.catalog.find((c) => c.itemId === el.value);
      const price = el.closest('[data-line]').querySelector('[data-field=unitPrice]');
      if (cat) price.value = cat.price;
      else if (!price.value) price.value = app.d.items.get(el.value)?.unitCost ?? '';
    },
    'po-place': async (app, el) => {
      const p = app.d.pos.get(el.dataset.id);
      const selfApprove = p.status === 'draft' && app.d.poNeedsApproval(p);
      if (!(await app.confirm({ title: `Place ${p.no}?`, message: `Send the order to ${app.d.vendors.get(p.vendorId)?.name} for ${money(app.d.poTotal(p))}. It can't be edited afterwards.${selfApprove ? ` It is above the ${money(app.d.approvalLimit)} approval limit, so this also records your approval.` : ''}`, confirmLabel: 'Place order' }))) return;
      await app.mutate('POST', `/purchaseOrders/${p.id}/status`, { status: 'ordered' }, `${p.no} placed.`);
    },
    'po-submit': async (app, el) => {
      const p = app.d.pos.get(el.dataset.id);
      app.modal({
        title: `Send ${p.no} for approval`,
        body: String(html`<p class="ink2" style="margin-top:0">${app.d.vendors.get(p.vendorId)?.name} · ${money(app.d.poTotal(p))}. Everyone who can approve orders is notified; you're told when it's approved or sent back.</p><div class="form">${field('Note for the approver (optional)', textarea('note', '', { placeholder: 'e.g. Best of three quotes; needed for the 2nd floor slab' }), { full: true })}</div>`),
        submitLabel: 'Send for approval',
        onSubmit: async (form, data) => {
          await app.call('POST', `/purchaseOrders/${p.id}/status`, { status: 'pending_approval', note: data.note });
          app.toast(`${p.no} sent for approval.`);
        },
      });
    },
    'po-withdraw': async (app, el) => {
      const p = app.d.pos.get(el.dataset.id);
      if (!(await app.confirm({ title: `Take ${p.no} back to draft?`, message: `You can edit it again${p.status === 'pending_approval' ? '; it will need to be sent for approval again' : '; the approval is cleared'}.`, confirmLabel: 'Back to draft' }))) return;
      await app.mutate('POST', `/purchaseOrders/${p.id}/status`, { status: 'draft' }, `${p.no} is a draft again.`);
    },
    'po-cancel': async (app, el) => {
      const p = app.d.pos.get(el.dataset.id);
      if (!(await app.confirm({ title: `Cancel ${p.no}?`, message: 'The order stays on record as cancelled.', confirmLabel: 'Cancel order', danger: true }))) return;
      await app.mutate('POST', `/purchaseOrders/${p.id}/status`, { status: 'cancelled' }, `${p.no} cancelled.`);
    },
    'po-delete': async (app, el) => {
      const p = app.d.pos.get(el.dataset.id);
      if (!(await app.confirm({ title: `Delete draft ${p.no}?`, message: 'This draft will be removed permanently.', confirmLabel: 'Delete draft', danger: true }))) return;
      if (await app.mutate('DELETE', `/purchaseOrders/${p.id}`, undefined, `${p.no} deleted.`)) app.closeDrawer();
    },
  },
};
