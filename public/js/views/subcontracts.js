// Subcontracts: BOQ with rates, the measurement book, and running-account (RA) bills with
// TDS, retention and mobilisation-advance recovery. The maths lives in ../billing.js.

import { html, raw, esc, icon, pill, money, qty, fmtDate, plural, field, input, select, textarea, collectLines, emptyState, printDoc, withOrig } from '../ui.js';
import { drawerLayout } from '../app.js';
import { prepareBill, boqStatus, mbQty, tdsRateFor, billingSettings } from '../billing.js';
import { gstStateName } from '../gst.js';
import { t as tr } from '../i18n.js';

const BILL_STATUS = { certified: ['warning', 'Certified, unpaid', 'clock'], paid: ['good', 'Paid', 'check'] };
const contractValue = (sc) => sc.boq.reduce((a, b) => a + b.rate * b.qty, 0);
const billsOf = (db, id) => (db.raBills || []).filter((b) => b.subcontractId === id).sort((a, b) => a.seq - b.seq);
const unbilledValue = (db, sc) => (db.measurements || []).filter((m) => m.subcontractId === sc.id && !m.raBillId).reduce((a, m) => a + m.qty * (sc.boq.find((b) => b.code === m.boqCode)?.rate || 0), 0);

function render(app) {
  const { db } = app;
  const list = db.subcontracts || [];
  const bills = db.raBills || [];
  const totals = {
    contract: list.reduce((a, sc) => a + contractValue(sc), 0),
    billed: bills.reduce((a, b) => a + b.gross, 0),
    unpaid: bills.filter((b) => b.status !== 'paid').reduce((a, b) => a + b.net, 0),
    retention: bills.reduce((a, b) => a + b.retention, 0),
    unbilled: list.reduce((a, sc) => a + unbilledValue(db, sc), 0),
  };
  return html`
    <div class="page-head">
      <div><h1>Subcontracts &amp; RA bills</h1><p>BOQ rates per subcontractor, the measurement book, and running-account bills with TDS, retention and advance recovery.</p></div>
      <div class="page-actions">${app.can('billing') ? html`<button class="btn primary" data-action="sc-new">${icon('plus')}New subcontract</button>` : ''}</div>
    </div>
    <div class="tiles">
      <div class="tile"><div class="label">${icon('coins')}Contract value</div><div class="value">${money(totals.contract, { compact: true })}</div><div class="foot">${plural(list.length, 'subcontract')}</div></div>
      <div class="tile"><div class="label">${icon('check')}Billed to date</div><div class="value">${money(totals.billed, { compact: true })}</div><div class="foot">${totals.contract ? Math.round((totals.billed / totals.contract) * 100) : 0}% of contract value · ${plural(bills.length, 'RA bill')}</div></div>
      <div class="tile"><div class="label">${icon('clock')}Certified, not yet paid</div><div class="value">${money(totals.unpaid, { compact: true })}</div><div class="foot">net payable</div></div>
      <div class="tile"><div class="label">${icon('diary')}Measured, not yet billed</div><div class="value">${money(totals.unbilled, { compact: true })}</div><div class="foot">retention held ${money(totals.retention, { compact: true })}</div></div>
    </div>
    <div class="card flush">${list.length
      ? html`<div class="table-wrap"><table class="t">
        <thead><tr><th>Code</th><th>Subcontractor</th><th class="num">Contract value</th><th class="num">Billed</th><th class="num">Measured, unbilled</th><th class="num">Retention held</th><th>Last bill</th></tr></thead>
        <tbody>${list.map((sc) => {
          const bs = billsOf(db, sc.id);
          const cv = contractValue(sc);
          const billed = bs.reduce((a, b) => a + b.gross, 0);
          const last = bs.at(-1);
          return html`<tr class="click" data-action="open" data-type="subcontract" data-id="${sc.id}">
            <td class="mono">${sc.no}</td>
            <td><b style="font-weight:560">${sc.name}</b><span class="sub">${sc.scope || ''}${sc.status === 'closed' ? ' · closed' : ''}</span></td>
            <td class="num">${money(cv)}</td>
            <td class="num">${money(billed)}<span class="sub">${cv ? Math.round((billed / cv) * 100) : 0}%</span></td>
            <td class="num">${unbilledValue(db, sc) ? money(unbilledValue(db, sc)) : '—'}</td>
            <td class="num">${money(bs.reduce((a, b) => a + b.retention, 0))}</td>
            <td>${last ? html`${last.no.split('/').pop()} · ${fmtDate(last.date)} ${pill(...BILL_STATUS[last.status])}` : html`<span class="muted small">No bills yet</span>`}</td>
          </tr>`;
        })}</tbody></table></div>`
      : html`<div class="card-body">${emptyState('No subcontracts yet. Add one with its BOQ items and rates, record measurements as work is done, then prepare RA bills from them.')}</div>`}</div>`;
}

function scDrawer(app, id) {
  const { db } = app;
  const sc = (db.subcontracts || []).find((x) => x.id === id);
  if (!sc) return null;
  const set = billingSettings(db.project);
  const bs = billsOf(db, id);
  const st = boqStatus(sc, db.measurements || []);
  const ms = (db.measurements || []).filter((m) => m.subcontractId === id).sort((a, b) => b.date.localeCompare(a.date));
  const recovered = bs.reduce((a, b) => a + (b.advanceRecovery || 0), 0);
  const acts = [
    app.can('measure') ? html`<button class="btn" data-action="mb-new" data-id="${id}">${icon('plus')}${tr('Add measurement')}</button>` : '',
    app.can('billing') ? html`<button class="btn primary" data-action="ra-new" data-id="${id}" ${raw(ms.some((m) => !m.raBillId) ? '' : 'disabled title="No unbilled measurements"')}>${icon('coins')}Prepare RA bill</button>` : '',
    app.can('billing') ? html`<button class="btn ghost" data-action="sc-edit" data-id="${id}">${icon('edit')}Edit</button>` : '',
  ].join('');
  const body = html`
    <div class="section"><h3>Terms</h3><dl class="kv">
      <dt>Contract value</dt><dd><b>${money(contractValue(sc))}</b> · ${plural(sc.boq.length, 'BOQ item')}</dd>
      <dt>PAN · TDS</dt><dd>${sc.pan ? html`<span class="mono">${sc.pan}</span>` : html`<span style="color:var(--critical-ink)">No PAN</span>`} · ${tdsRateFor(sc, set)}% ${sc.pan ? (sc.entityType === 'individual' ? '(individual/HUF)' : '(firm/company)') : '(no-PAN rate)'}</dd>
      <dt>GST on works</dt><dd>${sc.gstin ? html`<span class="mono">${sc.gstin}</span> · ${gstStateName(sc.gstin.slice(0, 2))} · ${sc.gstPct || 0}%` : 'Unregistered — no GST'}</dd>
      <dt>Retention</dt><dd>${sc.retentionPct}% of each bill · ${money(bs.reduce((a, b) => a + b.retention, 0))} held so far</dd>
      <dt>Mobilisation advance</dt><dd>${sc.advance ? `${money(sc.advance)} · ${sc.advanceRecoveryPct}% recovered per bill · ${money(sc.advance - recovered)} still to recover` : 'None'}</dd>
      <dt>Contact</dt><dd>${[sc.contactName, sc.phone].filter(Boolean).join(' · ') || '—'}</dd>
    </dl></div>
    <div class="section"><h3>BOQ progress</h3><div class="table-wrap"><table class="t compact">
      <thead><tr><th>Item</th><th class="num">Rate</th><th class="num">Contract</th><th class="num">Billed</th><th class="num">Unbilled</th><th class="num">Balance</th></tr></thead>
      <tbody>${st.map((b) => html`<tr><td><span class="mono muted">${b.code}</span> ${b.description}<span class="sub">per ${b.unit}</span></td><td class="num">${money(b.rate, { cents: true })}</td><td class="num">${qty(b.qty)}</td><td class="num">${qty(b.billed)}</td><td class="num">${b.unbilled ? qty(b.unbilled) : '—'}</td>
        <td class="num">${b.balance < 0 ? html`<span style="color:var(--critical-ink);font-weight:600" data-tip="Measured beyond the contract quantity — needs an extra-item approval">${qty(b.balance)}</span>` : qty(b.balance)}</td></tr>`)}</tbody></table></div></div>
    <div class="section"><h3>RA bills (${bs.length})</h3>${bs.length
      ? html`<div class="list">${[...bs].reverse().map((b, i) => html`<div class="list-item">
          <span class="mono muted">${b.no.split('/').pop()}</span>
          <div class="grow"><div class="title">${money(b.net)} net · ${money(b.gross)} gross</div>
            <div class="meta">Up to ${fmtDate(b.upTo)} · TDS ${money(b.tds)} · retention ${money(b.retention)}${b.advanceRecovery ? ` · advance ${money(b.advanceRecovery)}` : ''}${b.otherTotal ? ` · other ${money(b.otherTotal)}` : ''}${b.status === 'paid' ? ` · paid ${fmtDate(b.paidDate)}${b.paidRef ? ` (${b.paidRef})` : ''}` : ''}</div></div>
          ${pill(...BILL_STATUS[b.status])}
          <button type="button" class="btn sm ghost" data-action="ra-print" data-id="${b.id}">${icon('download')}Print</button>
          ${app.can('billing') && b.status !== 'paid' ? html`<button type="button" class="btn sm" data-action="ra-paid" data-id="${b.id}">Mark paid</button>` : ''}
          ${app.can('billing') && b.status !== 'paid' && i === 0 ? html`<button type="button" class="btn sm ghost icon danger" data-action="ra-cancel" data-id="${b.id}" aria-label="Cancel ${b.no}">${icon('x')}</button>` : ''}
        </div>`)}</div>`
      : html`<div class="muted small">No bills yet.</div>`}</div>
    <div class="section"><h3>Measurement book (${ms.length})</h3>${ms.length
      ? html`<div class="table-wrap"><table class="t compact"><thead><tr><th>Date</th><th>Item · location</th><th class="num">Nos × L × B × D</th><th class="num">Qty</th><th>Billed in</th><th></th></tr></thead><tbody>${ms.slice(0, 60).map((m) => {
          const b = sc.boq.find((x) => x.code === m.boqCode);
          const bill = m.raBillId && bs.find((x) => x.id === m.raBillId);
          return html`<tr><td class="nowrap">${fmtDate(m.date)}</td><td><span class="mono muted">${m.boqCode}</span> ${m.location}<span class="sub">${app.userName(m.measuredBy)}${m.note ? ` · ${m.note}` : ''}</span></td>
            <td class="num small">${[m.nos, m.length, m.breadth, m.depth].map((x) => (x === '' || x == null ? '–' : qty(x, 3))).join(' × ')}</td>
            <td class="num"><b>${m.deduct ? '−' : ''}${qty(Math.abs(m.qty), 3)}</b> ${b?.unit || ''}</td>
            <td>${bill ? html`<span class="small">${bill.no.split('/').pop()}</span>` : html`<span class="small muted">unbilled</span>`}</td>
            <td>${!bill && app.can('measure') ? html`<button class="btn sm ghost icon danger" data-action="mb-delete" data-id="${m.id}" aria-label="Delete measurement">${icon('trash')}</button>` : ''}</td></tr>`;
        })}</tbody></table></div>${ms.length > 60 ? html`<div class="small muted">Showing the latest 60.</div>` : ''}`
      : html`<div class="muted small">No measurements yet.</div>`}</div>`;
  return drawerLayout(app, { eyebrow: `${sc.no} · Subcontract`, title: sc.name, actions: acts, body });
}

function scForm(app, id) {
  const sc = id ? app.db.subcontracts.find((x) => x.id === id) : null;
  const set = billingSettings(app.db.project);
  const boqRow = (b = {}) => html`<div class="line-row boq" data-line>
    <input type="text" value="${b.code ?? ''}" placeholder="Code" data-field="code" aria-label="Code">
    <input type="text" value="${b.description ?? ''}" placeholder="e.g. Internal gypsum plaster 12 mm" data-field="description" aria-label="Description">
    <input type="text" value="${b.unit ?? ''}" placeholder="sqm" list="unit-list" data-field="unit" aria-label="Unit">
    <input type="number" min="0" step="any" value="${b.rate ?? ''}" placeholder="Rate" data-field="rate" aria-label="Rate">
    <input type="number" min="0" step="any" value="${b.qty ?? ''}" placeholder="Qty" data-field="qty" aria-label="Contract quantity">
    <button type="button" class="btn ghost icon" data-action="lines-remove" aria-label="Remove">${icon('x')}</button>
  </div>`;
  const body = html`<div class="form">
    ${field('Subcontractor', input('name', sc?.name, { required: true, placeholder: 'e.g. Shree Plaster Works' }), { full: true })}
    ${field('Scope of work', input('scope', sc?.scope, { placeholder: 'e.g. Internal plaster, all floors' }), { full: true })}
    ${field('Contact person', input('contactName', sc?.contactName))}
    ${field('Phone', input('phone', sc?.phone, { type: 'tel' }))}
    ${field('PAN', input('pan', sc?.pan, { placeholder: 'ABCPK1234L', attrs: 'maxlength="10" style="text-transform:uppercase"' }), { hint: `TDS: ${set.tdsIndividual}% individual/HUF (4th letter P or H), ${set.tdsOther}% others, ${set.tdsNoPan}% without PAN.` })}
    ${field('Contractor type (if no PAN)', select('entityType', [{ value: 'other', label: 'Firm / company / other' }, { value: 'individual', label: 'Individual / HUF' }], sc?.entityType || 'other'))}
    ${field('GSTIN', input('gstin', sc?.gstin, { placeholder: 'blank if unregistered', attrs: 'maxlength="15" style="text-transform:uppercase"' }))}
    ${field('GST on works %', input('gstPct', sc?.gstPct ?? 18, { type: 'number', min: 0, max: 40, step: 'any' }), { hint: 'Charged only if the subcontractor has a GSTIN.' })}
    ${field('Retention %', input('retentionPct', sc?.retentionPct ?? set.retentionPct, { type: 'number', min: 0, max: 50, step: 'any' }))}
    ${field('Mobilisation advance', input('advance', sc?.advance ?? 0, { type: 'number', min: 0, step: 'any' }))}
    ${field('Advance recovered per bill (% of gross)', input('advanceRecoveryPct', sc?.advanceRecoveryPct ?? set.advanceRecoveryPct, { type: 'number', min: 0, max: 100, step: 'any' }))}
    ${field('Status', select('status', [{ value: 'active', label: 'Active' }, { value: 'closed', label: 'Closed' }], sc?.status || 'active'))}
    <div class="field full" data-lines="boq"><label>BOQ items</label>
      <div class="line-row boq line-head"><span>Code</span><span>Description</span><span>Unit</span><span>Rate</span><span>Contract qty</span><span></span></div>
      <template>${boqRow()}</template>
      <div class="lines lines-rows">${(sc?.boq || [{ code: '1' }]).map(boqRow)}</div>
      <div><button type="button" class="btn sm" data-action="lines-add" data-target="boq">${icon('plus')}Add BOQ item</button></div>
    </div>
    <datalist id="unit-list">${['sqm', 'cum', 'rmt', 'nos', 'MT', 'kg', 'sqft', 'cft', 'LS'].map((u) => html`<option value="${u}"></option>`)}</datalist>
  </div>`;
  app.modal({
    title: sc ? `Edit ${sc.no}` : 'New subcontract',
    wide: true,
    body: String(body),
    submitLabel: sc ? 'Save changes' : 'Create subcontract',
    onSubmit: async (form, data) => {
      const payload = { ...data, boq: collectLines(form, 'boq').filter((b) => b.code.trim() || b.description.trim()) };
      if (sc) await app.call('PATCH', `/subcontracts/${sc.id}`, withOrig(sc, payload));
      else {
        const r = await app.call('POST', '/subcontracts', payload);
        app.openDrawer('subcontract', r.created, { replace: true });
      }
      app.toast(sc ? 'Subcontract saved.' : 'Subcontract created.');
    },
  });
}

function mbForm(app, id) {
  const { db, d } = app;
  const sc = db.subcontracts.find((x) => x.id === id);
  const body = html`<div class="form">
    ${field(tr('BOQ item'), select('boqCode', sc.boq.map((b) => ({ value: b.code, label: `${b.code} · ${b.description} (${b.unit})` })), sc.boq[0]?.code, { required: true }), { full: true })}
    ${field(tr('Date'), input('date', d.today, { type: 'date', required: true, max: d.today }))}
    ${field(tr('Location'), input('location', '', { required: true, placeholder: tr('e.g. 2nd floor, flat 201, grid A–C') }))}
    <div class="field full"><label>${tr('Dimensions — blank ones count as 1')}</label>
      <div class="mb-dims">
        <input type="number" name="nos" min="0" step="any" placeholder="${tr('Nos')}" aria-label="Nos" data-mb>
        <span>×</span><input type="number" name="length" min="0" step="any" placeholder="L (m)" aria-label="Length" data-mb>
        <span>×</span><input type="number" name="breadth" min="0" step="any" placeholder="B (m)" aria-label="Breadth" data-mb>
        <span>×</span><input type="number" name="depth" min="0" step="any" placeholder="D / H (m)" aria-label="Depth or height" data-mb>
        <span>=</span><b data-mb-qty>—</b>
      </div>
      <label class="checkbox small" style="margin-top:6px"><input type="checkbox" name="deduct" value="true" data-mb>${tr('Deduction (e.g. door or window opening)')}</label>
    </div>
    ${field(tr('Note'), input('note', ''), { full: true })}
  </div>`;
  app.modal({
    title: `${tr('Measurement')} · ${sc.no} ${sc.name}`,
    body: String(body),
    submitLabel: tr('Add to measurement book'),
    onMount: (form) => {
      const upd = () => {
        const q = mbQty({ nos: form.nos.value, length: form.length.value, breadth: form.breadth.value, depth: form.depth.value, deduct: form.deduct.checked });
        const unit = sc.boq.find((b) => b.code === form.boqCode.value)?.unit || '';
        form.querySelector('[data-mb-qty]').textContent = q ? `${qty(q, 3)} ${unit}` : '—';
      };
      form.addEventListener('input', upd);
      form.addEventListener('change', upd);
    },
    onSubmit: async (form, data) => {
      if ((await app.call('POST', '/measurements', { ...data, subcontractId: id, deduct: form.deduct.checked })).queued) return;
      app.toast(tr('Measurement added.'));
    },
  });
}

function billPreview(c, sc) {
  if (!c.items.length) return html`<div class="muted">No unbilled measurements up to this date.</div>`;
  return html`<div class="table-wrap"><table class="t compact">
    <thead><tr><th>Item</th><th class="num">Previous</th><th class="num">This bill</th><th class="num">Up to date</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead>
    <tbody>${c.items.map((x) => html`<tr><td><span class="mono muted">${x.code}</span> ${x.description}${x.overContract ? html` <span class="pill critical">beyond contract qty</span>` : ''}</td><td class="num">${qty(x.prevQty)}</td><td class="num"><b>${qty(x.qty)}</b> ${x.unit}</td><td class="num">${qty(x.uptoQty)}</td><td class="num">${money(x.rate, { cents: true })}</td><td class="num">${money(x.amount)}</td></tr>`)}</tbody></table></div>
    <dl class="kv" style="margin-top:10px">
      <dt>Gross value of work</dt><dd><b>${money(c.gross)}</b></dd>
      ${c.gst ? html`<dt>+ GST ${c.gstPct}%</dt><dd>${money(c.gst)}</dd>` : ''}
      <dt>− TDS ${c.tdsRate}%</dt><dd>${money(c.tds)}${c.tdsNote ? html` <span class="muted small">· ${c.tdsNote}</span>` : ''}</dd>
      <dt>− Retention ${c.retentionPct}%</dt><dd>${money(c.retention)}</dd>
      ${c.advanceRecovery ? html`<dt>− Advance recovery</dt><dd>${money(c.advanceRecovery)} <span class="muted small">· ${money(c.advanceLeftAfter)} left after this bill</span></dd>` : ''}
      ${c.other.map((o) => html`<dt>− ${o.label}</dt><dd>${money(o.amount)}</dd>`)}
      <dt>Net payable</dt><dd><b style="font-size:16px">${money(c.net)}</b></dd>
    </dl>`;
}

function raForm(app, id) {
  const { db, d } = app;
  const sc = db.subcontracts.find((x) => x.id === id);
  const otherRow = (o = {}) => html`<div class="line-row cat2" data-line>
    <input type="text" value="${o.label ?? ''}" placeholder="e.g. Cement issued (debit note 14)" data-field="label" aria-label="Deduction">
    <input type="number" min="0" step="any" value="${o.amount ?? ''}" placeholder="Amount" data-field="amount" aria-label="Amount">
    <button type="button" class="btn ghost icon" data-action="lines-remove" aria-label="Remove">${icon('x')}</button>
  </div>`;
  const calc = (form) => prepareBill(sc, db.measurements, db.raBills, db.project, form.upTo.value || d.today, collectLines(form, 'other'));
  const body = html`<div class="form">
    ${field('Include measurements up to', input('upTo', d.today, { type: 'date', required: true, max: d.today }))}
    ${field('Note', input('note', '', { placeholder: 'e.g. Checked jointly with subcontractor' }))}
    <div class="field full" data-lines="other"><label>Other deductions (optional)</label>
      <template>${otherRow()}</template>
      <div class="lines lines-rows"></div>
      <div><button type="button" class="btn sm" data-action="lines-add" data-target="other">${icon('plus')}Add deduction</button></div>
    </div>
    <div class="field full" data-ra-preview>${billPreview(prepareBill(sc, db.measurements, db.raBills, db.project, d.today), sc)}</div>
  </div>`;
  app.modal({
    title: `RA bill · ${sc.no} ${sc.name}`,
    wide: true,
    body: String(body),
    submitLabel: 'Certify RA bill',
    onMount: (form) => {
      const upd = () => (form.querySelector('[data-ra-preview]').innerHTML = String(billPreview(calc(form), sc)));
      form.addEventListener('input', upd);
      form.addEventListener('change', upd);
      form.addEventListener('click', () => setTimeout(upd, 0));
    },
    onSubmit: async (form, data) => {
      const other = collectLines(form, 'other').filter((o) => o.label.trim() || o.amount);
      await app.call('POST', `/subcontracts/${id}/bill`, { upTo: data.upTo, note: data.note, other });
      app.toast('RA bill certified. Its measurements are now locked.');
    },
  });
}

function printBill(app, billId) {
  const { db } = app;
  const b = db.raBills.find((x) => x.id === billId);
  const sc = db.subcontracts.find((x) => x.id === b.subcontractId);
  const row = (label, v, bold = false) => `<tr${bold ? ' class="tot"' : ''}><td colspan="5" class="n">${esc(label)}</td><td class="n">${esc(money(v, { cents: true }))}</td></tr>`;
  printDoc(b.no, `<h1>Running Account Bill ${esc(b.no)}</h1><div>${esc(db.project.name)} · ${esc(db.project.location || '')}</div>
    <table class="kv"><tr><td>Subcontractor</td><td><b>${esc(sc.name)}</b></td><td>Bill date</td><td><b>${fmtDate(b.date, { year: true })}</b></td></tr>
    <tr><td>PAN</td><td>${esc(sc.pan || 'Not provided')}</td><td>Work measured up to</td><td><b>${fmtDate(b.upTo, { year: true })}</b></td></tr>
    <tr><td>GSTIN</td><td>${esc(sc.gstin || 'Unregistered')}</td><td>Scope</td><td>${esc(sc.scope || '')}</td></tr></table>
    <table><thead><tr><th>Code</th><th>Description</th><th class="n">Previous</th><th class="n">This bill</th><th class="n">Rate</th><th class="n">Amount</th></tr></thead><tbody>
    ${b.items.map((x) => `<tr><td>${esc(x.code)}</td><td>${esc(x.description)}</td><td class="n">${qty(x.prevQty)}</td><td class="n">${qty(x.qty)} ${esc(x.unit)}</td><td class="n">${esc(money(x.rate, { cents: true }))}</td><td class="n">${esc(money(x.amount, { cents: true }))}</td></tr>`).join('')}
    ${row('Gross value of work', b.gross, true)}${b.gst ? row(`Add GST ${b.gstPct}%`, b.gst) : ''}${row(`Less TDS ${b.tdsRate}%${b.tdsBase !== b.gross ? ` on ${money(b.tdsBase)}` : ''}`, -b.tds)}${row(`Less retention ${b.retentionPct}%`, -b.retention)}${b.advanceRecovery ? row('Less mobilisation advance recovery', -b.advanceRecovery) : ''}${b.other.map((o) => row(`Less ${o.label}`, -o.amount)).join('')}${row('Net payable', b.net, true)}
    </tbody></table>
    <p>Cumulative gross to date ${esc(money(b.cumulativeGross))} · retention held to date ${esc(money(b.retentionHeld))}${b.note ? ` · ${esc(b.note)}` : ''}</p>
    <div class="sig"><div>Measured by (site engineer)</div><div>Checked by (project manager)</div><div>Subcontractor</div></div>`);
}

export default {
  id: 'subcontracts',
  label: 'Subcontracts',
  icon: 'coins',
  render,
  drawers: { subcontract: scDrawer },
  badge: (app) => {
    const n = (app.db.raBills || []).filter((b) => b.status !== 'paid').length;
    return n && app.can('billing') ? { n, kind: 'warn', title: 'RA bills certified but not paid' } : null;
  },
  actions: {
    'sc-new': (app) => scForm(app, null),
    'sc-edit': (app, el) => scForm(app, el.dataset.id),
    'mb-new': (app, el) => mbForm(app, el.dataset.id),
    'ra-new': (app, el) => raForm(app, el.dataset.id),
    'ra-print': (app, el) => printBill(app, el.dataset.id),
    'ra-paid': (app, el) => {
      const b = app.db.raBills.find((x) => x.id === el.dataset.id);
      app.modal({
        title: `Mark ${b.no} paid`,
        body: String(html`<div class="form">${field('Paid on', input('paidDate', app.d.today, { type: 'date', required: true, max: app.d.today }))}${field('Reference', input('paidRef', '', { placeholder: 'UTR / cheque no.' }))}<p class="small muted field full">Net ${money(b.net)}. This only records the payment; it doesn't make it.</p></div>`),
        submitLabel: 'Mark paid',
        onSubmit: async (form, data) => {
          await app.call('POST', `/raBills/${b.id}`, { action: 'paid', ...data });
          app.toast(`${b.no} marked paid.`);
        },
      });
    },
    'ra-cancel': async (app, el) => {
      const b = app.db.raBills.find((x) => x.id === el.dataset.id);
      if (!(await app.confirm({ title: `Cancel ${b.no}?`, message: 'Its measurements go back to unbilled so the bill can be prepared again.', confirmLabel: 'Cancel bill', danger: true }))) return;
      await app.mutate('POST', `/raBills/${b.id}`, { action: 'cancel' }, `${b.no} cancelled.`);
    },
    'mb-delete': async (app, el) => {
      if (!(await app.confirm({ title: 'Delete this measurement?', message: 'Only unbilled measurements can be deleted.', confirmLabel: 'Delete', danger: true }))) return;
      await app.mutate('DELETE', `/measurements/${el.dataset.id}`, undefined, 'Measurement deleted.');
    },
  },
};
