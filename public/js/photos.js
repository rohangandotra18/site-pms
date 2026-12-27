// Site photos on tasks, diary entries, QC records and purchase orders (deliveries): a thumbnail grid plus upload.
// Phones take 3–8 MB photos; we shrink them to ~1600 px JPEG first, so they upload on weak site data.

import { html, icon, fmtDateTime } from './ui.js';
import { t as tr } from './i18n.js';
import { uploadRules } from './uploads.js';

const locName = (app, id) => {
  const l = (app.db.locations || []).find((x) => x.id === id);
  return l ? [l.block, l.name].filter(Boolean).join(' · ') : '';
};
/** Category (and, where the record has no floor of its own, floor) pickers from the project's photo standards. */
export function photoTagFields(app, refType) {
  const rules = uploadRules(app.db.project).photos;
  const locs = app.db.locations || [];
  const needFloor = refType !== 'tasks' && refType !== 'inspections' && refType !== 'purchaseOrders' && locs.length;
  return html`<select data-photo-category aria-label="${tr('Category')}">${rules.categories.map((c) => html`<option value="${c}">${tr(c)}</option>`)}</select>
    ${needFloor ? html`<select data-photo-floor aria-label="${tr('Floor')}"><option value="">${rules.requireLocation ? tr('Floor (required)…') : tr('Floor (optional)…')}</option>${locs.map((l) => html`<option value="${l.id}">${locName(app, l.id)}</option>`)}</select>` : ''}`;
}

const MAX_SIDE = 1600;
const QUALITY = 0.8;

/** Thumbnails + "Add photos" for one record. refType: 'tasks' | 'dailyLogs' | 'purchaseOrders' | 'inspections'. */
export function photoSection(app, refType, refId, { title = 'Photos', canAdd = false, hint = '' } = {}) {
  title = tr(title);
  hint = hint && tr(hint);
  const list = (app.db.photos || []).filter((p) => p.refType === refType && p.refId === refId).sort((a, b) => a.takenAt.localeCompare(b.takenAt));
  const me = app.user?.id;
  return html`<div class="section"><h3>${title}${list.length ? ` (${list.length})` : ''}</h3>
    ${list.length
      ? html`<div class="photo-grid">${list.map((p) => html`<figure class="photo">
          <a href="/files/${p.file}" target="_blank" rel="noopener" title="Open full size"><img src="/files/${p.file}" alt="${p.caption || 'Site photo'}" loading="lazy"></a>
          <figcaption>${p.caption ? html`<b>${p.caption}</b>` : ''}${p.category || p.locationId ? html`<span>${[p.category, locName(app, p.locationId)].filter(Boolean).join(' · ')}</span>` : ''}<span>${fmtDateTime(p.takenAt)} · ${app.userName(p.uploadedBy)}</span>${p.lat != null ? html`<a href="https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}#map=18/${p.lat}/${p.lon}" target="_blank" rel="noopener">${icon('mapPin')}${p.lat}, ${p.lon}</a>` : ''}</figcaption>
          ${canAdd || p.uploadedBy === me ? html`<button type="button" class="btn sm ghost icon danger photo-del" data-action="photo-delete" data-id="${p.id}" aria-label="Delete photo">${icon('trash')}</button>` : ''}
        </figure>`)}</div>`
      : html`<div class="muted small">${hint || tr('No photos yet.')}</div>`}
    ${canAdd
      ? html`<div class="photo-add">
          <input type="text" placeholder="${uploadRules(app.db.project).photos.requireCaption ? tr('Caption (required), e.g. Challan 4521 / Slab before pour') : tr('Caption (optional), e.g. Challan 4521 / Slab before pour')}" data-photo-caption aria-label="Photo caption">
          ${photoTagFields(app, refType)}
          <label class="checkbox small"><input type="checkbox" data-photo-gps>${tr('Add location')}</label>
          <label class="btn sm">${icon('plus')}${tr('Add photos')}<input type="file" accept="image/*" capture="environment" multiple hidden data-change="photo-upload" data-ref-type="${refType}" data-ref-id="${refId}"></label>
          <span class="small muted" data-photo-status></span>
        </div>`
      : ''}
  </div>`;
}

/** Shrink to MAX_SIDE and re-encode as JPEG. Falls back to the original file if the browser can't decode it. */
async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.type === 'image/jpeg' && file.size < 600 * 1024) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close?.();
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', QUALITY));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

const position = () =>
  new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition((p) => resolve(p.coords), () => resolve(null), { timeout: 8000, maximumAge: 60000 });
  });

/**
 * Shrink and upload photos to one record, one at a time. With no signal each photo is kept on the phone
 * and sent later (the offline queue). Returns { done, queued }; throws on the first rejected photo.
 */
export async function uploadPhotos(app, files, { refType, refId, caption = '', coords = null, category = '', locationId = '', onStatus = () => {} }) {
  const rules = uploadRules(app.db.project).photos;
  if (rules.requireCaption && !caption) throw new Error(tr('Add a caption saying what the photo shows.'));
  if (rules.requireLocation && !locationId && refType === 'dailyLogs' && (app.db.locations || []).length) throw new Error(tr('Choose the floor the photo was taken on.'));
  let done = 0;
  let queuedN = 0;
  try {
    for (const f of files) {
      onStatus(tr('Uploading {i} of {n}…', { i: done + 1, n: files.length }));
      const blob = await shrink(f);
      const type = blob.type || f.type;
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) throw new Error(`${f.name}: use a JPG, PNG or WebP photo.`);
      const r = await app.call('POST', '/photos', blob, {
        'Content-Type': type,
        'X-Ref-Type': refType,
        'X-Ref-Id': refId,
        'X-Caption': encodeURIComponent(caption),
        ...(category ? { 'X-Category': encodeURIComponent(category) } : {}),
        ...(locationId ? { 'X-Location': locationId } : {}),
        'X-Taken-At': new Date(f.lastModified || Date.now()).toISOString(),
        ...(coords ? { 'X-Lat': String(coords.latitude), 'X-Lon': String(coords.longitude) } : {}),
      });
      done++;
      if (r.queued) queuedN++;
    }
  } catch (e) {
    e.done = done;
    throw e;
  } finally {
    onStatus('');
  }
  return { done, queued: queuedN };
}

export { position };

export const photoActions = {
  'photo-upload': async (app, el) => {
    const files = [...el.files];
    if (!files.length) return;
    const box = el.closest('.photo-add');
    const status = box.querySelector('[data-photo-status]');
    const caption = box.querySelector('[data-photo-caption]').value.trim();
    const category = box.querySelector('[data-photo-category]')?.value || '';
    const locationId = box.querySelector('[data-photo-floor]')?.value || '';
    const coords = box.querySelector('[data-photo-gps]').checked ? await position() : null;
    try {
      const r = await uploadPhotos(app, files, { refType: el.dataset.refType, refId: el.dataset.refId, caption, category, locationId, coords, onStatus: (m) => { if (status.isConnected) status.textContent = m; } });
      if (!r.queued) app.toast(tr('{n} photos added.', { n: r.done }));
    } catch (e) {
      app.toast(`${e.done ? `${e.done} added, then: ` : ''}${e.message}`, 'error');
    }
  },
  'photo-delete': async (app, el) => {
    if (!(await app.confirm({ title: 'Delete this photo?', message: "It's removed for everyone and can't be recovered.", confirmLabel: 'Delete', danger: true }))) return;
    await app.mutate('DELETE', `/photos/${el.dataset.id}`, undefined, 'Photo deleted.');
  },
};
