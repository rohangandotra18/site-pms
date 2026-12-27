// Quick search (Ctrl/Cmd + K, or "/"): jump to any page, or find a task, work order, material,
// purchase order, vendor, drawing, worker, indent or action item by number or name and open it.
import { html, raw, icon, esc } from './ui.js';

const MAX_PER_GROUP = 6;

/**
 * Record sources. `view` is the page that must be open to this person for its records to show;
 * `open` is how a hit is opened (a drawer type, or a function).
 */
const SOURCES = [
  { key: 'tasks', label: 'Tasks', view: 'schedule', ic: 'schedule', list: (db) => db.tasks, no: (r) => r.no, name: (r) => r.name, meta: (r, app) => app.d.phases.get(r.phaseId)?.name || '', drawer: 'task' },
  { key: 'workOrders', label: 'Work orders', view: 'workorders', ic: 'workorders', list: (db) => db.workOrders, no: (r) => r.no, name: (r) => r.title, meta: (r, app) => app.d.tasks.get(r.taskId)?.name || '', drawer: 'wo' },
  { key: 'items', label: 'Materials', view: 'inventory', ic: 'inventory', list: (db) => db.items, no: (r) => r.no, name: (r) => r.name, meta: (r) => r.category || '', drawer: 'item' },
  { key: 'purchaseOrders', label: 'Purchase orders', view: 'purchasing', ic: 'purchasing', list: (db) => db.purchaseOrders, no: (r) => r.no, name: (r, app) => app.d.vendors.get(r.vendorId)?.name || 'Purchase order', meta: (r) => r.notes || '', drawer: 'po' },
  { key: 'indents', label: 'Indents', view: 'indents', ic: 'inbox', list: (db) => db.indents || [], no: (r) => r.no, name: (r) => r.purpose || 'Site request', meta: () => '', drawer: 'indent' },
  { key: 'vendors', label: 'Vendors', view: 'vendors', ic: 'vendors', list: (db) => db.vendors, no: (r) => r.no, name: (r) => r.name, meta: (r) => r.category || '', drawer: 'vendor' },
  { key: 'drawings', label: 'Drawings', view: 'drawings', ic: 'drawings', list: (db) => db.drawings, no: (r) => r.no, name: (r) => r.title, meta: (r) => r.discipline || '', go: (r) => `#/drawings/${encodeURIComponent(r.id)}` },
  { key: 'workers', label: 'Workers', view: 'workforce', ic: 'hardhat', list: (db) => db.workers, no: (r) => r.no, name: (r) => r.name, meta: (r) => r.trade || '', drawer: 'worker' },
  { key: 'subcontracts', label: 'Subcontracts', view: 'subcontracts', ic: 'file', list: (db) => db.subcontracts || [], no: (r) => r.no, name: (r) => r.name, meta: (r) => r.scope || '', drawer: 'subcontract' },
  { key: 'actions', label: 'Action items', view: 'mywork', ic: 'task', list: (db) => db.actions || [], no: (r) => r.no, name: (r) => r.title, meta: (r, app) => (r.assigneeId ? app.userName(r.assigneeId) : ''), drawer: 'action' },
];

let state = null; // { app, pages, hits, sel, input, root, back }

/** Score a hit: lower is better; -1 = no match. Number matches beat name matches, starts beat contains. */
function score(q, no, name, meta) {
  const n = String(no || '').toLowerCase();
  const nm = String(name || '').toLowerCase();
  if (!q) return 0;
  if (n === q) return 0;
  if (n.startsWith(q)) return 1;
  if (nm.startsWith(q)) return 2;
  if (nm.split(/[\s—\-/,(]+/).some((w) => w.startsWith(q))) return 3;
  if (n.includes(q) || nm.includes(q)) return 4;
  const words = q.split(/\s+/).filter(Boolean);
  const hay = `${n} ${nm} ${String(meta || '').toLowerCase()}`;
  if (words.length > 1 && words.every((w) => hay.includes(w))) return 5;
  if (hay.includes(q)) return 6;
  return -1;
}

function search(q) {
  const { app, pages, commands } = state;
  q = q.trim().toLowerCase();
  const groups = [];
  // Quick actions ("New task", "Assign work"…): shown first, and matched by name when typing.
  const cmdHits = (commands || [])
    .map((c) => ({ c, s: q ? score(q, '', c.label, c.keywords || '') : 0 }))
    .filter((x) => x.s >= 0 && (!q || x.s <= 6))
    .sort((a, b) => a.s - b.s)
    .slice(0, q ? 3 : 8)
    .map(({ c }) => ({ kind: 'command', ic: c.icon, title: c.label, meta: c.hint || '', run: c.run }));
  if (cmdHits.length) groups.push({ label: 'Quick actions', hits: cmdHits });
  const pageHits = pages
    .map((p) => ({ p, s: q ? score(q, '', p.label, p.group) : 0 }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s)
    .slice(0, q ? 5 : 40)
    .map(({ p }) => ({ kind: 'page', ic: p.icon, title: p.label, meta: p.group || '', run: () => app.go(`#/${p.id}`) }));
  if (pageHits.length) groups.push({ label: q ? 'Pages' : 'Go to', hits: pageHits });
  if (q) {
    for (const src of SOURCES) {
      if (!app.canView(src.view)) continue;
      const hits = [];
      for (const r of src.list(app.db) || []) {
        const no = src.no(r);
        const name = src.name(r, app);
        const meta = src.meta(r, app);
        const s = score(q, no, name, meta);
        if (s >= 0) hits.push({ s, r, no, name, meta });
      }
      hits.sort((a, b) => a.s - b.s || String(a.no).localeCompare(String(b.no), undefined, { numeric: true }));
      if (!hits.length) continue;
      groups.push({
        label: src.label,
        more: hits.length > MAX_PER_GROUP ? hits.length - MAX_PER_GROUP : 0,
        hits: hits.slice(0, MAX_PER_GROUP).map(({ r, no, name, meta }) => ({
          kind: src.key,
          ic: src.ic,
          no,
          title: name,
          meta,
          run: () => (src.go ? app.go(src.go(r)) : app.openDrawer(src.drawer, r.id, { replace: true })),
        })),
      });
    }
  }
  return groups;
}

function highlight(text, q) {
  const s = String(text ?? '');
  q = q.trim();
  if (!q) return esc(s);
  const i = s.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return esc(s);
  return `${esc(s.slice(0, i))}<mark>${esc(s.slice(i, i + q.length))}</mark>${esc(s.slice(i + q.length))}`;
}

function draw() {
  const q = state.input.value;
  const groups = search(q);
  state.hits = groups.flatMap((g) => g.hits);
  state.sel = Math.min(state.sel, Math.max(0, state.hits.length - 1));
  let i = 0;
  const list = state.root.querySelector('.cmdk-list');
  list.innerHTML = groups.length
    ? String(html`${groups.map(
        (g) => html`<div class="cmdk-group" role="presentation"><div class="cmdk-label">${g.label}${g.more ? html`<span>+${g.more} more — keep typing</span>` : ''}</div>${g.hits.map((h) => {
          const idx = i++;
          return html`<button type="button" class="cmdk-item ${idx === state.sel ? 'on' : ''}" role="option" id="cmdk-${idx}" aria-selected="${idx === state.sel ? 'true' : 'false'}" data-idx="${idx}">
            <span class="cmdk-ic">${icon(h.ic)}</span>
            <span class="cmdk-text">${h.no ? html`<span class="cmdk-no">${raw(highlight(h.no, q))}</span>` : ''}<span class="cmdk-title">${raw(highlight(h.title, q))}</span>${h.meta ? html`<span class="cmdk-meta">${h.meta}</span>` : ''}</span>
            <span class="cmdk-go">${icon(h.kind === 'page' ? 'arrowRight' : h.kind === 'command' ? 'plus' : 'corner')}</span>
          </button>`;
        })}</div>`,
      )}`)
    : String(html`<div class="cmdk-empty">${icon('search')}<b>Nothing matches “${q.trim()}”.</b><span>Try a number like T-012 or WO-004, or part of a name.</span></div>`);
  state.input.setAttribute('aria-activedescendant', state.hits.length ? `cmdk-${state.sel}` : '');
}

function move(delta) {
  if (!state.hits.length) return;
  state.sel = (state.sel + delta + state.hits.length) % state.hits.length;
  state.root.querySelectorAll('.cmdk-item').forEach((el) => {
    const on = Number(el.dataset.idx) === state.sel;
    el.classList.toggle('on', on);
    el.setAttribute('aria-selected', on ? 'true' : 'false');
    if (on) el.scrollIntoView({ block: 'nearest' });
  });
  state.input.setAttribute('aria-activedescendant', `cmdk-${state.sel}`);
}

function choose(idx) {
  const hit = state?.hits[idx];
  if (!hit) return;
  closePalette({ refocus: false });
  hit.run();
}

export function closePalette({ refocus = true } = {}) {
  if (!state) return;
  const { root, back } = state;
  state = null;
  root.remove();
  if (refocus && back?.isConnected) back.focus();
}

export const paletteOpen = () => !!state;

/**
 * Open the quick search. pages: [{ id, label, icon, group }] — the pages this person can open.
 */
export function openPalette(app, pages, initial = '', commands = []) {
  if (state) return state.input.focus();
  const root = document.createElement('div');
  root.className = 'cmdk-wrap';
  root.innerHTML = String(html`<div class="cmdk" role="dialog" aria-modal="true" aria-label="Quick search">
    <div class="cmdk-search">${icon('search')}<input type="text" role="combobox" aria-expanded="true" aria-controls="cmdk-list" aria-autocomplete="list" placeholder="Search tasks, work orders, materials, POs, vendors, drawings…" autocomplete="off" spellcheck="false"><kbd>Esc</kbd></div>
    <div class="cmdk-list" id="cmdk-list" role="listbox"></div>
    <div class="cmdk-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div>
  </div>`);
  document.body.append(root);
  const input = root.querySelector('input');
  state = { app, pages, commands, hits: [], sel: 0, input, root, back: document.activeElement };
  input.value = initial;
  input.addEventListener('input', () => {
    state.sel = 0;
    draw();
  });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown') { ev.preventDefault(); move(1); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); move(-1); }
    else if (ev.key === 'Enter') { ev.preventDefault(); choose(state.sel); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closePalette(); }
    else if (ev.key === 'Tab') ev.preventDefault();
  });
  root.addEventListener('mousedown', (ev) => {
    if (ev.target === root) {
      ev.preventDefault();
      closePalette();
    }
  });
  root.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const item = ev.target.closest('.cmdk-item');
    if (item) choose(Number(item.dataset.idx));
  });
  root.addEventListener('mousemove', (ev) => {
    const item = ev.target.closest('.cmdk-item');
    if (!item || Number(item.dataset.idx) === state.sel) return;
    state.sel = Number(item.dataset.idx);
    root.querySelectorAll('.cmdk-item').forEach((el) => el.classList.toggle('on', el === item));
  });
  draw();
  input.focus();
}
