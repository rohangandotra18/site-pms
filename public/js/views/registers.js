// Sheet registers: tables kept as they were in the Google Sheets the project used before (drawing
// requests to consultants, the old step-by-step task log, store planning, indent forms…), for the
// information that has no screen of its own in the app. Read-only; stored in the project's `registers`.

import { html, icon, plural, emptyState } from '../ui.js';
import { linkify } from '../links.js';

const PAGE = 300;

function render(app) {
  const u = app.ui.registers;
  const regs = app.db.registers || [];
  if (!regs.length) {
    return html`<div class="page-head"><div><h1>Sheet registers</h1><p>Tables brought over from the project's Google Sheets.</p></div></div>
      ${emptyState('No registers in this project.', 'Registers are added when a project is imported from Google Sheets.', 'layers')}`;
  }
  const reg = regs.find((r) => r.id === u.id) || regs[0];
  const groups = [...new Set(regs.map((r) => r.group || 'Other'))];
  const q = (u.q || '').trim().toLowerCase();
  const rows = q ? reg.rows.filter((r) => r.join(' ').toLowerCase().includes(q)) : reg.rows;
  const shown = u.all ? rows : rows.slice(0, PAGE);
  const wide = new Set(reg.columns.map((c, i) => (/drawing asked|description|item$|^task$|asked for/i.test(c) ? i : -1)).filter((i) => i >= 0));
  const isNum = reg.columns.map((_, i) => reg.rows.length > 0 && reg.rows.every((r) => r[i] === '' || typeof r[i] === 'number'));
  const cell = (v) => (typeof v === 'string' && /^https?:\/\//.test(v) ? linkify(v) : v === '' ? html`<span class="muted">—</span>` : typeof v === 'number' ? v.toLocaleString('en-IN') : v);

  return html`
    <div class="page-head">
      <div><h1>Sheet registers</h1><p>Information brought over from the Google Sheets that has no screen of its own in the app. Read-only.</p></div>
    </div>
    <div class="reg-pick">${groups.map((g) => html`<div class="nav-label" style="margin:10px 0 6px">${g}</div><div class="seg wrap">${regs.filter((r) => (r.group || 'Other') === g).map((r) => html`<button class="${r.id === reg.id ? 'on' : ''}" data-action="reg-open" data-id="${r.id}">${r.name} <span class="count">${r.rows.length}</span></button>`)}</div>`)}</div>
    <div class="card flush" style="margin-top:16px">
      <div class="card-head"><h2>${reg.name}</h2><span class="sub">${reg.description}</span></div>
      <div class="toolbar" style="padding:0 16px">
        <label class="search">${icon('search')}<input type="search" placeholder="Search this register" value="${u.q || ''}" data-input="ui-set" data-key="registers.q" aria-label="Search register"></label>
        <span class="muted small">${plural(rows.length, 'row')} · from ${reg.source}</span>
      </div>
      ${rows.length
        ? html`<div class="table-wrap reg-table-wrap"><table class="t compact">
          <thead><tr>${reg.columns.map((c, i) => html`<th class="${isNum[i] ? 'num' : ''}">${c}</th>`)}</tr></thead>
          <tbody>${shown.map((r) => html`<tr>${reg.columns.map((_, i) => html`<td class="${[isNum[i] ? 'num' : '', wide.has(i) ? 'wrap' : ''].join(' ')}">${cell(r[i] ?? '')}</td>`)}</tr>`)}</tbody>
        </table></div>
        ${rows.length > shown.length ? html`<div style="padding:12px 16px"><button class="btn" data-action="ui-set" data-key="registers.all" data-value="1">Show all ${rows.length} rows</button></div>` : ''}`
        : emptyState('Nothing matches.')}
    </div>`;
}

export default {
  id: 'registers',
  label: 'Sheet registers',
  icon: 'layers',
  defaults: { id: '', q: '', all: '' },
  render,
  actions: {
    'reg-open': (app, el) => {
      Object.assign(app.ui.registers, { id: el.dataset.id, q: '', all: '' });
      app.render();
    },
  },
};
