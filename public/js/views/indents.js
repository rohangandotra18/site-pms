// Material indents: site asks for materials (items, quantities, needed-by date, task, location), a
// manager approves (unless switched off in Admin → Project), and procurement turns the indent into
// purchase orders, one per vendor. Progress (on PO, received) comes from those orders: ../indents.js.

import { html, raw, esc, icon, pill, poPill, qty, money, fmtDate, fmtDateTime, relDay, plural, field, input, select, textarea, collectLines, emptyState, meter, printDoc, withOrig, timeAgo } from '../ui.js';
import { drawerLayout } from '../app.js';
import { addDays } from '../schedule.js';
import { INDENT_STAGE, daysBetween } from '../indents.js';
import { t as tr } from '../i18n.js';
import { noVendors } from './purchasing.js';

export const indentPill = (stage) => {
  const [k, l, i] = INDENT_STAGE[stage] || INDENT_STAGE.submitted;
  return pill(k, tr(l), i);
};
const canRaise = (app) => app.can('indent');
const itemsSummary = (app, ind) => {
  const names = ind.lines.map((l) => app.d.items.get(l.itemId)?.name || 'Item');
  return names.length <= 2 ? names.join(', ') : `${names.slice(0, 2).join(', ')} +${names.length - 2} more`;
};
const receivedPct = (prog) => {
  const parts = prog.lines.map((l) => Math.min(1, l.qty ? l.received / l.qty : 1));
  return parts.length ? (parts.reduce((a, b) => a + b, 0) / parts.length) * 100 : 0;
};

const TABS = [
  ['open', 'Open', (s) => ['submitted', 'approved', 'po_draft', 'part_ordered', 'ordered'].includes(s)],
  ['submitted', 'Awaiting approval', (s) => s === 'submitted'],
  ['order', 'To order', (s) => ['approved', 'po_draft', 'part_ordered'].includes(s)],
  ['ordered', 'On order', (s) => s === 'ordered'],
  ['done', 'Received & closed', (s) => ['received', 'closed'].includes(s)],
  ['rejected', 'Sent back', (s) => s === 'rejected'],
  ['all', 'All', () => true],
];

function render(app) {
  const { db, d } = app;
  const u = app.ui.indents;
  const list = (db.indents || []).map((ind) => ({ ind, prog: d.indentProg.get(ind.id) }));
  const tab = TABS.find((x) => x[0] === u.tab) || TABS[0];
  const qq = (u.q || '').trim().toLowerCase();
  const rows = list
    .filter(({ prog }) => tab[2](prog.stage))
    .filter(({ ind }) => u.who !== 'me' || ind.requestedBy === app.user?.id)
    .filter(({ ind }) => !qq || `${ind.no} ${ind.purpose} ${itemsSummary(app, ind)} ${app.userName(ind.requestedBy)}`.toLowerCase().includes(qq))
    .sort((a, b) => b.ind.no.localeCompare(a.ind.no, undefined, { numeric: true }));
  const by = (st) => list.filter(({ prog }) => st.includes(prog.stage));
  const late = list.filter(({ prog }) => prog.late);
  // Turnaround: raised → first PO placed, over indents that got that far.
  const turns = list.map(({ prog }) => daysBetween(prog.dates.raised, prog.dates.ordered)).filter((n) => n != null);
  const avgTurn = turns.length ? Math.round((turns.reduce((a, b) => a + b, 0) / turns.length) * 10) / 10 : null;
  const tile = (tabKey, ic, label, value, foot) => html`<div class="tile clickable" data-action="ui-set" data-key="indents.tab" data-value="${tabKey}"><div class="label">${icon(ic)}${label}</div><div class="value">${value}</div><div class="foot">${foot}</div></div>`;
  return html`
    <div class="page-head">
      <div><h1>${tr('Indents')}</h1><p>Requests for materials from site. ${d.indentApproval ? 'A manager approves each one, then' : 'Once raised,'} procurement turns it into purchase orders, one per vendor. Each line shows how much is on order and how much has arrived.</p></div>
      <div class="page-actions">${canRaise(app) ? html`<button class="btn primary" data-action="ind-new">${icon('plus')}${tr('New indent')}</button>` : ''}</div>
    </div>
    <div class="tiles">
      ${tile('submitted', 'clock', 'Awaiting approval', by(['submitted']).length, d.indentApproval ? 'a manager approves them' : 'approval is switched off')}
      ${tile('order', 'purchasing', 'To order', by(['approved', 'po_draft', 'part_ordered']).length, `${by(['po_draft']).length} with draft POs`)}
      ${tile('ordered', 'truck', 'On order', by(['ordered']).length, 'waiting for delivery')}
      ${tile('open', 'alert', 'Late', html`<span style="${late.length ? 'color:var(--critical-ink)' : ''}">${late.length}</span>`, avgTurn != null ? `raised → ordered in ${avgTurn} days on average` : 'past their needed-by date')}
    </div>
    <div class="toolbar">
      <div class="seg">${TABS.map(([k, l, f]) => html`<button class="${u.tab === k ? 'on' : ''}" data-action="ui-set" data-key="indents.tab" data-value="${k}">${l} <span class="count">${list.filter(({ prog }) => f(prog.stage)).length}</span></button>`)}</div>
      <div class="seg"><button class="${u.who !== 'me' ? 'on' : ''}" data-action="ui-set" data-key="indents.who" data-value="">Everyone</button><button class="${u.who === 'me' ? 'on' : ''}" data-action="ui-set" data-key="indents.who" data-value="me">Mine</button></div>
      <label class="search">${icon('search')}<input type="search" placeholder="Search indents, items, people" value="${u.q || ''}" data-input="ui-set" data-key="indents.q" aria-label="Search indents"></label>
    </div>
    <div class="card flush">${rows.length
      ? html`<div class="table-wrap"><table class="t">
        <thead><tr><th>Indent</th><th>Items</th><th>Raised</th><th>Needed by</th><th>Received</th><th>Status</th></tr></thead>
        <tbody>${rows.map(({ ind, prog }) => {
          const t = ind.taskId && d.tasks.get(ind.taskId);
          return html`<tr class="click" data-action="open" data-type="indent" data-id="${ind.id}">
            <td class="mono">${ind.no}</td>
            <td class="title"><b>${itemsSummary(app, ind)}</b><span class="sub">${[ind.purpose, t ? `for ${t.no}` : ''].filter(Boolean).join(' · ')}</span></td>
            <td class="nowrap">${fmtDate(ind.date)}<span class="sub">${app.userName(ind.requestedBy)}</span></td>
            <td class="nowrap">${fmtDate(ind.neededBy)}${prog.open ? html`<span class="sub" style="${prog.late ? 'color:var(--serious)' : ''}">${relDay(ind.neededBy)}</span>` : ''}</td>
            <td style="min-width:110px">${['submitted', 'rejected', 'cancelled'].includes(prog.stage) ? html`<span class="muted">—</span>` : html`<div class="progress-cell">${meter(receivedPct(prog), { cls: receivedPct(prog) >= 100 ? 'good thin' : 'thin' })}<span class="pct">${Math.round(receivedPct(prog))}%</span></div>`}</td>
            <td><div class="chips">${indentPill(prog.stage)}${prog.late ? pill('serious', 'Late', 'clock') : ''}</div></td>
          </tr>`;
        })}</tbody></table></div>`
      : html`<div class="card-body">${emptyState('No indents here.', canRaise(app) && !(db.indents || []).length ? ' Raise one when site needs materials — from here, a task (its materials) or an inventory item.' : '')}</div>`}</div>`;
}

// ---------------------------------------------------------------------------------------
// Drawer

const EVENT = { raised: 'raised it', approved: 'approved it', rejected: 'sent it back', resubmitted: 'changed it and sent it again', edited: 'changed it', cancelled: 'cancelled it', closed: 'closed it', po_drafted: 'drafted purchase orders' };

function indentDrawer(app, id) {
  const { db, d } = app;
  const ind = (db.indents || []).find((x) => x.id === id);
  if (!ind) return drawerLayout(app, { title: 'Indent not found', body: '' });
  const prog = d.indentProg.get(id);
  const me = app.user?.id;
  const mine = ind.requestedBy === me;
  const manager = app.can('manage');
  const buyer = app.can('purchasing');
  const t = ind.taskId && d.tasks.get(ind.taskId);
  const loc = ind.locationId && (db.locations || []).find((l) => l.id === ind.locationId);
  const acts = [];
  if (manager && ind.status === 'submitted') acts.push(html`<button class="btn primary" data-action="ind-approve" data-id="${id}">${icon('check')}Approve</button>`, html`<button class="btn" data-action="ind-reject" data-id="${id}">Send back</button>`);
  if (buyer && ind.status === 'approved' && prog.lines.some((l) => l.toOrder > 0)) acts.push(html`<button class="btn primary" data-action="ind-order" data-id="${id}">${icon('purchasing')}Make purchase orders</button>`);
  if ((mine || manager) && (['submitted', 'rejected'].includes(ind.status) || (ind.status === 'approved' && !prog.pos.length))) acts.push(html`<button class="btn" data-action="ind-edit" data-id="${id}">${icon('edit')}${tr('Edit')}</button>`);
  if ((buyer || manager) && ind.status === 'approved' && prog.pos.length) acts.push(html`<button class="btn" data-action="ind-close" data-id="${id}">${icon('check')}${prog.stage === 'received' ? 'Close' : 'Close the rest'}</button>`);
  acts.push(html`<button class="btn" data-action="ind-print" data-id="${id}">${icon('file')}Print</button>`);
  if ((mine || manager) && !['cancelled', 'closed'].includes(ind.status) && !prog.pos.length) acts.push(html`<button class="btn ghost danger" data-action="ind-cancel" data-id="${id}">${icon('x')}Cancel</button>`);

  const lines = prog.lines.map((l) => {
    const it = d.items.get(l.itemId);
    const st = d.stock[l.itemId];
    return html`<tr class="click" data-action="open" data-type="item" data-id="${l.itemId}">
      <td>${it?.name || 'Item'}${l.note ? html`<span class="sub">${l.note}</span>` : html`<span class="sub">${it?.no} · ${qty(it?.onHand)} ${it?.unit} in stock</span>`}</td>
      <td class="num">${qty(l.qty)} ${it?.unit}</td>
      <td class="num">${l.onPo ? qty(l.onPo) : '—'}${l.onPo > l.placed ? html`<span class="sub">${qty(l.onPo - l.placed)} draft</span>` : ''}</td>
      <td class="num">${l.received ? qty(l.received) : '—'}</td>
      <td class="num">${l.toOrder > 0 && ind.status === 'approved' ? html`<b>${qty(l.toOrder)}</b>` : '—'}</td>
    </tr>`;
  });
  const step = (label, a, b) => {
    const n = daysBetween(a, b);
    return html`<dt>${label}</dt><dd>${b ? `${fmtDate(b)}${n != null ? ` · ${plural(n, 'day')}` : ''}` : html`<span class="muted">not yet</span>`}</dd>`;
  };
  const late = prog.late ? html`<div class="notice warn">${icon('clock')}<div><b>Needed by ${fmtDate(ind.neededBy)}</b> — ${relDay(ind.neededBy)}, and not all of it has arrived.</div></div>` : '';
  const lateDel = prog.lateDelivery.length ? html`<div class="notice warn">${icon('truck')}<div><b>Arrives after it's needed:</b> ${prog.lateDelivery.map((p) => `${p.no} due ${fmtDate(p.expectedDate)}`).join(', ')}.</div></div>` : '';
  const rejected = ind.status === 'rejected' ? (() => {
    const ev = [...(ind.events || [])].reverse().find((e) => e.action === 'rejected');
    return html`<div class="notice crit">${icon('alertCircle')}<div><b>Sent back by ${app.userName(ev?.by)}:</b> ${ev?.note || ''} ${mine ? 'Edit it to send it again.' : ''}</div></div>`;
  })() : '';
  const body = html`
    ${rejected}${late}${lateDel}
    <div class="section"><h3>${tr('Items')}</h3>
      <div class="table-wrap"><table class="t compact"><thead><tr><th>Item</th><th class="num">Asked</th><th class="num">On PO</th><th class="num">Received</th><th class="num">To order</th></tr></thead><tbody>${lines}</tbody></table></div>
    </div>
    <div class="section"><h3>Details</h3><dl class="kv">
      <dt>Raised by</dt><dd>${app.userName(ind.requestedBy)} · ${fmtDate(ind.date, { year: true })}</dd>
      <dt>Needed by</dt><dd>${fmtDate(ind.neededBy, { year: true })}</dd>
      ${ind.purpose ? html`<dt>Purpose</dt><dd>${ind.purpose}</dd>` : ''}
      ${t ? html`<dt>For task</dt><dd><a href="#" data-action="open" data-type="task" data-id="${t.id}">${t.no} ${t.name}</a></dd>` : ''}
      ${loc ? html`<dt>Location</dt><dd>${[loc.block, loc.name].filter(Boolean).join(' · ')}</dd>` : ''}
      ${ind.notes ? html`<dt>Notes</dt><dd style="white-space:pre-wrap">${ind.notes}</dd>` : ''}
    </dl></div>
    <div class="section"><h3>Turnaround</h3><dl class="kv">
      ${step('Approved', prog.dates.raised, prog.dates.approved)}
      ${step('First PO placed', prog.dates.approved || prog.dates.raised, prog.dates.ordered)}
      ${step('All received', prog.dates.ordered, prog.dates.received)}
    </dl></div>
    <div class="section"><h3>Purchase orders</h3>${prog.pos.length
      ? html`<div class="list">${prog.pos.map((p) => html`<div class="list-item click" data-action="open" data-type="po" data-id="${p.id}"><span class="mono muted">${p.no}</span><div class="grow"><div class="title">${d.vendors.get(p.vendorId)?.name}</div><div class="meta">${money(d.poTotal(p))} · expected ${fmtDate(p.expectedDate)}</div></div>${poPill(p.status)}</div>`)}</div>`
      : html`<div class="muted small">${ind.status === 'approved' ? 'None yet.' : ind.status === 'submitted' ? 'Made once it is approved.' : '—'}</div>`}</div>
    <div class="section"><h3>History</h3><div class="list">${(ind.events || []).map((e) => html`<div class="list-item"><div class="grow"><div class="title" style="font-weight:500">${app.userName(e.by)} ${EVENT[e.action] || e.action}${e.note ? html` — <span class="ink2">${e.note}</span>` : ''}</div><div class="meta">${fmtDateTime(e.at)}</div></div></div>`)}</div></div>`;
  const pills = [indentPill(prog.stage), prog.late ? pill('serious', 'Late', 'clock') : ''].join('');
  return drawerLayout(app, { eyebrow: `${tr('Indent')} ${ind.no}`, title: itemsSummary(app, ind), pills, actions: acts.join(''), body });
}

// ---------------------------------------------------------------------------------------
// Forms

function lineRow(app, l = {}) {
  return html`<div class="line-row ind" data-line>
    ${select('', app.db.items.map((it) => ({ value: it.id, label: `${it.no} · ${it.name} (${it.unit}) — ${qty(it.onHand)} in stock` })), l.itemId || '', { placeholder: tr('Choose item…'), attrs: 'data-field="itemId" aria-label="Item"' })}
    <input type="number" min="0" step="any" value="${l.qty ?? ''}" placeholder="${tr('Qty')}" data-field="qty" aria-label="Quantity">
    <input type="text" value="${l.note || ''}" placeholder="${tr('Note (size, brand, grade…)')}" data-field="note" aria-label="Note">
    <button type="button" class="btn ghost icon" data-action="lines-remove" aria-label="Remove">${icon('x')}</button>
  </div>`;
}

/** New or changed indent. preset: { lines, taskId, locationId, purpose, neededBy } */
export function indentForm(app, id, preset = {}) {
  const { d, db } = app;
  const ind = id ? (db.indents || []).find((x) => x.id === id) : null;
  const src = ind || preset;
  const locs = [...(db.locations || [])].sort((a, b) => (a.block || '').localeCompare(b.block || '') || a.order - b.order);
  const body = html`<div class="form">
    <div class="field full" data-lines="ind"><label>${tr('Items')}</label>
      <template>${lineRow(app)}</template>
      <div class="lines lines-rows">${(src.lines?.length ? src.lines : [{}]).map((l) => lineRow(app, l))}</div>
      <div><button type="button" class="btn sm" data-action="lines-add" data-target="ind">${icon('plus')}${tr('Add item')}</button></div>
    </div>
    ${field(tr('Needed by'), input('neededBy', src.neededBy || addDays(d.today, 14), { type: 'date', required: true, min: d.today }), { hint: tr('Leave time for approval, ordering and the vendor’s lead time.') })}
    ${field(tr('Purpose'), input('purpose', src.purpose || '', { placeholder: tr('e.g. 3rd floor slab') }))}
    ${field(tr('For task (optional)'), select('taskId', d.taskList.filter((t) => t.status !== 'done' || t.id === src.taskId).map((t) => ({ value: t.id, label: `${t.no} ${t.name}` })), src.taskId || '', { placeholder: '— none —' }), { full: true })}
    ${locs.length ? field(tr('Location (optional)'), select('locationId', locs.map((l) => ({ value: l.id, label: [l.block, l.name].filter(Boolean).join(' · ') })), src.locationId || '', { placeholder: '— none —' })) : ''}
    ${field(tr('Notes'), textarea('notes', src.notes || '', { rows: 2 }), { full: true })}
    ${!ind && d.indentApproval ? html`<div class="small muted full">${tr('A manager is asked to approve it; you’re told when it is approved, ordered and delivered.')}</div>` : ''}
  </div>`;
  app.modal({
    title: ind ? `${tr('Edit')} ${ind.no}` : tr('New indent'),
    wide: true,
    body: String(body),
    submitLabel: ind ? tr('Save') : tr('Raise indent'),
    onSubmit: async (form, data) => {
      const lines = collectLines(form, 'ind').filter((l) => l.itemId && Number(l.qty) > 0);
      if (!lines.length) throw new Error(tr('Add at least one item with a quantity.'));
      const payload = { lines, neededBy: data.neededBy, purpose: data.purpose, taskId: data.taskId || null, locationId: data.locationId || null, notes: data.notes };
      if (ind) {
        await app.call('PATCH', `/indents/${ind.id}`, withOrig(ind, payload));
        app.toast(`${ind.no} saved.`, 'good');
      } else {
        const r = await app.call('POST', '/indents', payload);
        if (r.queued) return;
        const made = (app.db.indents || []).find((x) => x.id === r.created);
        app.toast(made?.status === 'submitted' ? tr('{no} raised — sent for approval.', { no: made.no }) : tr('{no} raised — procurement can order it now.', { no: made?.no || '' }), 'good');
        app.openDrawer('indent', r.created);
      }
    },
  });
}

/** Turn what's left on an indent into draft purchase orders: a vendor, quantity and price per item. */
function orderForm(app, id) {
  const { db, d } = app;
  const ind = db.indents.find((x) => x.id === id);
  const prog = d.indentProg.get(id);
  const todo = prog.lines.filter((l) => l.toOrder > 0);
  if (!db.vendors.length) return noVendors(app);
  if (!todo.length) return app.toast(`Everything on ${ind.no} is already on a purchase order. Place the drafts from My work or Purchase orders.`, 'info');
  const vendorOpts = (itemId) => {
    const st = d.stock[itemId];
    const listed = (st?.vendors || []).map((v) => ({ value: v.vendor.id, label: `${v.vendor.name} — ${money(v.price, { cents: true })}, ${v.leadTimeDays} d` }));
    const others = db.vendors.filter((v) => !listed.some((x) => x.value === v.id)).map((v) => ({ value: v.id, label: `${v.name} (not on their price list)` }));
    return [...listed, ...others];
  };
  const body = html`<div class="form">
    <div class="field full" data-lines="ord"><label>Items still to order</label>
      <div class="line-row ord line-head"><span>Item</span><span>Vendor</span><span>Qty</span><span>Unit price</span></div>
      <div class="lines-rows">${todo.map((l) => {
        const it = d.items.get(l.itemId);
        const best = d.stock[l.itemId]?.vendors[0];
        return html`<div class="line-row ord" data-line>
          <input type="hidden" data-field="itemId" value="${l.itemId}">
          <span><b style="font-weight:560">${it?.name}</b><span class="sub">${qty(l.toOrder)} ${it?.unit} to order${best ? ` · cheapest ${best.vendor.name}` : ''}</span></span>
          ${select('', vendorOpts(l.itemId), best?.vendor.id || '', { placeholder: '— skip for now —', attrs: 'data-field="vendorId" data-change="ind-ord-vendor" aria-label="Vendor"' })}
          <input type="number" min="0" step="any" value="${l.toOrder}" data-field="qty" aria-label="Quantity">
          <input type="number" min="0" step="any" value="${best?.price ?? it?.unitCost ?? ''}" data-field="unitPrice" aria-label="Unit price">
        </div>`;
      })}</div>
      <span class="hint">One draft purchase order is made per vendor. Check them and place them as usual; orders above the approval limit go to a manager.</span>
    </div>
  </div>`;
  app.modal({
    title: `Purchase orders for ${ind.no}`,
    wide: true,
    body: String(body),
    submitLabel: 'Make draft orders',
    onSubmit: async (form) => {
      const rows = collectLines(form, 'ord').filter((r) => r.vendorId && Number(r.qty) > 0);
      if (!rows.length) throw new Error('Choose a vendor for at least one item.');
      const byVendor = new Map();
      for (const r of rows) {
        if (!byVendor.has(r.vendorId)) byVendor.set(r.vendorId, []);
        byVendor.get(r.vendorId).push({ itemId: r.itemId, qty: r.qty, unitPrice: r.unitPrice });
      }
      const r = await app.call('POST', `/indents/${id}/order`, { orders: [...byVendor].map(([vendorId, lines]) => ({ vendorId, lines })) });
      app.toast(`${plural(r.created.length, 'draft purchase order')} made: ${r.created.map((x) => d.pos.get(x)?.no || app.db.purchaseOrders.find((p) => p.id === x)?.no).join(', ')}. Check ${r.created.length === 1 ? 'it' : 'them'} and place with the vendor — ${r.created.length === 1 ? 'it is' : 'they are'} only drafts until then.`, 'good');
      if (r.created.length === 1) app.openDrawer('po', r.created[0]);
    },
  });
}

function noteForm(app, id, { title, label, status, submitLabel, required, message }) {
  const ind = app.db.indents.find((x) => x.id === id);
  app.modal({
    title: `${title} ${ind.no}`,
    body: String(html`${message ? html`<p class="ink2" style="margin-top:0">${message}</p>` : ''}<div class="form">${field(label, textarea('note', ''), { full: true })}</div>`),
    submitLabel,
    onSubmit: async (form, data) => {
      if (required && !String(data.note || '').trim()) throw new Error('Please add a note.');
      await app.call('POST', `/indents/${id}/status`, { status, note: data.note });
      app.toast(`${ind.no} ${status === 'rejected' ? 'sent back' : status}.`, 'good');
    },
  });
}

function printIndent(app, id) {
  const { db, d } = app;
  const ind = db.indents.find((x) => x.id === id);
  const t = ind.taskId && d.tasks.get(ind.taskId);
  const loc = ind.locationId && (db.locations || []).find((l) => l.id === ind.locationId);
  const appr = (ind.events || []).filter((e) => e.action === 'approved').at(-1);
  const rows = ind.lines.map((l, i) => {
    const it = d.items.get(l.itemId);
    return `<tr><td class="n">${i + 1}</td><td>${esc(it?.name || '')}<br><small>${esc(it?.no || '')}${l.note ? ` · ${esc(l.note)}` : ''}</small></td><td class="n">${esc(qty(l.qty))}</td><td>${esc(it?.unit || '')}</td><td class="n">${esc(qty(it?.onHand))}</td></tr>`;
  }).join('');
  printDoc(ind.no, `<h1>Material indent ${esc(ind.no)}</h1><div>${esc(db.project.name)}${db.project.location ? ` · ${esc(db.project.location)}` : ''}</div>
    <table class="kv"><tr><td>Date</td><td>${esc(fmtDate(ind.date, { year: true }))}</td><td>Needed by</td><td><b>${esc(fmtDate(ind.neededBy, { year: true }))}</b></td></tr>
    <tr><td>Raised by</td><td>${esc(app.userName(ind.requestedBy))}</td><td>Purpose</td><td>${esc(ind.purpose || '—')}</td></tr>
    ${t || loc ? `<tr><td>Task</td><td>${t ? esc(`${t.no} ${t.name}`) : '—'}</td><td>Location</td><td>${loc ? esc([loc.block, loc.name].filter(Boolean).join(' · ')) : '—'}</td></tr>` : ''}</table>
    <table><thead><tr><th class="n">S.no</th><th>Item</th><th class="n">Quantity</th><th>Unit</th><th class="n">In stock</th></tr></thead><tbody>${rows}</tbody></table>
    ${ind.notes ? `<p>${esc(ind.notes)}</p>` : ''}
    <div class="sig"><div>Raised by<br>${esc(app.userName(ind.requestedBy))}</div><div>Approved by${appr ? `<br>${esc(app.userName(appr.by))}, ${esc(fmtDate(appr.at.slice(0, 10)))}` : ''}</div><div>Store / procurement</div></div>`);
}

export default {
  id: 'indents',
  label: 'Indents',
  icon: 'inbox',
  defaults: { tab: 'open', q: '', who: '' },
  badge: (app) => {
    const list = [...app.d.indentProg.values()];
    if (app.can('manage')) {
      const n = list.filter((p) => p.stage === 'submitted').length;
      if (n) return { n, title: 'Indents awaiting approval' };
    }
    if (app.can('purchasing')) {
      const n = list.filter((p) => p.stage === 'approved').length;
      if (n) return { n, title: 'Approved indents to order' };
    }
    const late = list.filter((p) => p.late).length;
    return late ? { n: late, kind: 'alert', title: 'Late indents' } : null;
  },
  render,
  drawers: { indent: indentDrawer },
  actions: {
    'ind-new': (app) => indentForm(app, null),
    'ind-edit': (app, el) => indentForm(app, el.dataset.id),
    'ind-approve': async (app, el) => {
      const ind = app.db.indents.find((x) => x.id === el.dataset.id);
      await app.mutate('POST', `/indents/${ind.id}/status`, { status: 'approved' }, `${ind.no} approved — procurement has been told.`);
    },
    'ind-reject': (app, el) => noteForm(app, el.dataset.id, { title: 'Send back', label: 'What should change?', status: 'rejected', submitLabel: 'Send back', required: true, message: 'The person who raised it is told, and can change it and send it again.' }),
    'ind-cancel': (app, el) => noteForm(app, el.dataset.id, { title: 'Cancel', label: 'Reason (optional)', status: 'cancelled', submitLabel: 'Cancel indent' }),
    'ind-close': (app, el) => {
      const prog = app.d.indentProg.get(el.dataset.id);
      noteForm(app, el.dataset.id, { title: 'Close', label: prog.stage === 'received' ? 'Note (optional)' : 'Why is the rest no longer needed?', status: 'closed', submitLabel: 'Close indent', required: prog.stage !== 'received', message: prog.stage === 'received' ? '' : 'Whatever hasn’t been ordered yet is dropped. Orders already placed stay open.' });
    },
    'ind-order': (app, el) => orderForm(app, el.dataset.id),
    'ind-ord-vendor': (app, el) => {
      const row = el.closest('[data-line]');
      const itemId = row.querySelector('[data-field=itemId]').value;
      const v = app.d.stock[itemId]?.vendors.find((x) => x.vendor.id === el.value);
      if (v) row.querySelector('[data-field=unitPrice]').value = v.price;
    },
    'ind-print': (app, el) => printIndent(app, el.dataset.id),
    'ind-for-task': (app, el) => {
      const { d } = app;
      const t = d.tasks.get(el.dataset.id);
      // What this task still needs that isn't in stock, on order, or already asked for on an open indent.
      const asked = {};
      // Placed orders are in stock-on-order already; add what open indents ask for that isn't placed yet (drafts included).
      for (const prog of d.indentProg.values()) if (prog.open) for (const l of prog.lines) asked[l.itemId] = (asked[l.itemId] || 0) + Math.max(0, l.qty - l.placed);
      const short = t.materials
        .map((m) => {
          const left = Math.max(0, m.qty - (d.usedOnTask[t.id]?.[m.itemId] || 0));
          const covered = (d.items.get(m.itemId)?.onHand || 0) + (d.stock[m.itemId]?.onOrder || 0) + (asked[m.itemId] || 0);
          return { itemId: m.itemId, qty: Math.ceil(Math.max(0, left - covered) * 100) / 100 };
        })
        .filter((m) => m.qty > 0);
      const n = d.sched.byId[t.id];
      if (!short.length) app.toast(`Everything ${t.no} still needs is in stock, on order or on an open indent. Add items if you need more.`, 'info');
      indentForm(app, null, { lines: short, taskId: t.id, locationId: t.locationId || '', purpose: t.name, neededBy: n.start > d.today ? n.start : addDays(d.today, 7) });
    },
    'ind-for-item': (app, el) => indentForm(app, null, { lines: [{ itemId: el.dataset.id, qty: '' }] }),
  },
};
