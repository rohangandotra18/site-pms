import { html, raw, esc, icon, pill, revPill, taskPill, avatar, fmtDate, fmtDateTime, timeAgo, plural, field, input, select, textarea, checklist, asArray, emptyState, withOrig } from '../ui.js';

import { uploadRules, numberExample, numberRegex, DRAWING_TYPES } from '../uploads.js';
import { locationList, locationLabel } from './floors.js';

/** Discipline names: the project's list, plus any still used by older drawings. */
const disciplinesOf = (app) => [...new Set([...uploadRules(app.db.project).drawings.disciplines.map((x) => x.name), ...app.db.drawings.map((dw) => dw.discipline)])];
const acceptOf = (rules) => rules.drawings.types.map((t) => `.${t}${t === 'jpg' ? ',.jpeg' : ''},${DRAWING_TYPES[t]}`).join(',');
const typesText = (rules) => rules.drawings.types.map((t) => t.toUpperCase()).join(', ');
const floorsOf = (app, dw) => (dw.locationIds || []).map((id) => locationLabel((app.db.locations || []).find((l) => l.id === id))).filter(Boolean);
const isImage = (rev) => rev && rev.mime && rev.mime.startsWith('image/');
const clampScale = (s) => Math.min(8, Math.max(0.05, s));

// ---------------------------------------------------------------------------------------
// Register

function registerView(app) {
  const { db, d } = app;
  const u = app.ui.drawings;
  const q = (u.q || '').trim().toLowerCase();
  const discs = disciplinesOf(app).filter((x) => db.drawings.some((dw) => dw.discipline === x));
  const list = db.drawings
    .filter((dw) => !u.disc || dw.discipline === u.disc)
    .filter((dw) => !u.status || d.drawingStatus(dw) === u.status)
    .filter((dw) => !u.floor || (dw.locationIds || []).includes(u.floor))
    .filter((dw) => !q || `${dw.no} ${dw.title} ${dw.level} ${dw.discipline} ${floorsOf(app, dw).join(' ')} ${dw.gridRef || ''}`.toLowerCase().includes(q))
    .sort((a, b) => a.no.localeCompare(b.no, undefined, { numeric: true }));
  const forReview = db.drawings.filter((dw) => d.drawingStatus(dw) === 'for_review');
  const changes = db.drawings.filter((dw) => d.drawingStatus(dw) === 'changes_requested');
  const openComments = db.drawingComments.filter((c) => c.status === 'open').length;

  return html`
    <div class="page-head">
      <div><h1>Architectural plans</h1><p>The drawing register. Open a sheet to zoom and pan, pin comments to exact spots, compare revisions and approve them for construction.</p></div>
      <div class="page-actions">${app.can('drawings') ? html`<button class="btn primary" data-action="dw-new">${icon('upload')}Add drawing</button>` : ''}</div>
    </div>
    ${app.can('drawings_review') && forReview.length ? html`<div class="notice warn" style="margin-bottom:16px">${icon('clock')}<div><b>${plural(forReview.length, 'drawing')} waiting for your review:</b> ${raw(forReview.map((dw) => `<a href="#/drawings/${esc(dw.id)}">${esc(dw.no)} ${esc(dw.title)}</a>`).join(', '))}</div></div>` : ''}
    <div class="tiles">
      <div class="tile"><div class="label">${icon('drawings')}Sheets in register</div><div class="value">${db.drawings.length}</div><div class="foot">${discs.map((x) => `${db.drawings.filter((dw) => dw.discipline === x).length} ${x.toLowerCase()}`).join(' · ') || 'No drawings yet'}</div></div>
      <div class="tile clickable" data-action="ui-set" data-key="drawings.status" data-value="for_review"><div class="label">${icon('clock')}Awaiting review</div><div class="value">${forReview.length}</div><div class="foot">checked by civil / structural engineers</div></div>
      <div class="tile clickable" data-action="ui-set" data-key="drawings.status" data-value="changes_requested"><div class="label">${icon('alertCircle')}Changes requested</div><div class="value">${changes.length}</div><div class="foot">waiting for a new revision</div></div>
      <div class="tile"><div class="label">${icon('message')}Open comments</div><div class="value">${openComments}</div><div class="foot">pinned on sheets across all revisions</div></div>
    </div>
    <div class="toolbar">
      <div class="seg"><button class="${!u.disc ? 'on' : ''}" data-action="ui-set" data-key="drawings.disc" data-value="">All</button>${discs.map((x) => html`<button class="${u.disc === x ? 'on' : ''}" data-action="ui-set" data-key="drawings.disc" data-value="${x}">${x}</button>`)}</div>
      ${(app.db.locations || []).length ? select('floor', [{ value: '', label: 'Any floor' }, ...locationList(app).map((l) => ({ value: l.id, label: locationLabel(l) }))], u.floor || '', { attrs: 'data-change="ui-set" data-key="drawings.floor" aria-label="Floor"' }) : ''}
      ${select('status', [{ value: '', label: 'Any status' }, { value: 'for_review', label: 'Awaiting review' }, { value: 'approved', label: 'Approved' }, { value: 'changes_requested', label: 'Changes requested' }, { value: 'none', label: 'No file yet' }], u.status || '', { attrs: 'data-change="ui-set" data-key="drawings.status" aria-label="Status"' })}
      <label class="search">${icon('search')}<input type="search" placeholder="Search number, title, level" value="${u.q || ''}" data-input="ui-set" data-key="drawings.q" aria-label="Search drawings"></label>
    </div>
    ${list.length
      ? html`<div class="dwg-grid">${list.map((dw) => {
          const rev = d.latestRev(dw);
          const oc = d.openComments(dw);
          return html`<a class="dwg-card" href="#/drawings/${dw.id}">
            <div class="dwg-thumb">${rev ? (isImage(rev) ? html`<img src="/files/${rev.fileId}" alt="${dw.no} ${dw.title}" loading="lazy">` : html`<div class="pdf">${icon('file')}PDF</div>`) : html`<div class="pdf">${icon('upload')}No file yet</div>`}</div>
            <div class="dwg-meta">
              <div class="no"><span>${dw.no}</span><span>${rev ? `Rev ${rev.rev}` : ''}</span></div>
              <div class="ttl">${dw.title}</div>
              <div class="small muted">${dw.discipline}${floorsOf(app, dw).length ? ` · ${floorsOf(app, dw).slice(0, 3).join(', ')}${floorsOf(app, dw).length > 3 ? '…' : ''}` : dw.level ? ` · ${dw.level}` : ''}${dw.sheetSize || dw.scale ? ` · ${[dw.sheetSize, dw.scale].filter(Boolean).join(' ')}` : ''}</div>
              <div class="row">${revPill(d.drawingStatus(dw), true)}${oc ? html`<span class="pill">${icon('message')}${oc}</span>` : ''}${dw.taskIds.length ? html`<span class="pill" data-tip="Linked to ${dw.taskIds.map((t) => d.tasks.get(t)?.no).join(', ')}">${icon('link')}${dw.taskIds.length}</span>` : ''}</div>
            </div>
          </a>`;
        })}</div>`
      : html`<div class="card">${emptyState('No drawings match.', app.can('drawings') ? 'Upload plans as PDF, PNG, JPG or SVG with “Add drawing”.' : '')}</div>`}`;
}

// ---------------------------------------------------------------------------------------
// Viewer

function viewerState(app, dw) {
  const u = app.ui.drawings;
  if (!u.v || u.v.id !== dw.id) {
    const latest = app.d.latestRev(dw);
    u.v = { id: dw.id, rev: latest?.rev || null, scale: 1, tx: 0, ty: 0, natW: 0, natH: 0, placed: false, pinMode: false, pending: null, selected: null, tab: 'comments', compare: false, opacity: 0.5, showResolved: true, draft: '' };
  }
  if (u.v.rev && !dw.revisions.some((r) => r.rev === u.v.rev)) u.v.rev = app.d.latestRev(dw)?.rev || null;
  if (!u.v.rev && dw.revisions.length) u.v.rev = app.d.latestRev(dw).rev;
  return u.v;
}

function viewerView(app, dw) {
  const { d } = app;
  const st = viewerState(app, dw);
  const rev = dw.revisions.find((r) => r.rev === st.rev) || null;
  const latest = d.latestRev(dw);
  const idx = rev ? dw.revisions.indexOf(rev) : -1;
  const prev = idx > 0 ? dw.revisions[idx - 1] : null;
  const canCompare = rev && prev && isImage(rev) && isImage(prev);
  const comments = app.db.drawingComments.filter((c) => c.drawingId === dw.id && c.rev === st.rev).sort((a, b) => a.at.localeCompare(b.at));
  const numbered = comments.map((c, i) => ({ ...c, n: i + 1 }));
  const otherRevComments = app.db.drawingComments.filter((c) => c.drawingId === dw.id && c.rev !== st.rev);
  const canReview = app.can('drawings_review') && latest && rev === latest && latest.status !== 'superseded';

  const acts = [];
  if (app.can('drawings')) acts.push(html`<button class="btn" data-action="dw-upload" data-id="${dw.id}">${icon('upload')}${dw.revisions.length ? 'Upload revision' : 'Upload file'}</button>`);
  if (canReview) acts.push(html`<button class="btn ${latest.status === 'for_review' ? 'primary' : ''}" data-action="dw-review" data-id="${dw.id}">${icon('checkCircle')}Review</button>`);
  if (rev) acts.push(html`<a class="btn icon" href="/files/${rev.fileId}" download="${rev.fileName}" data-tip="Download rev ${rev.rev}" aria-label="Download">${icon('download')}</a>`);

  const transform = st.placed ? `width:${st.natW}px;height:${st.natH}px;transform:translate(${st.tx}px,${st.ty}px) scale(${st.scale});--inv:${1 / st.scale}` : 'visibility:hidden';

  let stage;
  if (!rev) {
    stage = html`<div class="viewer-stage" style="display:grid;place-items:center;cursor:default">${emptyState('No file uploaded for this drawing yet.', app.can('drawings') ? 'Use “Upload file” to add the first revision.' : '')}</div>`;
  } else if (!isImage(rev)) {
    stage = html`<iframe src="/files/${rev.fileId}#view=FitH" title="${dw.no} rev ${rev.rev}"></iframe>`;
  } else {
    const pins = numbered
      .filter((c) => c.x != null && (st.showResolved || c.status === 'open'))
      .map((c) => html`<div class="vpin ${c.status === 'resolved' ? 'resolved' : ''} ${st.selected === c.id ? 'selected' : ''}" style="left:${c.x * 100}%;top:${c.y * 100}%"><button type="button" data-action="dv-select" data-id="${c.id}" data-tip="#${c.n} ${app.userName(c.authorId)}: ${c.text.length > 120 ? `${c.text.slice(0, 120)}…` : c.text}" aria-label="Comment ${c.n}">${raw(pinSvg)}<span>${c.n}</span></button></div>`);
    if (st.pending) pins.push(html`<div class="vpin pending" style="left:${st.pending.x * 100}%;top:${st.pending.y * 100}%"><button type="button" aria-label="New comment location">${raw(pinSvg)}<span>+</span></button></div>`);
    stage = html`<div class="viewer-stage ${st.pinMode ? 'pinning' : ''}" data-stage>
      <div class="viewer-content" data-content style="${transform}">
        <img src="/files/${rev.fileId}" data-img alt="${dw.no} ${dw.title} revision ${rev.rev}" draggable="false">
        ${st.compare && canCompare ? html`<img class="compare" src="/files/${prev.fileId}" data-compare alt="" draggable="false" style="opacity:${st.opacity};mix-blend-mode:multiply">` : ''}
        <div class="viewer-pins">${pins}</div>
      </div>
      ${st.pinMode ? html`<div class="viewer-hint">${pill('info', 'Click a spot on the drawing to pin a comment · Esc to cancel', 'pin')}</div>` : ''}
      ${st.compare && canCompare ? html`<div class="viewer-hint">${pill('info', `Overlaying rev ${prev.rev} on rev ${rev.rev} — use the slider to fade between them`, 'layers')}</div>` : ''}
      <div class="viewer-tools">
        <button class="btn sm ghost icon" data-action="dv-zoom" data-z="out" aria-label="Zoom out" data-tip="Zoom out">${icon('zoomOut')}</button>
        <span class="zoom" data-zoom>${Math.round(st.scale * 100)}%</span>
        <button class="btn sm ghost icon" data-action="dv-zoom" data-z="in" aria-label="Zoom in" data-tip="Zoom in (or scroll / pinch)">${icon('zoomIn')}</button>
        <button class="btn sm ghost icon" data-action="dv-zoom" data-z="fit" aria-label="Fit to screen" data-tip="Fit sheet">${icon('fit')}</button>
        <button class="btn sm ghost" data-action="dv-zoom" data-z="100">1:1</button>
        ${app.can('drawings_comment') ? html`<span class="sep"></span><button class="btn sm ${st.pinMode ? 'active' : 'ghost'}" data-action="dv-pinmode" data-tip="Pin a comment to a spot">${icon('pin')}Pin comment</button>` : ''}
        ${canCompare ? html`<span class="sep"></span><button class="btn sm ${st.compare ? 'active' : 'ghost'}" data-action="dv-compare">${icon('layers')}Compare rev ${prev.rev}</button>${st.compare ? html`<input type="range" min="0" max="1" step="0.05" value="${st.opacity}" data-input="dv-opacity" aria-label="Overlay opacity" style="width:110px">` : ''}` : ''}
      </div>
    </div>`;
  }

  // Side panel
  const commentList = numbered.filter((c) => st.showResolved || c.status === 'open');
  const composer = app.can('drawings_comment') && rev
    ? html`<div class="compose card" style="padding:10px;margin-bottom:12px">
        ${st.pending ? html`<div class="small" style="display:flex;align-items:center;gap:6px;margin-bottom:6px">${icon('pin')}<b>Pinned to a spot on the sheet</b><button class="btn sm ghost" data-action="dv-unpin" style="margin-left:auto">Remove pin</button></div>` : isImage(rev) ? html`<div class="small muted" style="margin-bottom:6px">Tip: use <b>Pin comment</b> to point at an exact spot.</div>` : ''}
        <textarea placeholder="${rev === latest ? 'Comment on this revision…' : `Comment on rev ${rev.rev} (older revision)…`}" data-key="drawings.draft" data-input="dv-draft" aria-label="New comment">${st.draft}</textarea>
        <div class="row"><span class="small muted">${app.user?.name}</span><span style="flex:1"></span><button class="btn sm primary" data-action="dv-post" data-id="${dw.id}">Post comment</button></div>
      </div>`
    : '';
  const commentsTab = html`
    ${composer}
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px"><b class="small">${plural(comments.length, 'comment')} on rev ${st.rev || '—'}</b>
      <label class="small muted" style="display:flex;gap:6px;align-items:center"><input type="checkbox" ${raw(st.showResolved ? 'checked' : '')} data-change="dv-resolved"> Show resolved</label></div>
    ${commentList.length
      ? commentList.map((c) => html`<div class="comment ${c.status === 'resolved' ? 'resolved' : ''} ${st.selected === c.id ? 'selected' : ''}" data-action="dv-select" data-id="${c.id}">
          <div class="head"><span class="pin-no">${c.n}</span><b>${app.userName(c.authorId)}</b><span class="muted">${app.d.roles.get(app.d.users.get(c.authorId)?.roleId)?.name || ''}</span><span class="muted" style="margin-left:auto" title="${fmtDateTime(c.at)}">${timeAgo(c.at)}</span></div>
          <div class="body">${c.text}</div>
          <div class="foot">${c.x == null ? html`<span class="small muted">General comment</span>` : ''}${c.status === 'resolved' ? pill('good', 'Resolved', 'check') : ''}<span style="flex:1"></span>
            ${app.can('drawings_comment') ? html`<button class="btn sm ghost" data-action="dv-resolve" data-id="${c.id}" data-status="${c.status === 'open' ? 'resolved' : 'open'}">${c.status === 'open' ? 'Resolve' : 'Reopen'}</button>` : ''}
            ${c.authorId === app.user?.id || app.can('admin') ? html`<button class="btn sm ghost danger icon" data-action="dv-delete-comment" data-id="${c.id}" aria-label="Delete comment">${icon('trash')}</button>` : ''}
          </div>
        </div>`)
      : html`<div class="muted small" style="padding:8px 0">No comments on this revision${comments.length ? ' (resolved ones hidden)' : ''}.</div>`}
    ${otherRevComments.length ? html`<div class="small muted" style="margin-top:10px">${plural(otherRevComments.length, 'comment')} on other revisions — switch revision above to see them.</div>` : ''}`;

  const tasks = dw.taskIds.map((t) => d.tasks.get(t)).filter(Boolean);
  const infoTab = html`
    <dl class="kv" style="grid-template-columns:110px 1fr">
      <dt>Number</dt><dd class="mono">${dw.no}</dd>
      <dt>Discipline</dt><dd>${dw.discipline}</dd>
      <dt>Floors / block</dt><dd>${floorsOf(app, dw).join(', ') || dw.level || '—'}</dd>
      ${dw.gridRef ? html`<dt>Grid</dt><dd>${dw.gridRef}</dd>` : ''}
      ${dw.sheetSize || dw.scale ? html`<dt>Sheet</dt><dd>${[dw.sheetSize, dw.scale].filter(Boolean).join(' · ')}</dd>` : ''}
      ${dw.consultant ? html`<dt>Prepared by</dt><dd>${dw.consultant}</dd>` : ''}
      ${rev ? html`<dt>Showing</dt><dd>Rev ${rev.rev} · ${rev.fileName}</dd><dt>Uploaded</dt><dd>${fmtDateTime(rev.uploadedAt)} by ${app.userName(rev.uploadedBy)}</dd>` : ''}
      ${rev?.reviewedBy ? html`<dt>Reviewed</dt><dd>${app.userName(rev.reviewedBy)} · ${fmtDateTime(rev.reviewedAt)}${rev.reviewNote ? html`<div class="small ink2" style="margin-top:2px">“${rev.reviewNote}”</div>` : ''}</dd>` : ''}
    </dl>
    ${dw.description ? html`<p class="small ink2">${dw.description}</p>` : ''}
    <div class="section"><h3>Linked tasks ${app.can('drawings') ? html`<button class="btn sm" data-action="dw-edit" data-id="${dw.id}">${icon('edit')}Edit</button>` : ''}</h3>
      ${tasks.length ? html`<div class="list">${tasks.map((t) => html`<div class="list-item click" data-action="open" data-type="task" data-id="${t.id}"><span class="mono muted">${t.no}</span><div class="grow"><div class="title">${t.name}</div></div>${taskPill(d.sched.byId[t.id].state)}</div>`)}</div>` : html`<div class="muted small">Not linked to any task.</div>`}
    </div>
    <div class="section"><h3>Revision history</h3>
      <div class="list">${[...dw.revisions].reverse().map((r) => html`<div class="list-item ${r.rev === st.rev ? '' : 'click'}" ${raw(r.rev === st.rev ? '' : `data-action="dv-rev-pick" data-rev="${esc(r.rev)}"`)}>
        <span class="badge" style="min-width:28px">${r.rev}</span>
        <div class="grow"><div class="title" style="white-space:normal">${r.note || '—'}</div><div class="meta">${fmtDate(r.uploadedAt.slice(0, 10), { year: true })} · ${app.userName(r.uploadedBy)}${r.reviewNote && r.status === 'changes_requested' ? ` · “${r.reviewNote}”` : ''}</div></div>
        ${revPill(r.status, true)}
      </div>`)}</div>
    </div>
    ${app.can('drawings') ? html`<div class="section"><button class="btn ghost danger" data-action="dw-delete" data-id="${dw.id}">${icon('trash')}Delete drawing</button></div>` : ''}`;

  return html`<div class="viewer">
    <div class="viewer-main">
      <div class="viewer-bar">
        <a class="btn ghost icon" href="#/drawings" aria-label="Back to register">${icon('arrowLeft')}</a>
        <div class="ttl"><span>${dw.no} · ${dw.discipline}${dw.level ? ` · ${dw.level}` : ''}</span><b>${dw.title}</b></div>
        ${dw.revisions.length ? html`<select data-change="dv-rev" aria-label="Revision">${[...dw.revisions].reverse().map((r) => html`<option value="${r.rev}" ${raw(r.rev === st.rev ? 'selected' : '')}>Rev ${r.rev}${r === latest ? ' (current)' : ''}</option>`)}</select>` : ''}
        ${rev ? revPill(rev.status) : revPill('none')}
        <span style="flex:1"></span>
        ${acts}
      </div>
      ${rev && rev !== latest ? html`<div class="notice warn" style="border-radius:0;border-width:0 0 1px">${icon('layers')}<div>You're looking at <b>rev ${rev.rev}</b>, which has been superseded. <a href="#" data-action="dv-rev-pick" data-rev="${latest.rev}">Go to current rev ${latest.rev}</a>.</div></div>` : ''}
      ${rev && rev === latest && rev.status === 'changes_requested' ? html`<div class="notice crit" style="border-radius:0;border-width:0 0 1px">${icon('alertCircle')}<div><b>Changes requested</b> by ${app.userName(rev.reviewedBy)}: ${rev.reviewNote}</div></div>` : ''}
      ${stage}
    </div>
    <aside class="viewer-side">
      <div class="tabs"><div class="seg"><button class="${st.tab === 'comments' ? 'on' : ''}" data-action="dv-tab" data-tab="comments">${icon('message')}Comments <span class="count">${comments.filter((c) => c.status === 'open').length}</span></button><button class="${st.tab === 'info' ? 'on' : ''}" data-action="dv-tab" data-tab="info">${icon('info')}Details & revisions</button></div></div>
      <div class="scroll">${st.tab === 'info' ? infoTab : commentsTab}</div>
    </aside>
  </div>`;
}

const pinSvg = '<svg viewBox="0 0 28 34"><path d="M14 33s-11-10.4-11-18.6C3 7.6 7.9 2.5 14 2.5s11 5.1 11 11.9C25 22.6 14 33 14 33z" fill="#2a5d9f" stroke="#fff" stroke-width="2"/></svg>';

function render(app) {
  if (app.route.id) {
    const dw = app.d.drawings.get(app.route.id);
    if (!dw) return html`<div class="card">${emptyState('Drawing not found.', '')}<div style="text-align:center;padding-bottom:20px"><a class="btn" href="#/drawings">Back to register</a></div></div>`;
    return viewerView(app, dw);
  }
  return registerView(app);
}

function mount(app, root) {
  const st = app.ui.drawings.v;
  const stage = root.querySelector('[data-stage]');
  if (!stage || !st) return;
  const content = stage.querySelector('[data-content]');
  const img = content.querySelector('img[data-img]');
  const zoomLabel = stage.querySelector('[data-zoom]');

  const apply = () => {
    content.style.visibility = 'visible';
    content.style.width = `${st.natW}px`;
    content.style.height = `${st.natH}px`;
    content.style.transform = `translate(${st.tx}px, ${st.ty}px) scale(${st.scale})`;
    content.style.setProperty('--inv', String(1 / st.scale));
    if (zoomLabel) zoomLabel.textContent = `${Math.round(st.scale * 100)}%`;
  };
  const fit = () => {
    const r = stage.getBoundingClientRect();
    st.scale = clampScale(Math.min((r.width - 32) / st.natW, (r.height - 32) / st.natH));
    st.tx = (r.width - st.natW * st.scale) / 2;
    st.ty = (r.height - st.natH * st.scale) / 2;
    apply();
  };
  const zoomAt = (factor, cx, cy) => {
    const ns = clampScale(st.scale * factor);
    st.tx = cx - (cx - st.tx) * (ns / st.scale);
    st.ty = cy - (cy - st.ty) * (ns / st.scale);
    st.scale = ns;
    apply();
  };
  const ready = () => {
    if (!st.natW) {
      st.natW = img.naturalWidth || 1400;
      st.natH = img.naturalHeight || 990;
    }
    if (!st.placed) {
      st.placed = true;
      fit();
    } else apply();
  };
  if (img.complete && img.naturalWidth) ready();
  else img.addEventListener('load', ready, { once: true });

  app.ui.drawings.ctl = {
    fit,
    zoom: (f) => {
      const r = stage.getBoundingClientRect();
      zoomAt(f, r.width / 2, r.height / 2);
    },
    actual: () => {
      const r = stage.getBoundingClientRect();
      zoomAt(1 / st.scale, r.width / 2, r.height / 2);
    },
    centerOn: (x, y) => {
      const r = stage.getBoundingClientRect();
      st.scale = Math.max(st.scale, 1);
      st.tx = r.width / 2 - x * st.natW * st.scale;
      st.ty = r.height / 2 - y * st.natH * st.scale;
      apply();
    },
  };

  const pointers = new Map();
  let start = null;
  let moved = false;
  let pinch = null;
  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.vpin, .viewer-tools, .viewer-hint')) return;
    if (e.button && e.button !== 0) return;
    stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      start = { x: e.clientX, y: e.clientY, tx: st.tx, ty: st.ty };
      moved = false;
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, scale: st.scale, tx: st.tx, ty: st.ty, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      moved = true;
    }
  });
  stage.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2 && pinch) {
      const [a, b] = [...pointers.values()];
      const r = stage.getBoundingClientRect();
      const ns = clampScale(pinch.scale * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.dist));
      const cx = pinch.cx - r.left;
      const cy = pinch.cy - r.top;
      st.tx = cx - (cx - pinch.tx) * (ns / pinch.scale);
      st.ty = cy - (cy - pinch.ty) * (ns / pinch.scale);
      st.scale = ns;
      apply();
      return;
    }
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (!moved && Math.abs(dx) + Math.abs(dy) > 4) {
      moved = true;
      stage.classList.add('dragging');
    }
    if (moved) {
      st.tx = start.tx + dx;
      st.ty = start.ty + dy;
      apply();
    }
  });
  const end = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size) return;
    stage.classList.remove('dragging');
    if (!moved && start && st.pinMode && e.type === 'pointerup') {
      const r = content.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      const y = (e.clientY - r.top) / r.height;
      if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
        st.pending = { x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 };
        st.pinMode = false;
        st.tab = 'comments';
        app.render();
        setTimeout(() => document.querySelector('[data-key="drawings.draft"]')?.focus(), 0);
      }
    }
    start = null;
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const r = stage.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
    },
    { passive: false },
  );
}

// ---------------------------------------------------------------------------------------
// Forms

function guessType(file) {
  if (file.type) return file.type;
  const ext = file.name.split('.').pop().toLowerCase();
  return { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml' }[ext] || '';
}

async function uploadFile(app, drawingId, file, note) {
  if (!(file instanceof File) || !file.size) throw new Error('Choose a file to upload.');
  const maxMb = uploadRules(app.db.project).drawings.maxMb;
  if (file.size > maxMb * 1024 * 1024) throw new Error(`That file is larger than ${maxMb} MB.`);
  const type = guessType(file);
  if (!['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(type)) throw new Error('Upload a PDF, PNG, JPG, WebP or SVG file.');
  await app.call('POST', `/drawings/${drawingId}/revisions`, new Blob([file], { type }), {
    'Content-Type': type,
    'X-File-Name': encodeURIComponent(file.name),
    'X-Rev-Note': encodeURIComponent(note || ''),
  });
}

function taskGroups(app, selected = []) {
  return app.d.byPhase
    .filter((g) => g.tasks.length)
    .map(({ phase, tasks }) => ({ label: phase.name, items: tasks.map((t) => ({ value: t.id, label: `${t.no} ${t.name}`, checked: selected.includes(t.id) })) }));
}

function drawingForm(app, id) {
  const dw = id ? app.d.drawings.get(id) : null;
  const rules = uploadRules(app.db.project);
  const R = rules.drawings;
  const req = (on) => (on ? ' (required)' : '');
  const locs = locationList(app);
  const blocks = [...new Set(locs.map((l) => l.block))];
  const floorGroups = blocks.map((b) => ({ label: b || 'No block', items: locs.filter((l) => l.block === b).map((l) => ({ value: l.id, label: l.name, checked: (dw?.locationIds || []).includes(l.id) })) }));
  const opts = (list, cur) => [...new Set([...list, cur].filter(Boolean))].map((x) => ({ value: x, label: x }));
  const body = html`<div class="form">
    ${field('Drawing number', input('no', dw?.no, { required: true, placeholder: `e.g. ${numberExample(rules)}` }), { hint: R.numberPattern ? `Format ${R.numberPattern}, e.g. ${numberExample(rules)}${R.numberPattern.includes('{DISC}') ? ` — ${R.disciplines.map((x) => `${x.code} ${x.name}`).join(', ')}` : ''}.` : '' })}
    ${field('Discipline', select('discipline', disciplinesOf(app).map((x) => ({ value: x, label: `${R.disciplines.find((y) => y.name === x)?.code || '—'} · ${x}` })), dw?.discipline || R.disciplines[0].name))}
    ${field('Title', input('title', dw?.title, { required: true, placeholder: 'e.g. Typical floor plan' }), { full: true })}
    <div class="field full"><label>Floors / block it applies to${req(R.requireLocation)}</label>${locs.length ? checklist('locationIds', floorGroups, { placeholder: 'Filter floors…' }) : html`<div class="muted small">No floors yet — add them under Schedule → Floors.</div>`}</div>
    ${field('Area / other reference', input('level', dw?.level, { placeholder: 'e.g. Elevations, Lift core, Roof' }))}
    ${field('Grid lines', input('gridRef', dw?.gridRef, { placeholder: 'e.g. A–F / 1–8' }))}
    ${field(`Sheet size${req(R.requireSheet)}`, select('sheetSize', opts(R.sheetSizes, dw?.sheetSize), dw?.sheetSize || '', { placeholder: '—' }))}
    ${field(`Scale${req(R.requireSheet)}`, select('scale', opts(R.scales, dw?.scale), dw?.scale || '', { placeholder: '—' }))}
    ${field('Prepared by (consultant / architect)', input('consultant', dw?.consultant, { placeholder: 'e.g. Studio XYZ Architects' }), { full: true })}
    ${dw ? '' : html`${field('File', html`<input type="file" name="file" accept="${acceptOf(rules)}" required>`, { hint: `${typesText(rules)} up to ${R.maxMb} MB. Images and SVGs get pinned comments; PDFs open in the browser's viewer.` })}${field('Revision note', input('note', '', { placeholder: 'e.g. Issued for review' }))}`}
    <div class="field full"><label>Linked tasks — which work this drawing governs${req(R.requireTask)}</label>${checklist('taskIds', taskGroups(app, dw?.taskIds || []), { placeholder: 'Filter tasks…' })}</div>
    ${field('Description', textarea('description', dw?.description, { rows: 2 }), { full: true })}
  </div>`;
  app.modal({
    title: dw ? `Edit ${dw.no}` : 'Add drawing',
    wide: true,
    body: String(body),
    submitLabel: dw ? 'Save changes' : 'Upload drawing',
    onSubmit: async (form, data) => {
      const payload = { no: String(data.no).toUpperCase().replace(/\s+/g, ''), title: data.title, discipline: data.discipline, level: data.level, description: data.description, taskIds: asArray(data.taskIds), locationIds: asArray(data.locationIds), gridRef: data.gridRef, sheetSize: data.sheetSize, scale: data.scale, consultant: data.consultant };
      const re = numberRegex(rules);
      if (re && (!dw || dw.no !== payload.no) && !re.test(payload.no)) throw new Error(`The drawing number should follow ${R.numberPattern}, e.g. ${numberExample(rules)}.`);
      const file = form.querySelector('input[type=file]')?.files[0];
      if (file && file.size > R.maxMb * 1024 * 1024) throw new Error(`That file is larger than ${R.maxMb} MB.`);
      if (dw) {
        await app.call('PATCH', `/drawings/${dw.id}`, withOrig(dw, payload));
        app.toast('Drawing saved.');
        return;
      }
      if (!file) throw new Error('Choose a file to upload.');
      const r = await app.call('POST', '/drawings', payload);
      try {
        await uploadFile(app, r.created, file, data.note || 'First issue');
        app.toast(`${payload.no.toUpperCase()} added for review.`);
      } catch (e) {
        app.toast(`Drawing created, but the upload failed: ${e.message}`, 'error');
      }
      app.go(`#/drawings/${r.created}`);
    },
  });
}

function uploadForm(app, id) {
  const dw = app.d.drawings.get(id);
  const next = String.fromCharCode(65 + dw.revisions.length);
  const rules = uploadRules(app.db.project);
  const needNote = rules.drawings.requireRevNote && dw.revisions.length;
  const body = html`<div class="form">
    ${field('File', html`<input type="file" name="file" accept="${acceptOf(rules)}" required>`, { full: true, hint: `${typesText(rules)} up to ${rules.drawings.maxMb} MB. Becomes rev ${dw.revisions.length < 26 ? next : 'next'}. The current revision is marked superseded.` })}
    ${field(`What changed?${needNote ? ' (required)' : ''}`, textarea('note', '', { rows: 2, placeholder: 'e.g. Lobby door widened; ramp added at entrance' }), { full: true })}
  </div>`;
  app.modal({
    title: `Upload revision · ${dw.no}`,
    body: String(body),
    submitLabel: 'Upload',
    onSubmit: async (form, data) => {
      const file = form.querySelector('input[type=file]').files[0];
      if (!file) throw new Error('Choose a file to upload.');
      if (needNote && !String(data.note || '').trim()) throw new Error('Say what changed in this revision.');
      if (file.size > rules.drawings.maxMb * 1024 * 1024) throw new Error(`That file is larger than ${rules.drawings.maxMb} MB.`);
      app.ui.drawings.v = null; // reopen the viewer on the new revision
      await uploadFile(app, id, file, data.note);
      app.toast(`${dw.no} revised — sent for review.`);
    },
  });
}

function reviewForm(app, id) {
  const dw = app.d.drawings.get(id);
  const rev = app.d.latestRev(dw);
  const open = app.db.drawingComments.filter((c) => c.drawingId === id && c.rev === rev.rev && c.status === 'open').length;
  const body = html`
    ${open ? html`<div class="notice warn" style="margin-bottom:12px">${icon('message')}<div>${plural(open, 'open comment')} on this revision.</div></div>` : ''}
    <div class="form">
      <div class="field full"><span class="label">Decision for ${dw.no} rev ${rev.rev}</span><div class="radio-row" style="flex-direction:column;gap:8px">
        <label><input type="radio" name="decision" value="approved" checked> <b>Approve for construction</b> — site teams can build from this revision</label>
        <label><input type="radio" name="decision" value="changes_requested"> <b>Request changes</b> — the architect needs to revise and re-issue</label>
      </div></div>
      ${field('Note to the architect', textarea('note', rev.reviewNote, { rows: 3, placeholder: 'Required when requesting changes' }), { full: true })}
    </div>`;
  app.modal({
    title: 'Review drawing',
    body: String(body),
    submitLabel: 'Submit review',
    onSubmit: async (form, data) => {
      await app.call('POST', `/drawings/${id}/review`, data);
      app.toast(data.decision === 'approved' ? `${dw.no} approved for construction.` : `Changes requested on ${dw.no}.`);
    },
  });
}

export default {
  id: 'drawings',
  label: 'Architectural plans',
  icon: 'drawings',
  defaults: { q: '', disc: '', status: '' },
  badge: (app) => {
    const n = app.db.drawings.filter((dw) => app.d.drawingStatus(dw) === 'for_review').length;
    return n ? { n, kind: 'warn', title: 'Awaiting review' } : null;
  },
  render,
  mount,
  actions: {
    'dw-new': (app) => drawingForm(app, null),
    'dw-edit': (app, el) => drawingForm(app, el.dataset.id),
    'dw-upload': (app, el) => uploadForm(app, el.dataset.id),
    'dw-review': (app, el) => reviewForm(app, el.dataset.id),
    'dw-delete': async (app, el) => {
      const dw = app.d.drawings.get(el.dataset.id);
      if (!(await app.confirm({ title: `Delete ${dw.no}?`, message: `All ${plural(dw.revisions.length, 'revision')} and their comments will be deleted permanently.`, confirmLabel: 'Delete drawing', danger: true }))) return;
      if (await app.mutate('DELETE', `/drawings/${dw.id}`, undefined, `${dw.no} deleted.`)) app.go('#/drawings');
    },
    'dv-zoom': (app, el) => {
      const ctl = app.ui.drawings.ctl;
      if (!ctl) return;
      const z = el.dataset.z;
      if (z === 'in') ctl.zoom(1.25);
      else if (z === 'out') ctl.zoom(0.8);
      else if (z === 'fit') ctl.fit();
      else ctl.actual();
    },
    'dv-pinmode': (app) => {
      const st = app.ui.drawings.v;
      st.pinMode = !st.pinMode;
      app.render();
    },
    'dv-unpin': (app) => {
      app.ui.drawings.v.pending = null;
      app.render();
    },
    'dv-compare': (app) => {
      const st = app.ui.drawings.v;
      st.compare = !st.compare;
      app.render();
    },
    'dv-opacity': (app, el) => {
      app.ui.drawings.v.opacity = Number(el.value);
      const img = document.querySelector('[data-compare]');
      if (img) img.style.opacity = el.value;
    },
    'dv-tab': (app, el) => {
      app.ui.drawings.v.tab = el.dataset.tab;
      app.render();
    },
    'dv-rev': (app, el) => {
      const st = app.ui.drawings.v;
      Object.assign(st, { rev: el.value, natW: 0, natH: 0, placed: false, pending: null, selected: null, compare: false });
      app.render();
    },
    'dv-rev-pick': (app, el) => {
      const st = app.ui.drawings.v;
      Object.assign(st, { rev: el.dataset.rev, natW: 0, natH: 0, placed: false, pending: null, selected: null, compare: false });
      app.render();
    },
    'dv-resolved': (app, el) => {
      app.ui.drawings.v.showResolved = el.checked;
      app.render();
    },
    'dv-draft': (app, el) => {
      app.ui.drawings.v.draft = el.value;
    },
    'dv-select': (app, el) => {
      const st = app.ui.drawings.v;
      const c = app.db.drawingComments.find((x) => x.id === el.dataset.id);
      if (!c) return;
      st.selected = st.selected === c.id ? null : c.id;
      st.tab = 'comments';
      app.render();
      if (st.selected && c.x != null) app.ui.drawings.ctl?.centerOn(c.x, c.y);
      if (st.selected) document.querySelector('.comment.selected')?.scrollIntoView({ block: 'nearest' });
    },
    'dv-post': async (app, el) => {
      const st = app.ui.drawings.v;
      const text = (st.draft || '').trim();
      if (!text) {
        app.toast('Write a comment first.', 'error');
        return;
      }
      const body = { rev: st.rev, text, ...(st.pending ? { x: st.pending.x, y: st.pending.y } : {}) };
      const r = await app.mutate('POST', `/drawings/${el.dataset.id}/comments`, body, 'Comment posted.');
      if (r) {
        st.draft = '';
        st.pending = null;
        app.render();
      }
    },
    'dv-resolve': (app, el) => app.mutate('PATCH', `/drawingComments/${el.dataset.id}`, { status: el.dataset.status }, el.dataset.status === 'resolved' ? 'Comment resolved.' : 'Comment reopened.'),
    'dv-delete-comment': async (app, el) => {
      if (!(await app.confirm({ title: 'Delete comment?', message: 'This comment will be removed permanently.', confirmLabel: 'Delete', danger: true }))) return;
      app.mutate('DELETE', `/drawingComments/${el.dataset.id}`, undefined, 'Comment deleted.');
    },
  },
};

document.addEventListener('keydown', (e) => {
  const st = window.pmsApp?.ui?.drawings?.v;
  if (e.key === 'Escape' && st && (st.pinMode || st.pending) && window.pmsApp.route.view === 'drawings' && !window.pmsApp.modalState) {
    st.pinMode = false;
    st.pending = null;
    window.pmsApp.render();
  }
});
