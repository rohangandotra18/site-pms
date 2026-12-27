// Quality checks (QC): completed work is inspected; work that fails is repaired and re-checked until
// it passes. Each step has a planned date (Admin → Project → Quality checks) and is flagged when late.
// The rules and dates are worked out in ../qc.js; the server checks them again.

import { html, raw, icon, pill, fmtDate, plural, field, input, textarea, emptyState } from '../ui.js';
import { linkify } from '../links.js';
import { QC_STATE, QC_STEP } from '../qc.js';
import { photoSection } from '../photos.js';
import { t as tr } from '../i18n.js';

export const qcPill = (state) => {
  const [k, l, i] = QC_STATE[state] || QC_STATE.none;
  return pill(k, tr(l), i);
};
const OPEN = ['awaiting_inspection', 'awaiting_repair', 'awaiting_recheck'];
const canInspect = (app) => app.can('qc');
const canRepair = (app) => ['qc', 'sitelog', 'schedule'].some((p) => app.can(p));
const lateText = (n) => (n > 1 ? tr('{n} days late', { n }) : n === 1 ? tr('1 day late') : '');
const dueText = (app, due) => {
  const n = Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${app.d.today}T00:00:00Z`)) / 86400000);
  return n < 0 ? lateText(-n) : n === 0 ? tr('due today') : n === 1 ? tr('due tomorrow') : tr('due in {n} days', { n });
};

/** What to do next on a task's QC, as buttons. */
function qcButtons(app, t, q, { small = false } = {}) {
  if (!q.next) return '';
  const cls = `btn ${small ? 'sm' : ''} primary`;
  if (q.next.kind !== 'repair' && canInspect(app)) return html`<button class="${cls}" data-action="qc-inspect" data-id="${t.id}">${icon('shield')}${tr(q.next.kind === 'recheck' ? 'Record re-check' : 'Record inspection')}</button>`;
  if (q.next.kind === 'repair' && canRepair(app)) return html`<button class="${cls}" data-action="qc-repair" data-id="${t.id}">${icon('check')}${tr('Repair done')}</button>`;
  return '';
}

/** The "Quality check" section of a task drawer. */
export function qcSection(app, t) {
  const q = app.d.qc.get(t.id);
  const s = app.d.qc.settings;
  const head = html`<h3>${tr('Quality check')} ${q && q.state !== 'none' ? qcPill(q.state) : ''}</h3>`;
  if (!q || q.state === 'none') return html`<div class="section">${head}<div class="muted small">${tr('This task is not inspected.')}${app.can('schedule') ? ` ${tr('Switch QC on with Edit.')}` : ''}</div></div>`;
  if (q.state === 'after_work') {
    return html`<div class="section">${head}<div class="small ink2">${icon('shield')} ${tr('Inspected within {n} working days of being marked complete.', { n: s.inspectDays })}${s.hold ? ` ${tr('Tasks after it wait until it passes.')}` : ''}</div></div>`;
  }
  const me = app.user?.id;
  const records = (app.db.inspections || []).filter((r) => r.taskId === t.id);
  const last = records.at(-1);
  const rows = q.steps.map((st) => {
    const r = st.record;
    const result = r?.kind === 'inspection' ? (r.result === 'pass' ? pill('good', tr('Passed'), 'check') : pill('critical', tr('Failed'), 'x')) : '';
    return html`<tr>
      <td><b style="font-weight:560">${tr(QC_STEP[st.kind])}</b>${r ? html`<span class="sub mono">${r.no}</span>` : ''}</td>
      <td class="nowrap">${st.planned ? fmtDate(st.planned) : '—'}</td>
      <td class="nowrap">${fmtDate(st.actual)}${st.late ? html`<span class="sub" style="color:var(--serious)">${lateText(st.late)}</span>` : ''}</td>
      <td>${result}${r ? html`<span class="sub">${app.userName(r.by)}${r.notes ? html` · ${linkify(r.notes)}` : ''}</span>` : html`<span class="sub">${t.ownerId ? app.userName(t.ownerId) : ''}</span>`}</td>
    </tr>`;
  });
  if (q.next) {
    rows.push(html`<tr class="muted">
      <td><b style="font-weight:560">${tr(QC_STEP[q.next.kind])}</b><span class="sub">${tr('next')}</span></td>
      <td class="nowrap">${fmtDate(q.next.due)}</td>
      <td class="nowrap">${q.next.lateBy ? html`<span style="color:var(--serious)">${lateText(q.next.lateBy)}</span>` : dueText(app, q.next.due)}</td>
      <td>${qcButtons(app, t, q, { small: true })}</td>
    </tr>`);
  }
  const canUndo = last && (last.by === me || app.can('manage'));
  const undo = canUndo ? html`<button class="btn sm ghost" data-action="qc-undo" data-id="${last.id}">${icon('refresh')}${tr('Undo')} ${last.no}</button>` : '';
  // Photos: every record that has some, plus the latest one so its author can add them.
  const photoRecs = records.filter((r) => r === last || (app.db.photos || []).some((p) => p.refType === 'inspections' && p.refId === r.id));
  return html`<div class="section">${head}
    ${q.state === 'awaiting_repair' ? html`<div class="notice crit">${icon('alert')}<div><b>${tr('Failed QC.')}</b> ${last?.notes || ''} <span class="muted">${tr('Repair due')} ${fmtDate(q.next.due)}.</span></div></div>` : ''}
    ${!q.cleared && s.hold && app.d.sched.byId[t.id]?.successors.length ? html`<div class="small muted" style="margin-bottom:6px">${icon('lock')} ${tr('Tasks after this one wait until it passes QC.')}</div>` : ''}
    <div class="table-wrap"><table class="t compact"><thead><tr><th>${tr('Step')}</th><th>${tr('Planned')}</th><th>${tr('Actual')}</th><th>${tr('Result')}</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${undo ? html`<div style="margin-top:6px">${undo}</div>` : ''}
  </div>
  ${photoRecs.map((r) => photoSection(app, 'inspections', r.id, {
    title: `${tr('Photos')} — ${r.no} ${tr(r.kind === 'repair' ? 'repair' : r.result === 'pass' ? 'passed' : 'failed')}`,
    canAdd: r === last && (r.by === me || (r.kind === 'repair' ? canRepair(app) : canInspect(app))),
    hint: r.kind === 'repair' ? 'Photos of the repaired work.' : r.result === 'fail' ? 'Photos of the defects, so the crew knows what to fix.' : 'Photos of the checked work or the test report.',
  }))}`;
}

// ---------------------------------------------------------------------------------------
// Forms

function inspectForm(app, taskId) {
  const t = app.d.tasks.get(taskId);
  const q = app.d.qc.get(taskId);
  const recheck = q.next.kind === 'recheck';
  const last = q.steps.at(-1).actual;
  const body = html`<div class="form">
    <div class="field full"><label>${tr('Result')}</label>
      <div class="radio-row">
        <label><input type="radio" name="result" value="pass" required>${icon('check')}${tr('Passed')}</label>
        <label><input type="radio" name="result" value="fail" required>${icon('x')}${tr('Failed — needs repair')}</label>
      </div>
    </div>
    ${field(tr('Date checked'), input('date', app.d.today, { type: 'date', required: true, min: last, max: app.d.today }))}
    ${field(tr('Notes'), textarea('notes', '', { placeholder: tr('What needs fixing (required if it failed), or test results'), rows: 3 }), { full: true })}
    <div class="small muted full">${tr('You can add photos to this check once it is saved.')}</div>
  </div>`;
  app.modal({
    title: `${tr(recheck ? 'QC re-check' : 'QC inspection')} · ${t.no} ${t.name}`,
    body: String(body),
    submitLabel: tr('Save'),
    onSubmit: async (form, data) => {
      if (!data.result) throw new Error(tr('Choose passed or failed.'));
      if (data.result === 'fail' && String(data.notes || '').trim().length < 3) throw new Error(tr('Say what needs to be fixed.'));
      const r = await app.call('POST', `/tasks/${taskId}/qc`, { kind: 'inspection', result: data.result, notes: data.notes, date: data.date });
      if (r.queued) return;
      app.toast(data.result === 'pass' ? tr('{no} passed QC.', { no: t.no }) : tr('{no} failed QC — the owner has been told to repair it.', { no: t.no }), data.result === 'pass' ? 'good' : 'info');
    },
  });
}

function repairForm(app, taskId) {
  const t = app.d.tasks.get(taskId);
  const q = app.d.qc.get(taskId);
  const failed = [...(app.db.inspections || [])].reverse().find((r) => r.taskId === taskId && r.kind === 'inspection');
  const body = html`<div class="form">
    ${failed?.notes ? html`<div class="notice crit full">${icon('alert')}<div><b>${tr('To fix')}:</b> ${failed.notes}</div></div>` : ''}
    ${field(tr('Date repaired'), input('date', app.d.today, { type: 'date', required: true, min: q.steps.at(-1).actual, max: app.d.today }))}
    ${field(tr('What was done'), textarea('notes', '', { placeholder: tr('e.g. Honeycombing chipped out and grouted'), rows: 3 }), { full: true })}
    <div class="small muted full">${tr('QC is asked to re-check it. You can add photos once it is saved.')}</div>
  </div>`;
  app.modal({
    title: `${tr('Repair done')} · ${t.no} ${t.name}`,
    body: String(body),
    submitLabel: tr('Save'),
    onSubmit: async (form, data) => {
      const r = await app.call('POST', `/tasks/${taskId}/qc`, { kind: 'repair', notes: data.notes, date: data.date });
      if (r.queued) return;
      app.toast(tr('Repair logged — QC will re-check {no}.', { no: t.no }), 'good');
    },
  });
}

// ---------------------------------------------------------------------------------------
// Page

const TABS = [
  ['open', 'To do'],
  ['late', 'Late'],
  ['passed', 'Passed'],
  ['coming', 'Coming up'],
];

function render(app) {
  const { db, d } = app;
  const u = app.ui.quality;
  const s = d.qc.settings;
  const rows = d.taskList.map((t) => ({ t, q: d.qc.get(t.id), n: d.sched.byId[t.id] })).filter((x) => x.q && x.q.state !== 'none');
  const open = rows.filter((x) => OPEN.includes(x.q.state));
  const late = open.filter((x) => x.q.next.lateBy > 0);
  const passed = rows.filter((x) => x.q.state === 'passed');
  const coming = rows.filter((x) => x.q.state === 'after_work' && x.t.status === 'in_progress');
  const firstTime = passed.filter((x) => x.q.failures === 0).length;
  const count = (st) => open.filter((x) => x.q.state === st).length;
  const held = open.filter((x) => s.hold && x.n.successors.some((id) => d.tasks.get(id)?.status === 'not_started'));
  const list = { open, late, passed, coming }[u.tab] || open;
  const sorted = [...list].sort((a, b) => (u.tab === 'passed' ? b.q.steps.at(-1).actual.localeCompare(a.q.steps.at(-1).actual) : u.tab === 'coming' ? a.n.finish.localeCompare(b.n.finish) : a.q.next.due.localeCompare(b.q.next.due)));

  const tile = (tab, ic, label, value, foot) => html`<div class="tile clickable" data-action="ui-set" data-key="quality.tab" data-value="${tab}"><div class="label">${icon(ic)}${label}</div><div class="value">${value}</div><div class="foot">${foot}</div></div>`;
  const table = !sorted.length
    ? html`<div class="card-body">${emptyState(
        { open: 'Nothing waiting for QC.', late: 'No QC step is late.', passed: 'No task has passed QC yet.', coming: 'No running task needs QC.' }[u.tab] || '',
        u.tab === 'open' ? ' Tasks that need QC come here when they are marked complete.' : '',
      )}</div>`
    : html`<div class="table-wrap"><table class="t">
      <thead><tr><th>Task</th><th>${u.tab === 'coming' ? 'Forecast finish' : 'Completed'}</th><th>${u.tab === 'passed' ? 'Passed' : u.tab === 'coming' ? 'QC due' : 'Next step'}</th><th>Owner</th><th>Status</th><th></th></tr></thead>
      <tbody>${sorted.map(({ t, q, n }) => {
        const third = u.tab === 'passed'
          ? html`${fmtDate(q.steps.at(-1).actual)}<span class="sub">${q.failures ? `after ${plural(q.failures, 'failed check')}` : 'first time'} · ${app.userName(q.steps.at(-1).record?.by)}</span>`
          : u.tab === 'coming'
            ? html`${plural(s.inspectDays, 'working day')} after completion`
            : html`${QC_STEP[q.next.kind]} · ${fmtDate(q.next.due)}<span class="sub" style="${q.next.lateBy ? 'color:var(--serious)' : ''}">${dueText(app, q.next.due)}</span>`;
        const waiting = s.hold && q.next ? n.successors.map((id) => d.tasks.get(id)).filter((x) => x?.status === 'not_started') : [];
        return html`<tr class="click" data-action="open" data-type="task" data-id="${t.id}">
          <td><span class="mono muted">${t.no}</span> <b style="font-weight:560">${t.name}</b><span class="sub">${d.phases.get(t.phaseId)?.name || ''}${waiting.length ? ` · holding ${waiting.map((x) => x.no).join(', ')}` : ''}</span></td>
          <td class="nowrap">${u.tab === 'coming' ? fmtDate(n.finish) : fmtDate(t.actualEnd)}</td>
          <td class="nowrap">${third}</td>
          <td>${t.ownerId ? app.userName(t.ownerId) : html`<span class="muted">—</span>`}</td>
          <td>${qcPill(q.state)}${q.round > 1 && q.next ? html`<span class="sub">round ${q.round}</span>` : ''}</td>
          <td class="num" data-stop>${q.next ? qcButtons(app, t, q, { small: true }) : ''}</td>
        </tr>`;
      })}</tbody></table></div>`;

  return html`
    <div class="page-head">
      <div><h1>Quality checks</h1><p>Completed work is inspected within ${plural(s.inspectDays, 'working day')}. Work that fails is repaired within ${plural(s.repairDays, 'working day')} and re-checked within ${plural(s.recheckDays, 'working day')}, until it passes.${s.hold ? ' Tasks that depend on it wait until it passes.' : ''}</p></div>
      ${app.can('admin') ? html`<div class="page-actions"><button class="btn" data-action="qc-settings">${icon('admin')}QC settings</button></div>` : ''}
    </div>
    <div class="tiles">
      ${tile('open', 'shield', 'Awaiting inspection', count('awaiting_inspection') + count('awaiting_recheck'), `${plural(count('awaiting_recheck'), 're-check')} among them`)}
      ${tile('open', 'alert', 'Failed, awaiting repair', count('awaiting_repair'), 'sent back to the task owner')}
      ${tile('late', 'clock', 'Late', html`<span style="${late.length ? 'color:var(--critical-ink)' : ''}">${late.length}</span>`, `${plural(held.length, 'task')} holding up later work`)}
      ${tile('passed', 'checkCircle', 'Passed first time', passed.length ? `${Math.round((firstTime / passed.length) * 100)}%` : '—', `${firstTime} of ${plural(passed.length, 'passed task')}`)}
    </div>
    <div class="toolbar"><div class="seg">${TABS.map(([k, l]) => html`<button class="${u.tab === k ? 'on' : ''}" data-action="ui-set" data-key="quality.tab" data-value="${k}">${l} <span class="count ${k === 'late' && late.length ? 'alert' : ''}">${{ open, late, passed, coming }[k].length}</span></button>`)}</div></div>
    <div class="card flush">${table}</div>`;
}

export default {
  id: 'quality',
  label: 'Quality checks',
  icon: 'shield',
  defaults: { tab: 'open' },
  badge: (app) => {
    const open = [...app.d.qc.values()].filter((q) => OPEN.includes(q.state));
    const late = open.filter((q) => q.next.lateBy > 0).length;
    if (late) return { n: late, kind: 'alert', title: 'Late QC steps' };
    if (open.length) return { n: open.length, title: 'Waiting for QC' };
    return null;
  },
  render,
  actions: {
    'qc-settings': (app) => {
      app.ui.admin.tab = 'project';
      app.go('#/admin');
    },
    'qc-inspect': (app, el) => inspectForm(app, el.dataset.id),
    'qc-repair': (app, el) => repairForm(app, el.dataset.id),
    'qc-undo': async (app, el) => {
      const r = (app.db.inspections || []).find((x) => x.id === el.dataset.id);
      if (!r) return;
      const what = r.kind === 'repair' ? tr('the repair') : r.result === 'pass' ? tr('the pass') : tr('the failed check');
      if (!(await app.confirm({ title: `${tr('Undo')} ${r.no}?`, message: tr('This removes {what} and its photos, as if it was never recorded.', { what }), confirmLabel: tr('Undo'), danger: true }))) return;
      await app.mutate('DELETE', `/inspections/${r.id}`, undefined, tr('{no} removed.', { no: r.no }));
    },
  },
};
