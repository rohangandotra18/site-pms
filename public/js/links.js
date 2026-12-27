// Links in notes, instructions and QC records: clickable everywhere, and shown as "Reports & photos"
// cards. Files kept in Google Drive (completion reports, quality reports from the old Google Forms)
// get a thumbnail straight from Google: it only loads for someone signed in to a Google account that
// can open the file, so every card also works as a plain link, and a thumbnail that can't load is hidden.

import { html, raw, esc, icon, fmtDate } from './ui.js';

const URL_RE = /https?:\/\/[^\s<>"')]+/g;

/** Text with every web address turned into a link that opens in a new tab (the address shortened for display). */
export function linkify(text) {
  const s = String(text ?? '');
  let out = '';
  let last = 0;
  for (const m of s.matchAll(URL_RE)) {
    out += esc(s.slice(last, m.index));
    out += `<a href="${esc(m[0])}" target="_blank" rel="noopener noreferrer">${esc(shortUrl(m[0]))}</a>`;
    last = m.index + m[0].length;
  }
  return raw(out + esc(s.slice(last)));
}

function shortUrl(url) {
  const d = driveId(url);
  if (d) return /docs\.google\.com\/spreadsheets/.test(url) ? 'Google Sheet' : 'Google Drive file';
  try {
    const u = new URL(url);
    return u.host + (u.pathname.length > 1 ? '/…' : '');
  } catch {
    return url;
  }
}

/** The Google Drive file id in a Drive / Docs link, or null. */
export function driveId(url) {
  const m = /[?&]id=([\w-]{20,})/.exec(url) || /\/d\/([\w-]{20,})/.exec(url);
  return m && /google\.com/.test(url) ? m[1] : null;
}

/**
 * Links found in a piece of text. A line written as "Completion report (2025-04-15): https://…"
 * gives the label and date; any other address is labelled by its line's text.
 */
export function extractLinks(text) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    for (const m of line.matchAll(URL_RE)) {
      const before = line.slice(0, m.index).replace(/[:\s]+$/, '');
      const dm = /^(.*?)\s*\((\d{4}-\d{2}-\d{2})\)\s*$/.exec(before);
      const label = (dm ? dm[1] : before).trim().replace(/^.*\.\s+/, '') || (driveId(m[0]) ? 'Google Drive file' : 'Link');
      out.push({ url: m[0], label, date: dm ? dm[2] : '' });
    }
  }
  return out;
}

const kindOf = (l) => (/quality/i.test(l.label) ? 'Quality report' : /completion/i.test(l.label) ? 'Completion report' : /work order/i.test(l.label) || /spreadsheets/.test(l.url) ? 'Work order sheet' : 'Other');

/** Every link in the project, with the record it belongs to. */
export function projectLinks(app) {
  const { db } = app;
  const tasks = new Map(db.tasks.map((t) => [t.id, t]));
  const loc = new Map((db.locations || []).map((l) => [l.id, l.name]));
  const out = [];
  const seen = new Set();
  const add = (links, ref) => {
    for (const l of links) {
      const key = `${ref.type}|${ref.id}|${l.url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...l, kind: kindOf(l), ...ref });
    }
  };
  for (const t of db.tasks) add(extractLinks(t.notes), { type: 'task', id: t.id, title: `${t.no} ${t.name}`, floor: loc.get(t.locationId) || '' });
  for (const r of db.inspections || []) {
    const t = tasks.get(r.taskId);
    if (t) add(extractLinks(r.notes).map((l) => ({ ...l, date: l.date || r.date, label: /quality/i.test(l.label) ? l.label : 'Quality report' })), { type: 'task', id: t.id, title: `${t.no} ${t.name}`, floor: loc.get(t.locationId) || '' });
  }
  for (const w of db.workOrders || []) add(extractLinks(w.instructions).map((l) => ({ ...l, label: /sheet/i.test(l.label) ? 'Work order sheet' : l.label, date: l.date || w.startDate })), { type: 'wo', id: w.id, title: `${w.no} ${w.title}`, floor: loc.get(tasks.get(w.taskId)?.locationId) || '' });
  for (const p of db.purchaseOrders || []) add(extractLinks(p.notes), { type: 'po', id: p.id, title: p.no, floor: '' });
  return out;
}

/** One link as a card: a Drive thumbnail when the viewer's Google account can see it, else an icon. */
export function linkCard(l, { showRecord = false } = {}) {
  const id = driveId(l.url);
  const isFile = id && /drive\.google\.com/.test(l.url);
  return html`<figure class="link-card">
    <a class="link-thumb" href="${l.url}" target="_blank" rel="noopener noreferrer" title="Open in a new tab">
      <span class="link-icon">${icon(isFile ? 'camera' : 'link')}</span>
      ${isFile ? html`<img src="https://drive.google.com/thumbnail?id=${id}&sz=w400" alt="" loading="lazy" referrerpolicy="no-referrer" data-drive-thumb>` : ''}
    </a>
    <figcaption><a href="${l.url}" target="_blank" rel="noopener noreferrer"><b>${l.label}</b></a>
      <span>${[l.date ? fmtDate(l.date) : '', isFile ? 'Google Drive' : shortUrl(l.url)].filter(Boolean).join(' · ')}</span>
      ${showRecord ? html`<span class="link-rec" data-action="open" data-type="${l.type}" data-id="${l.id}" role="button" tabindex="0">${l.title}${l.floor ? ` · ${l.floor}` : ''}</span>` : ''}
    </figcaption>
  </figure>`;
}

/** The "Reports & photos" section of a drawer, from one or more pieces of text. Empty when there are no links. */
export function linksSection(texts, { title = 'Reports & photos' } = {}) {
  const seen = new Set();
  const links = texts.flatMap((t) => (typeof t === 'string' ? extractLinks(t) : t)).filter((l) => !seen.has(l.url) && seen.add(l.url));
  if (!links.length) return '';
  return html`<div class="section"><h3>${title} (${links.length})</h3>
    <div class="link-grid">${links.map((l) => linkCard(l))}</div>
    <div class="muted small" style="margin-top:6px">Files open in Google Drive. Previews show when you're signed in to a Google account that can see them.</div>
  </div>`;
}

// A Drive thumbnail that can't load (no access, not signed in) is removed, leaving the icon card.
if (typeof document !== 'undefined') {
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (img instanceof HTMLImageElement && img.hasAttribute('data-drive-thumb')) img.remove();
  }, true);
  document.addEventListener('load', (e) => {
    const img = e.target;
    // Google answers a file it won't show with a tiny placeholder instead of an error.
    if (!(img instanceof HTMLImageElement) || !img.hasAttribute('data-drive-thumb')) return;
    if (img.naturalWidth < 24) img.remove();
    else img.classList.add('ok');
  }, true);
}
