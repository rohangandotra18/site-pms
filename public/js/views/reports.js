// Reports & photos: every file link in the project (completion reports, quality reports, work order
// sheets…) in one gallery, with the task, floor and date each belongs to. The links themselves live in
// the records' notes, so anything pasted into a note later shows up here too (see ../links.js).

import { html, icon, plural, emptyState } from '../ui.js';
import { projectLinks, linkCard } from '../links.js';

const KINDS = ['Completion report', 'Quality report', 'Work order sheet', 'Other'];
const PAGE = 120;

function render(app) {
  const u = app.ui.reports;
  const all = projectLinks(app);
  const q = (u.q || '').trim().toLowerCase();
  const floors = [...new Set(all.map((l) => l.floor).filter(Boolean))];
  const order = new Map((app.db.locations || []).map((l, i) => [l.name, l.order ?? i]));
  floors.sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999));
  const list = all
    .filter((l) => (!u.kind || l.kind === u.kind) && (!u.floor || l.floor === u.floor) && (!q || `${l.title} ${l.label} ${l.floor}`.toLowerCase().includes(q)))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const shown = u.all ? list : list.slice(0, PAGE);
  const count = (k) => all.filter((l) => l.kind === k).length;
  return html`
    <div class="page-head">
      <div><h1>Reports & photos</h1><p>Every completion report, quality report and work order sheet linked in this project, newest first. Click one to open it in Google Drive.</p></div>
    </div>
    <div class="tiles">
      ${KINDS.filter((k) => count(k)).map((k) => html`<div class="tile clickable" data-action="ui-set" data-key="reports.kind" data-value="${u.kind === k ? '' : k}"><div class="label">${icon(k === 'Work order sheet' ? 'file' : k === 'Other' ? 'link' : 'camera')}${k}s</div><div class="value">${count(k)}</div><div class="foot">${u.kind === k ? 'showing only these — click to show all' : 'click to show only these'}</div></div>`)}
    </div>
    <div class="notice"><span>${icon('info')}</span><div>The files are stored in your Google Drive. A preview shows when you're signed in (in this browser) to a Google account that can open the file. Otherwise you'll see an icon, and clicking it still opens the file.</div></div>
    <div class="toolbar">
      <label class="search">${icon('search')}<input type="search" placeholder="Search task, floor or report" value="${u.q || ''}" data-input="ui-set" data-key="reports.q" aria-label="Search reports"></label>
      <select data-change="ui-set" data-key="reports.kind" aria-label="Kind"><option value="">All kinds</option>${KINDS.map((k) => html`<option value="${k}" ${u.kind === k ? 'selected' : ''}>${k}s</option>`)}</select>
      ${floors.length ? html`<select data-change="ui-set" data-key="reports.floor" aria-label="Floor"><option value="">All floors</option>${floors.map((f) => html`<option value="${f}" ${u.floor === f ? 'selected' : ''}>${f}</option>`)}</select>` : ''}
      <span class="muted small">${plural(list.length, 'file')}</span>
    </div>
    ${list.length
      ? html`<div class="card"><div class="card-body"><div class="link-grid">${shown.map((l) => linkCard(l, { showRecord: true }))}</div>
          ${list.length > shown.length ? html`<div style="margin-top:12px"><button class="btn" data-action="ui-set" data-key="reports.all" data-value="1">Show all ${list.length}</button></div>` : ''}</div></div>`
      : emptyState(all.length ? 'Nothing matches.' : 'No report links in this project yet.', all.length ? '' : 'Links pasted into task notes, QC records, work orders or purchase orders appear here.', 'camera')}`;
}

export default {
  id: 'reports',
  label: 'Reports & photos',
  icon: 'camera',
  defaults: { q: '', kind: '', floor: '', all: '' },
  render,
};
