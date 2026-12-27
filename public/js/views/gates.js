// Start gates in the interface: what a task still needs before work starts (approved drawing,
// materials on site, work order), with "act by" dates, and starting anyway (managers, with a reason).
// The rules live in ../gates.js; the server checks them again.

import { html, icon, pill, fmtDate, relDay, qty, field, textarea, plural } from '../ui.js';
import { GATE_LABEL, GATE_SHORT } from '../gates.js';

const STATE = {
  ok: ['good', 'Ready', 'check'],
  in_hand: ['info', 'Coming', 'clock'],
  todo: ['warning', 'Not arranged', 'alertCircle'],
};

/** Gates of a not-started task (null when it has none or gates are off). */
export const gatesOf = (app, t) => (t.status === 'not_started' ? app.d.gates(t.id) : null);

/** Small pill for a list row: what a task is still waiting for (beyond its prerequisites). */
export function gatePill(app, t) {
  const g = gatesOf(app, t);
  if (!g || !g.open.length) return '';
  const late = g.gates.some((x) => x.late);
  return pill(late ? 'serious' : 'warning', `Needs ${g.open.map((k) => GATE_SHORT[k]).join(' + ')}`, late ? 'clock' : 'lock');
}

/** "Before it can start" section of the task drawer. */
export function gateSection(app, t) {
  const g = gatesOf(app, t);
  const ov = t.gateOverride;
  if (!g || !g.gates.length) {
    return ov ? html`<div class="section"><h3>Before it can start</h3><div class="small ink2">${icon('alert')} Started by ${app.userName(ov.by)} on ${fmtDate(ov.at.slice(0, 10))} without ${ov.gates.map((k) => GATE_LABEL[k].toLowerCase()).join(', ')}: ${ov.note}</div></div>` : '';
  }
  const mode = app.d.gateSettings.mode;
  const rows = g.gates.map((x) => {
    const [k, l, i] = x.ok ? STATE.ok : STATE[x.state];
    const action =
      x.ok ? ''
      : x.key === 'drawing' ? (x.detail.length ? x.detail.filter((d) => d.status !== 'approved').map((d) => html`<button class="btn sm" data-action="go" data-href="#/drawings/${d.id}">${icon('drawings')}${d.no}</button>`) : html`<span class="small muted">Link one under Architectural plans</span>`)
      : x.key === 'materials' ? (app.can('indent') && x.state === 'todo' ? html`<button class="btn sm" data-action="ind-for-task" data-id="${t.id}">${icon('inbox')}Raise indent</button>` : '')
      : app.can('workorders') ? html`<button class="btn sm" data-action="wo-new" data-task="${t.id}">${icon('workorders')}New work order</button>` : '';
    return html`<tr>
      <td><b style="font-weight:560">${GATE_LABEL[x.key]}</b>${x.on ? '' : html`<span class="sub">not required — shown because something is off</span>`}</td>
      <td>${pill(k, l, i)}<span class="sub">${x.text}</span></td>
      <td class="nowrap">${x.actBy ? html`<span style="${x.late ? 'color:var(--serious);font-weight:600' : ''}">${fmtDate(x.actBy)}</span><span class="sub">${x.late ? `${relDay(x.actBy)} — late` : relDay(x.actBy)}</span>` : html`<span class="muted">—</span>`}</td>
      <td class="num">${action}</td>
    </tr>`;
  });
  const mats = g.gates.find((x) => x.key === 'materials' && !x.ok);
  return html`<div class="section"><h3>Before it can start ${g.open.length ? pill(mode === 'block' ? 'warning' : 'neutral', mode === 'block' ? `${plural(g.open.length, 'gate')} open` : 'Not enforced', 'lock') : pill('good', 'All ready', 'check')}</h3>
    <div class="table-wrap"><table class="t compact"><thead><tr><th>Needs</th><th>Status</th><th>Arrange by</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    ${mats ? html`<div class="small muted" style="margin-top:6px">${mats.detail.filter((l) => l.state !== 'ok').map((l) => `${l.name}: need ${qty(l.need)} ${l.unit}, ${qty(l.onHand)} in stock${l.coming ? `, ${qty(l.coming)} on order/indent` : ''}, ${l.lead}-day lead time`).join(' · ')}</div>` : ''}
    <div class="small muted" style="margin-top:4px">“Arrange by” works back from the forecast start (${fmtDate(app.d.sched.byId[t.id].start)}): drawings ${app.d.gateSettings.drawingDays} days before, materials the vendor's lead time + ${app.d.gateSettings.orderBuffer} days, work orders ${app.d.gateSettings.woDays} days. ${mode === 'block' ? 'Until these are ready, only a manager can start it (with a reason).' : ''}</div>
  </div>`;
}

/**
 * Start a task (or the work order that starts it). If gates hold it and the user is a manager, ask for
 * a reason and try again with it; anyone else sees what is missing.
 */
export async function startWithGates(app, { path, body, task, success }) {
  const g = task && task.status === 'not_started' ? app.d.gates(task.id) : null;
  if (g && g.blocking.length) {
    const what = g.gates.filter((x) => g.blocking.includes(x.key)).map((x) => `${GATE_LABEL[x.key]}: ${x.text}`);
    if (!app.can('manage')) {
      app.toast(`${task.no} can't start yet — ${what.join('; ')}. A manager can start it anyway if it has to go ahead.`, 'error');
      return null;
    }
    return new Promise((resolve) => {
      app.modal({
        title: `Start ${task.no} anyway?`,
        body: String(html`<div class="notice warn">${icon('lock')}<div><b>Not ready yet:</b>${what.map((w) => html`<div class="small">${w}</div>`)}</div></div><div class="form">${field('Why it has to start now', textarea('note', '', { placeholder: 'e.g. Drawing approved on WhatsApp by the structural consultant; formal copy to follow' }), { full: true })}</div><p class="small muted">The owner and managers are told, and the reason is kept on the task.</p>`),
        submitLabel: 'Start anyway',
        danger: true,
        onSubmit: async (form, data) => {
          if (!String(data.note || '').trim()) throw new Error('Give a reason.');
          const r = await app.call('PATCH', path, { ...body, gateOverride: data.note });
          app.toast(success, 'good');
          resolve(r);
        },
        onCancel: () => resolve(null),
      });
    });
  }
  return app.mutate('PATCH', path, body, success);
}
