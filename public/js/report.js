// Daily site report for WhatsApp: a short, formatted summary of one diary entry that the site engineer
// shares with the office, the client or a contractor group. Nothing is sent automatically — the person
// reviews the text, then uses the phone's share sheet (pick the WhatsApp group; photos can go along),
// opens WhatsApp with the text ready, or copies it. No WhatsApp Business account or per-message fee.

import { html, icon, qty, fmtDate, dateLabel } from './ui.js';
import { computePace } from './pace.js';
import { diffDays } from './schedule.js';

const WEATHER = { clear: 'Clear', cloudy: 'Cloudy', rain: 'Rain', heavy_rain: 'Heavy rain', frost: 'Frost', wind: 'High wind', heat: 'Extreme heat' };
const MAX_PHOTOS = 6;

/** The report as WhatsApp-formatted text (*bold*, • bullets). */
export function dailyReport(app, l) {
  const { db, d } = app;
  const s = d.sched;
  const lines = [];
  const date = new Date(`${l.date}T00:00:00`);
  lines.push(`*${db.project.name}*`);
  lines.push(`Daily site report · ${dateLabel(date, { weekday: 'short' })} ${fmtDate(l.date, { year: true })}`);
  lines.push('');

  const w = l.weather || {};
  const wx = [WEATHER[w.condition] || w.condition, w.tempMax != null ? `${w.tempMax}°/${w.tempMin ?? '–'}°` : '', w.rainMm ? `rain ${w.rainMm} mm` : '', l.hoursLost ? `${l.hoursLost} h lost` : ''].filter(Boolean).join(', ');
  lines.push(`*Weather:* ${wx}`);

  // Manpower: named staff by crew, contractor gangs by category.
  const heads = l.headcount || [];
  const total = d.logPeople(l);
  lines.push(`*Manpower:* ${total} on site`);
  if (l.attendance.length) {
    const crews = {};
    for (const a of l.attendance) {
      const c = d.workers.get(a.workerId)?.crew || 'Staff';
      crews[c] = (crews[c] || 0) + 1;
    }
    lines.push(`• Own staff ${l.attendance.length}: ${Object.entries(crews).map(([c, n]) => `${c} ${n}`).join(', ')}`);
  }
  const byLc = new Map();
  for (const h of heads) {
    if (!byLc.has(h.contractorId)) byLc.set(h.contractorId, new Map());
    const m = byLc.get(h.contractorId);
    m.set(h.category, (m.get(h.category) || 0) + h.count);
  }
  for (const [id, cats] of byLc) lines.push(`• ${d.contractors.get(id)?.name || 'Contractor'}: ${[...cats].map(([c, n]) => `${c} ${n}`).join(', ')}`);

  // Work: tasks worked on, with progress reported today.
  const worked = new Set([...l.attendance.map((a) => a.taskId), ...heads.map((h) => h.taskId)].filter(Boolean));
  const prog = new Map((l.progress || []).map((p) => [p.taskId, p.progress]));
  for (const id of prog.keys()) worked.add(id);
  if (worked.size) {
    lines.push('');
    lines.push('*Work in progress*');
    for (const id of worked) {
      const t = d.tasks.get(id);
      if (t) lines.push(`• ${t.no} ${t.name}${prog.has(id) ? ` — ${prog.get(id)}%` : ''}`);
    }
  }

  if (l.materials.length) {
    lines.push('');
    lines.push('*Materials used*');
    for (const m of l.materials) {
      const it = d.items.get(m.itemId);
      const t = m.taskId && d.tasks.get(m.taskId);
      lines.push(`• ${it?.name || 'Material'}: ${qty(m.qty)} ${it?.unit || ''}${t ? ` (${t.no})` : ''}`);
    }
  }

  // Deliveries received that day (goods received notes).
  const grns = db.purchaseOrders.flatMap((p) => (p.receipts || []).filter((g) => g.date === l.date).map((g) => ({ p, g })));
  if (grns.length) {
    lines.push('');
    lines.push('*Deliveries*');
    for (const { p, g } of grns) {
      const what = g.lines.map((x) => `${qty(x.qty)} ${d.items.get(x.itemId)?.unit || ''} ${d.items.get(x.itemId)?.name || ''}`).join(', ') || 'nothing accepted';
      const rej = (g.rejected || []).length ? ` · rejected ${g.rejected.map((x) => `${qty(x.qty)} ${d.items.get(x.itemId)?.unit || ''}`).join(', ')}` : '';
      lines.push(`• ${g.no} ${d.vendors.get(p.vendorId)?.name || ''}: ${what}${rej} (challan ${g.challanNo}, ${g.vehicleNo})`);
    }
  }

  if (l.notes) {
    lines.push('');
    lines.push(`*Notes:* ${l.notes}`);
  }

  const photos = (db.photos || []).filter((p) => p.refType === 'dailyLogs' && p.refId === l.id);
  lines.push('');
  lines.push(`*Overall:* ${Math.round(s.progressPct)}% complete · handover forecast ${fmtDate(s.forecastFinish, { year: true })}${s.slipDays > 0 ? ` (${s.slipDays} days behind plan)` : s.slipDays < 0 ? ` (${-s.slipDays} days ahead)` : ' (on plan)'}`);
  // The pace forecast: when we'll finish at the speed the site is really working, against the target.
  // Only for people who see the whole project — a partial task list would give a wrong project pace.
  const P = db.tasks.length && !app.scoped ? computePace(db.project, app.d.taskList, s) : null;
  if (P && P.finish.pace) {
    const late = diffDays(P.finish.expected, P.finish.target);
    lines.push(`*At current pace:* handover ${fmtDate(P.finish.expected, { year: true })} — ${late > 0 ? `${late} days after the target (${fmtDate(P.finish.target, { year: true })})` : `${-late} days to spare before the target`} · pace ${P.pace.blended.toFixed(2)} vs ${Number.isFinite(P.pace.needed) ? P.pace.needed.toFixed(2) : '—'} needed`);
  }
  if (photos.length) lines.push(`${photos.length} site photo${photos.length === 1 ? '' : 's'} in the app`);
  lines.push(`— ${app.user?.name || 'Site'}, via Site PMS`);
  return lines.join('\n');
}

const canShareFiles = () => typeof navigator.canShare === 'function' && typeof File === 'function';

/** Opens the report preview with Share / WhatsApp / Copy. */
export function shareDailyReport(app, logId) {
  const l = app.d.logs.get(logId);
  const photos = (app.db.photos || []).filter((p) => p.refType === 'dailyLogs' && p.refId === l.id);
  const hasShare = typeof navigator.share === 'function';
  const body = html`<div class="form">
    <div class="field full"><label>Report — edit before sending if needed</label>
      <textarea name="text" rows="16" style="font-family:var(--mono);font-size:12.5px" data-report-text>${dailyReport(app, l)}</textarea>
      <span class="hint">WhatsApp shows *text* in bold. Nothing is sent until you pick a chat or group.</span>
    </div>
    ${hasShare && photos.length && canShareFiles() ? html`<label class="checkbox small field full"><input type="checkbox" name="withPhotos" checked>Attach ${photos.length > MAX_PHOTOS ? `the first ${MAX_PHOTOS} of ` : ''}${photos.length} site photo${photos.length === 1 ? '' : 's'}</label>` : ''}
  </div>`;
  app.modal({
    title: `Share daily report · ${fmtDate(l.date)}`,
    wide: true,
    body: String(body),
    extraButtons: String(html`<button type="button" class="btn" data-action="report-copy">${icon('file')}Copy</button><button type="button" class="btn" data-action="report-wa">${icon('message')}Open WhatsApp</button>`),
    submitLabel: hasShare ? 'Share…' : 'Open WhatsApp',
    onSubmit: async (form) => {
      const text = form.querySelector('[data-report-text]').value;
      if (!hasShare) {
        openWhatsApp(text);
        return;
      }
      let files = [];
      if (form.withPhotos?.checked) {
        files = (
          await Promise.all(
            photos.slice(0, MAX_PHOTOS).map(async (p) => {
              try {
                const b = await (await fetch(`/files/${p.file}`)).blob();
                return new File([b], p.file, { type: b.type || p.mime });
              } catch {
                return null;
              }
            }),
          )
        ).filter(Boolean);
        if (files.length && !navigator.canShare({ files, text })) files = [];
      }
      try {
        await navigator.share(files.length ? { text, files } : { text });
      } catch (e) {
        if (e?.name === 'AbortError') throw new Error('Share cancelled.');
        openWhatsApp(text);
      }
    },
  });
}

function openWhatsApp(text) {
  // wa.me opens the WhatsApp app on phones and WhatsApp Web on computers, with the text ready to send.
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}

export const reportActions = {
  'log-share': (app, el) => shareDailyReport(app, el.dataset.id),
  'report-wa': (app, el) => openWhatsApp(el.closest('form').querySelector('[data-report-text]').value),
  'report-copy': async (app, el) => {
    const text = el.closest('form').querySelector('[data-report-text]').value;
    try {
      await navigator.clipboard.writeText(text);
      app.toast('Report copied — paste it into WhatsApp.');
    } catch {
      const ta = el.closest('form').querySelector('[data-report-text]');
      ta.select();
      app.toast('Press Ctrl/⌘+C to copy the selected text.', 'info');
    }
  },
};
