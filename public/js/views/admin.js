import { GST_STATES } from '../gst.js';
import { billingSettings } from '../billing.js';
import { qcSettings } from '../qc.js';
import { gateSettings } from '../gates.js';
import { uploadRules, numberExample, DRAWING_TYPES } from '../uploads.js';
import { VIEWS as MODULES, SCOPES } from '../access.js';
import { html, raw, esc, icon, pill, avatar, money, fmtDate, fmtDateTime, timeAgo, plural, field, input, select, formData, emptyState, LOCALES, collectLines, asArray, withOrig } from '../ui.js';

const PERMS = [
  ['schedule', 'Edit schedule & tasks'],
  ['workorders', 'Manage work orders'],
  ['workforce', 'Manage workforce'],
  ['inventory', 'Manage inventory & issue stock'],
  ['purchasing', 'Raise & receive purchase orders'],
  ['receive', 'Receive deliveries (goods receipt)'],
  ['vendors', 'Manage vendors & price lists'],
  ['drawings', 'Upload & revise drawings'],
  ['drawings_review', 'Approve or reject drawings'],
  ['drawings_comment', 'Comment on drawings'],
  ['sitelog', 'Write the site diary (attendance, materials, weather)'],
  ['measure', 'Record measurements (measurement book)'],
  ['billing', 'Subcontracts & RA bills'],
  ['qc', 'Record QC inspections (pass / fail completed work)'],
  ['indent', 'Raise material indents (requests for materials)'],
  ['manage', 'Manage the team: owners, action items, approve large POs'],
  ['admin', 'Administration (users, roles, project)'],
];
const TABS = [
  ['team', 'Team & access', 'users'],
  ['roles', 'Roles & permissions', 'admin'],
  ['project', 'Project settings', 'building'],
  ['activity', 'Activity log', 'clock'],
  ['data', 'Data', 'download'],
];
const REF_ROUTE = { indents: 'indent', tasks: 'task', items: 'item', vendors: 'vendor', purchaseOrders: 'po', workOrders: 'wo', workers: 'worker', actions: 'action', dailyLogs: 'log', subcontracts: 'subcontract', labourContractors: 'contractor' };

function teamTab(app) {
  const { db, d } = app;
  // People are shared by every project: only administrators of the whole system change them.
  const isAdmin = app.user?.baseRoleId === 'admin';
  const many = (db.projectList || []).length > 1 || (db.allProjects || []).length > 1;
  return html`<div class="card flush">
    <div class="card-head"><div><h2>Team members</h2><div class="sub">Each person's role decides what they can change and what they see (Roles &amp; permissions → What each role sees).${many ? ' People are shared by all projects; a person can have a different role, or no access, on a project.' : ''}</div></div>${isAdmin ? html`<button class="btn primary" data-action="user-new">${icon('plus')}Add person</button>` : ''}</div>
    <div class="table-wrap"><table class="t">
      <thead><tr><th>Name</th><th>Title</th><th>Role</th><th>Email (sign-in)</th><th>Status</th><th></th></tr></thead>
      <tbody>${db.users.map((u) => html`<tr>
        <td><span style="display:inline-flex;align-items:center;gap:8px">${avatar(u.name)}<b style="font-weight:560">${u.name}</b>${u.id === app.user?.id ? html`<span class="pill info">${icon('eye')}You</span>` : ''}</span></td>
        <td>${u.title || '—'}</td>
        <td>${u.noAccess ? pill('neutral', 'No access here', 'lock') : d.roles.get(u.roleId)?.name || '—'}${u.baseRoleId && u.baseRoleId !== u.roleId && !u.noAccess ? html`<span class="sub">usually ${d.roles.get(u.baseRoleId)?.name || u.baseRoleId}</span>` : ''}${many && Object.keys(u.projectRoles || {}).length ? html`<span class="sub">${plural(Object.keys(u.projectRoles).length, 'project')} set differently</span>` : ''}</td>
        <td>${u.email || html`<span class="muted">—</span>`}</td>
        <td>${u.active === false ? pill('neutral', 'Deactivated', 'minus') : u.hasPassword ? pill('good', 'Can sign in', 'check') : pill('warning', 'No password yet', 'lock')}</td>
        <td class="nowrap" style="text-align:right">
          ${isAdmin && u.active !== false ? html`<button class="btn sm" data-action="user-password" data-id="${u.id}">${icon('lock')}${u.hasPassword ? 'Reset password' : 'Set password'}</button>` : ''}
          ${isAdmin ? html`<button class="btn sm ghost icon" data-action="user-edit" data-id="${u.id}" aria-label="Edit">${icon('edit')}</button>${u.id !== app.user?.id ? html`<button class="btn sm ghost icon danger" data-action="user-delete" data-id="${u.id}" aria-label="Delete">${icon('trash')}</button>` : ''}` : ''}
        </td>
      </tr>`)}</tbody>
    </table></div>
  </div>
  <div class="notice" style="margin-top:14px">${icon('info')}<div>People sign in with their email and a password. Set a password for each person, then share it with them privately — they can change it from the lock icon at the top right. Deactivating someone signs them out immediately.</div></div>`;
}

function rolesTab(app) {
  const { db } = app;
  const isAdmin = app.can('admin');
  return html`<div class="card flush">
    <div class="card-head"><div><h2>Permission matrix</h2><div class="sub">${isAdmin ? 'Tick a box to grant a permission. Changes apply immediately.' : 'Only administrators can change permissions.'}</div></div></div>
    <div class="table-wrap"><table class="t matrix">
      <thead><tr><th>Permission</th>${db.roles.map((r) => html`<th>${r.name}<div class="small muted" style="font-weight:400">${plural(db.users.filter((u) => u.roleId === r.id && u.active !== false).length, 'person', 'people')}</div></th>`)}</tr></thead>
      <tbody>${PERMS.map(([key, label]) => html`<tr><td>${label}</td>${db.roles.map((r) => {
        const locked = !isAdmin || (r.id === 'admin' && key === 'admin');
        return html`<td><input type="checkbox" ${raw(r.permissions.includes(key) ? 'checked' : '')} ${raw(locked ? 'disabled' : '')} data-change="role-perm" data-role="${r.id}" data-perm="${key}" aria-label="${r.name}: ${label}"></td>`;
      })}</tr>`)}</tbody>
    </table></div>
  </div>
  ${seesTable(app)}
  <div class="grid three" style="margin-top:16px">${db.roles.map((r) => html`<div class="card" style="padding:14px 16px"><h3>${r.name}</h3><p class="small ink2" style="margin:4px 0 0">${r.description || ''}</p><div class="small muted" style="margin-top:8px">${r.permissions.length ? `${r.permissions.length} of ${PERMS.length} permissions` : 'Read-only'}</div></div>`)}</div>`;
}

/** Which records and modules each role sees (administrators and anyone who can manage the team see everything). */
function seesTable(app) {
  const { db } = app;
  const isAdmin = app.user?.baseRoleId === 'admin';
  const full = (r) => r.id === 'admin' || r.permissions.includes('manage') || r.permissions.includes('admin');
  return html`<div class="card flush" style="margin-top:16px">
    <div class="card-head"><div><h2>What each role sees</h2><div class="sub">Limits each person's dashboard, menu and phone view to their own work. The server only sends them those records, and refuses changes to work that isn't theirs. Roles that can manage the team (and administrators) always see everything, including Oversight.</div></div></div>
    <div class="table-wrap"><table class="t matrix">
      <thead><tr><th>Role</th><th>Records</th>${MODULES.map(([, l]) => html`<th class="small">${l}</th>`)}</tr></thead>
      <tbody>${db.roles.map((r) => {
        const locked = !isAdmin || full(r);
        const views = r.views;
        return html`<tr><td><b>${r.name}</b>${full(r) ? html`<span class="sub">sees everything</span>` : ''}</td>
          <td>${full(r) ? html`<span class="small muted">Everything</span>` : select('', SCOPES.map(([value, label]) => ({ value, label })), r.scope || 'all', { attrs: `data-change="role-scope" data-role="${r.id}" aria-label="${r.name}: records" ${locked ? 'disabled' : ''}` })}</td>
          ${MODULES.map(([k, l]) => html`<td><input type="checkbox" ${raw(full(r) || !Array.isArray(views) || views.includes(k) ? 'checked' : '')} ${raw(locked ? 'disabled' : '')} data-change="role-view" data-role="${r.id}" data-view="${k}" aria-label="${r.name}: ${l}"></td>`)}
        </tr>`;
      })}</tbody>
    </table></div>
    <div class="card-body small ink2"><b>Records:</b> “Material work only” shows tasks that need materials and their work orders, plus all stock, indents, orders and vendors (storekeeper, procurement). “Only their own” shows the tasks they own and the work orders they supervise or raised, with just the materials and drawings those need (site supervisors). Everyone always has My work. Give a person a role per project under Team &amp; access to limit them to particular sites.</div>
  </div>`;
}

/** Admin → Project → Upload standards: how drawings and site photos must be filed. */
function uploadFields(app, dis) {
  const r = uploadRules(app.db.project);
  const dw = r.drawings;
  const ph = r.photos;
  const yesNo = (name, on, label) => html`<label class="checkbox"><input type="checkbox" name="${name}" value="true" ${raw(on ? 'checked' : '')} ${raw(dis)}>${label}</label>`;
  return html`<div class="field full"><label>Upload standards — drawings</label>
      <div class="bill-grid">
        <label class="small">Drawing number format<input name="ur_numberPattern" value="${dw.numberPattern}" placeholder="any" ${raw(dis)}></label>
        <label class="small">Largest file (MB)<input type="number" min="1" max="50" name="ur_maxMb" value="${dw.maxMb}" ${raw(dis)}></label>
        <label class="small">Sheet sizes (comma-separated)<input name="ur_sheetSizes" value="${dw.sheetSizes.join(', ')}" ${raw(dis)}></label>
        <label class="small wide">Scales (comma-separated)<input name="ur_scales" value="${dw.scales.join(', ')}" ${raw(dis)}></label>
      </div>
      <label class="small stack-label">Disciplines — one per line as CODE=Name<textarea name="ur_disciplines" rows="4" ${raw(dis)}>${dw.disciplines.map((x) => `${x.code}=${x.name}`).join('\n')}</textarea></label>
      <div class="wk-days" style="margin-top:6px">${Object.keys(DRAWING_TYPES).map((t) => html`<label class="checkbox"><input type="checkbox" name="ur_types" value="${t}" ${raw(dw.types.includes(t) ? 'checked' : '')} ${raw(dis)}>${t.toUpperCase()}</label>`)}</div>
      <div class="wk-days" style="margin-top:6px">${yesNo('ur_requireLocation', dw.requireLocation, 'Must name its floors / block')}${yesNo('ur_requireTask', dw.requireTask, 'Must be linked to a task')}${yesNo('ur_requireSheet', dw.requireSheet, 'Must give sheet size and scale')}${yesNo('ur_requireRevNote', dw.requireRevNote, 'Revisions must say what changed')}</div>
      <span class="hint">Number format: {DISC} discipline code, {N} digits, {A} letters, {X} letters or digits; anything else is typed as is. Example: <b>{DISC}-{N}</b> accepts ${numberExample({ drawings: { ...dw, numberPattern: '{DISC}-{N}' } })}; now: ${dw.numberPattern ? html`<b>${numberExample(r)}</b>` : 'any number'}. Rules apply to new drawings and uploads; existing ones keep their numbers.</span>
    </div>
    <div class="field full"><label>Upload standards — site photos</label>
      <div class="bill-grid">
        <label class="small wide">Categories (comma-separated)<input name="ur_categories" value="${ph.categories.join(', ')}" ${raw(dis)}></label>
        <label class="small">Largest photo (MB)<input type="number" min="1" max="15" name="ur_photoMaxMb" value="${ph.maxMb}" ${raw(dis)}></label>
      </div>
      <div class="wk-days" style="margin-top:6px">${yesNo('ur_requireCaption', ph.requireCaption, 'Caption required')}${yesNo('ur_photoLocation', ph.requireLocation, 'Floor required (task photos use the task’s floor)')}</div>
      <span class="hint">Photos are tagged with a category and floor, and keep the time taken, the time uploaded and who uploaded them (see Oversight → Uploads).</span>
    </div>`;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const holRow = (h, dis) => html`<div class="line-row hol" data-line>
  <input type="date" value="${h.date || ''}" data-field="date" aria-label="Holiday date" ${raw(dis)}>
  <input type="text" value="${h.name || ''}" placeholder="e.g. Diwali" data-field="name" aria-label="Holiday name" ${raw(dis)}>
  ${dis ? html`<span></span>` : html`<button type="button" class="btn ghost icon" data-action="lines-remove" aria-label="Remove">${icon('x')}</button>`}
</div>`;

const slowRow = (x, dis) => html`<div class="line-row slow" data-line>
  <input type="text" value="${x.name || ''}" placeholder="e.g. Monsoon" data-field="name" aria-label="Name" ${raw(dis)}>
  <input type="date" value="${x.from || ''}" data-field="from" aria-label="From" ${raw(dis)}>
  <input type="date" value="${x.to || ''}" data-field="to" aria-label="To" ${raw(dis)}>
  <input type="number" min="10" max="99" value="${x.output ?? 70}" data-field="output" aria-label="Output percent" ${raw(dis)}>
  ${select('', [{ value: 'outdoor', label: 'Outdoor work' }, { value: 'all', label: 'All work' }], x.scope || 'outdoor', { attrs: `data-field="scope" aria-label="Applies to" ${dis}` })}
  ${dis ? html`<span></span>` : html`<button type="button" class="btn ghost icon" data-action="lines-remove" aria-label="Remove">${icon('x')}</button>`}
</div>`;

function projectTab(app) {
  const { db, d } = app;
  const p = db.project;
  const isAdmin = app.can('admin');
  const dis = isAdmin ? '' : 'disabled';
  return html`<div class="grid two">
    <div class="card"><div class="card-head"><h2>Project</h2></div><div class="card-body">
      <form class="form" data-project-form>
        ${field('Project name', input('name', p.name, { required: true, attrs: dis }), { full: true })}
        ${field('Client', input('client', p.client, { attrs: dis }))}
        ${field('Site / location', input('location', p.location, { attrs: dis }))}
        ${field('Start date', input('startDate', p.startDate, { type: 'date', required: true, attrs: dis }), { hint: 'The planned schedule is calculated from this date.' })}
        ${field('Target handover', input('targetHandover', p.targetHandover || '', { type: 'date', attrs: dis }), { hint: 'The contractual handover date. Pace & forecast measures the schedule buffer against it.' })}
        ${field('Working hours per day', input('dayHours', p.dayHours ?? 8, { type: 'number', min: 1, max: 24, step: 0.5, attrs: dis }), { hint: 'The Calendar flags anyone assigned more estimated hours than this in one day.' })}
        ${field('Schedule buffer if no target (%)', input('bufferPct', p.bufferPct ?? 10, { type: 'number', min: 0, max: 100, step: 1, attrs: dis }), { hint: 'Without a target date, the target is the planned finish plus this share of the planned duration.' })}
        ${field('Currency', input('currency', p.currency, { attrs: `${dis} maxlength="3"`, placeholder: 'INR' }), { hint: '3-letter code: INR, USD, EUR, GBP, AED…' })}
        ${field('Number & date style', select('locale', LOCALES, p.locale || '', { attrs: dis }), { hint: 'Indian style shows 12,34,567 and lakh/crore (₹12.35L, ₹1.23Cr).' })}
        ${field('Site GST state', select('gstState', GST_STATES.map(([c, n]) => ({ value: c, label: `${c} · ${n}` })), p.gstState || '', { placeholder: '— not set —', attrs: dis }), { hint: 'Vendors in this state charge CGST + SGST; others charge IGST.' })}
        ${field('GST in material cost', select('gstInCost', [{ value: 'true', label: 'Yes — GST is a cost (no input tax credit)' }, { value: 'false', label: 'No — GST is claimed back' }], String(p.gstInCost !== false), { attrs: dis }), { hint: 'Input credit is usually blocked for constructing your own building. Ask your CA.' })}
        ${field('E-way bill above', input('ewayThreshold', p.ewayThreshold ?? 50000, { type: 'number', min: 0, step: 'any', attrs: dis }), { hint: 'Deliveries worth more than this are asked for an e-way bill number. ₹50,000 between states; some states set a different limit within the state.' })}
        <div class="field full"><label>Subcontract billing (TDS, retention)</label>
          <div class="bill-grid">${[['tdsIndividual', 'TDS % individual/HUF'], ['tdsOther', 'TDS % others'], ['tdsNoPan', 'TDS % without PAN'], ['tdsSingle', 'No TDS up to (per bill)'], ['tdsYear', '…and per year'], ['retentionPct', 'Retention % (default)'], ['advanceRecoveryPct', 'Advance recovery % (default)']].map(([k, l]) => html`<label class="small">${l}<input type="number" min="0" step="any" name="billing_${k}" value="${billingSettings(p)[k]}" ${raw(dis)}></label>`)}</div>
          <span class="hint">Used for RA bills. Check the rates and limits against the current Income-tax rules (contractor payments, formerly 194C) with your CA.</span>
        </div>
        ${field('Total budget', input('budget', p.budget, { type: 'number', min: 0, step: 'any', attrs: dis }), { hint: `Task budgets + materials come to ${money(d.estimateAtCompletion)}.` })}
        ${field('PO approval needed above', input('poApprovalLimit', p.poApprovalLimit || '', { type: 'number', min: 0, step: 'any', placeholder: 'Off', attrs: dis }), { hint: `Purchase orders worth more than this (incl. GST) must be approved by someone who can manage the team before procurement places them. Leave empty or 0 to switch it off. ${plural(db.users.filter((x) => x.active !== false && (app.d.roles.get(x.roleId)?.permissions || []).includes('manage')).length, 'person', 'people')} can approve.` })}
        <div class="field full"><label>Start gates</label>
          <div class="bill-grid">
            <label class="small wide">Enforce<select name="sg_mode" ${raw(dis)}>${[['block', 'Block — only a manager can start anyway'], ['warn', 'Warn — show what is missing'], ['off', 'Off']].map(([v, l]) => html`<option value="${v}" ${raw(gateSettings(p).mode === v ? 'selected' : '')}>${l}</option>`)}</select></label>
            ${[['drawingDays', 'Drawing approved (days before start)'], ['orderBuffer', 'Days to raise, approve and place an order (added to vendor lead time)'], ['woDays', 'Work order raised (days before start)']].map(([k, l]) => html`<label class="small">${l}<input type="number" min="0" max="180" step="1" name="sg_${k}" value="${gateSettings(p)[k]}" ${raw(dis)}></label>`)}
          </div>
          <span class="hint">Before a task starts it can need an approved drawing, its materials on site and a work order (ticked per task in its Edit form). The days set when each must be arranged, worked back from the task's forecast start; Overview flags anything due within a week.</span>
        </div>
        ${uploadFields(app, dis)}
        ${field('Indents need approval', select('indentApproval', [{ value: 'true', label: 'Yes — a manager approves each indent' }, { value: 'false', label: 'No — procurement can order them straight away' }], String(p.indentApproval !== false), { attrs: dis }), { hint: 'Indents are requests for materials raised from site (Materials → Indents).' })}
        <div class="field full"><label>Quality checks (QC)</label>
          <div class="bill-grid">${[['inspectDays', 'Inspect within (working days of completion)'], ['repairDays', 'Repair within (working days of a failed check)'], ['recheckDays', 'Re-check within (working days of the repair)']].map(([k, l]) => html`<label class="small">${l}<input type="number" min="0" max="60" step="1" name="qc_${k}" value="${qcSettings(p)[k]}" ${raw(dis)}></label>`)}
            <label class="small">Later tasks wait for QC to pass<select name="qc_hold" ${raw(dis)}><option value="true" ${raw(qcSettings(p).hold ? 'selected' : '')}>Yes — hold them</option><option value="false" ${raw(qcSettings(p).hold ? '' : 'selected')}>No — QC runs alongside</option></select></label>
            <label class="small">New tasks need QC<select name="qc_newTasks" ${raw(dis)}><option value="true" ${raw(qcSettings(p).newTasks ? 'selected' : '')}>Yes</option><option value="false" ${raw(qcSettings(p).newTasks ? '' : 'selected')}>No</option></select></label>
          </div>
          <span class="hint">Completed work is inspected; work that fails is repaired and re-checked until it passes, and each step is flagged when it's late. Each task can be switched on or off in its Edit form. ${plural(db.users.filter((x) => x.active !== false && (app.d.roles.get(x.roleId)?.permissions || []).includes('qc')).length, 'person', 'people')} can record inspections (Roles &amp; permissions → QC).</span>
        </div>
        <div class="field full"><label>Site location (for the weather forecast)</label>
          <div class="loc-row">${icon('mapPin')}<b data-loc-label>${p.siteLabel || 'Not set'}</b><span class="muted small" data-loc-coords>${p.siteLat != null ? `${p.siteLat}, ${p.siteLon}` : ''}</span></div>
          <input type="hidden" name="siteLat" value="${p.siteLat ?? ''}"><input type="hidden" name="siteLon" value="${p.siteLon ?? ''}"><input type="hidden" name="siteLabel" value="${p.siteLabel || ''}">
          ${isAdmin ? html`<div class="loc-search"><input type="search" placeholder="Search town or city…" data-loc-q data-enter="loc-search" aria-label="Search town or city"><button type="button" class="btn" data-action="loc-search">${icon('search')}Find</button></div><div data-loc-results class="loc-results"></div><span class="hint">Pick a result, then save. The forecast refreshes automatically.</span>` : ''}
        </div>
        <div class="field full"><label>Working calendar</label>
          <div class="wk-days">${WEEKDAYS.map((n, i) => html`<label class="checkbox"><input type="checkbox" name="weeklyOff" value="${i}" ${raw((p.weeklyOff || []).includes(i) ? 'checked' : '')} ${raw(dis)}>${n}</label>`)}</div>
          <span class="hint">Tick the weekly day off. Task durations are working days, so offs and the holidays below are skipped when dates are worked out.${!(p.weeklyOff || []).length && !(p.holidays || []).length ? ' Right now every day counts as a working day.' : ''}</span>
        </div>
        <div class="field full" data-lines="hol"><label>Holidays (${(p.holidays || []).length})</label>
          <template>${holRow({}, dis)}</template>
          <div class="lines lines-rows">${(p.holidays || []).map((h) => holRow(h, dis))}</div>
          ${isAdmin ? html`<div><button type="button" class="btn sm" data-action="lines-add" data-target="hol">${icon('plus')}Add holiday</button></div>` : ''}
          <span class="hint">National, state and festival holidays when the site is shut. Festival dates change every year.</span>
        </div>
        <div class="field full" data-lines="slow"><label>Slow periods (${(p.slowPeriods || []).length})</label>
          <div class="line-row slow line-head"><span>Name</span><span>From</span><span>To</span><span>Output %</span><span>Applies to</span><span></span></div>
          <template>${slowRow({}, dis)}</template>
          <div class="lines lines-rows">${(p.slowPeriods || []).map((x) => slowRow(x, dis))}</div>
          ${isAdmin ? html`<div><button type="button" class="btn sm" data-action="lines-add" data-target="slow">${icon('plus')}Add slow period</button></div>` : ''}
          <span class="hint">The site is open but less gets done: e.g. <b>Monsoon</b>, outdoor work at 70%; <b>Diwali–Chhath</b> or <b>Holi</b>, when migrant labour goes home, all work at 60%. Tasks running through them are stretched; outdoor means weather-sensitive tasks.</span>
        </div>
        ${isAdmin ? html`<div class="field full" style="align-items:flex-start"><button class="btn primary" data-action="project-save">Save project settings</button></div>` : ''}
      </form>
    </div></div>
    <div class="card flush"><div class="card-head"><div><h2>Phases</h2><div class="sub">Work-breakdown groups for tasks</div></div>${isAdmin ? html`<button class="btn sm" data-action="phase-new">${icon('plus')}Add phase</button>` : ''}</div>
      <div class="table-wrap"><table class="t compact"><thead><tr><th class="num">#</th><th>Code</th><th>Name</th><th class="num">Tasks</th><th></th></tr></thead>
      <tbody>${d.phaseList.map((ph) => html`<tr><td class="num">${ph.order}</td><td class="mono">${ph.code}</td><td>${ph.name}</td><td class="num">${d.phaseStats[ph.id]?.count || 0}</td>
        <td class="nowrap" style="text-align:right">${isAdmin ? html`<button class="btn sm ghost icon" data-action="phase-edit" data-id="${ph.id}" aria-label="Edit phase">${icon('edit')}</button><button class="btn sm ghost icon danger" data-action="phase-delete" data-id="${ph.id}" aria-label="Delete phase">${icon('trash')}</button>` : ''}</td></tr>`)}</tbody></table></div>
    </div>
  </div>`;
}

function activityTab(app) {
  const { db } = app;
  const u = app.ui.admin;
  const list = db.activity.filter((a) => !u.who || a.userId === u.who).slice(0, 300);
  return html`<div class="card">
    <div class="card-head"><div><h2>Activity log</h2><div class="sub">Every change, who made it and when</div></div>
      ${select('who', [{ value: '', label: 'Everyone' }, ...db.users.map((x) => ({ value: x.id, label: x.name }))], u.who || '', { attrs: 'data-change="ui-set" data-key="admin.who" aria-label="Filter by person"' })}</div>
    <div class="card-body">${list.length
      ? list.map((a) => {
          const target = a.ref && (a.ref.type === 'drawings' ? `data-action="go" data-href="#/drawings/${esc(a.ref.id)}"` : REF_ROUTE[a.ref.type] ? `data-action="open" data-type="${REF_ROUTE[a.ref.type]}" data-id="${esc(a.ref.id)}"` : '');
          return html`<div class="activity-item">${avatar(app.userName(a.userId))}<div style="flex:1"><b>${app.userName(a.userId)}</b> ${target ? html`<a href="#" ${raw(target)}>${a.text}</a>` : a.text}<div class="when" title="${fmtDateTime(a.at)}">${timeAgo(a.at)} · ${fmtDateTime(a.at)}</div></div></div>`;
        })
      : emptyState('No activity yet.')}</div>
  </div>`;
}

function dataTab(app) {
  const isAdmin = app.can('admin');
  const { db } = app;
  return html`<div class="grid two">
    <div class="card"><div class="card-head"><h2>Back up</h2></div><div class="card-body">
      <p class="ink2" style="margin-top:0">Everything is stored in the SQLite database <span class="mono">data/pms.db</span> next to the app, with uploaded drawings in <span class="mono">data/uploads/</span>. Download a copy as JSON any time (passwords are left out).</p>
      ${isAdmin ? html`<a class="btn" href="/api/export" download>${icon('download')}Download database (JSON)</a>` : html`<p class="muted">Only administrators can download the database.</p>`}
      <dl class="kv" style="margin-top:16px">
        <dt>Action items</dt><dd>${(db.actions || []).length}</dd>
        <dt>Tasks</dt><dd>${db.tasks.length}</dd><dt>Inventory items</dt><dd>${db.items.length}</dd><dt>Vendors</dt><dd>${db.vendors.length}</dd>
        <dt>Purchase orders</dt><dd>${db.purchaseOrders.length}</dd><dt>Work orders</dt><dd>${db.workOrders.length}</dd><dt>Drawings</dt><dd>${db.drawings.length} (${db.drawings.reduce((a, x) => a + x.revisions.length, 0)} revisions)</dd>
      </dl>
    </div></div>
    <div class="card"><div class="card-head"><div><h2>Check data</h2><div class="sub">Every link between records, stock against its history, statuses against their numbers</div></div>${isAdmin ? html`<button class="btn" data-action="data-check">${icon('shield')}Run check</button>` : ''}</div><div class="card-body" data-check-result>
      ${app.ui.admin.check ? checkResult(app.ui.admin.check) : html`<p class="ink2" style="margin-top:0">${isAdmin ? 'Runs in a second and changes nothing. The server also runs it every time it starts and prints anything it finds in the terminal.' : 'Only administrators can run the data check.'}</p>`}
    </div></div>
    <div class="card"><div class="card-head"><h2>Start over</h2></div><div class="card-body">
      ${isAdmin
        ? html`<p class="ink2" style="margin-top:0">Replace the sample building with your own project, or restore the sample to explore again. Download a backup first — this can't be undone.</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn danger" data-action="data-reset" data-mode="blank">${icon('trash')}Start a blank project</button><button class="btn" data-action="data-reset" data-mode="sample">${icon('refresh')}Restore sample project</button></div>
          <p class="small muted">A blank project keeps the team, roles, phases and project settings, and clears tasks, inventory, vendors, orders, work orders and drawings.</p>`
        : html`<p class="muted">Only administrators can reset data.</p>`}
    </div></div>
  </div>`;
}

function checkResult(r) {
  return html`${r.issues.length
    ? html`<div class="notice crit">${icon('alertCircle')}<div><b>${plural(r.issues.length, 'problem')} found</b> (checked ${fmtDateTime(r.at)}). Nothing has been changed — fix them where they are, or ask for help with the list below.</div></div>
      <div class="list" style="margin-top:10px">${r.issues.slice(0, 200).map((i) => html`<div class="list-item"><span class="pill neutral">${i.area}</span><div class="grow small">${i.text}</div></div>`)}</div>`
    : html`<div class="notice info">${icon('checkCircle')}<div><b>All clear</b> (checked ${fmtDateTime(r.at)}). ${r.checks.length} checks passed across ${plural(Object.values(r.counts).reduce((a, b) => a + b, 0), 'record')}.</div></div>
      <ul class="small ink2" style="margin:10px 0 0;padding-left:18px">${r.checks.map((c) => html`<li>${c}</li>`)}</ul>`}`;
}

function render(app) {
  const u = app.ui.admin;
  const body = { team: teamTab, roles: rolesTab, project: projectTab, activity: activityTab, data: dataTab }[u.tab] || teamTab;
  return html`
    <div class="page-head"><div><h1>Admin</h1><p>People, permissions, project settings and the audit trail.</p></div></div>
    <div class="toolbar"><div class="seg">${TABS.map(([k, l, ic]) => html`<button class="${u.tab === k ? 'on' : ''}" data-action="ui-set" data-key="admin.tab" data-value="${k}">${icon(ic)}${l}</button>`)}</div></div>
    ${body(app)}`;
}

function userForm(app, id) {
  const u = id ? app.d.users.get(id) : null;
  const body = html`<div class="form">
    ${field('Full name', input('name', u?.name, { required: true }), { full: true })}
    ${field('Job title', input('title', u?.title, { placeholder: 'e.g. Site engineer' }))}
    ${field('Email', input('email', u?.email, { type: 'email' }))}
    ${field((app.db.allProjects || []).length > 1 ? 'Usual role (every project)' : 'Role', select('roleId', app.db.roles.map((r) => ({ value: r.id, label: r.name })), u?.baseRoleId || u?.roleId || 'viewer', { required: true }))}
    ${field('Status', select('active', [{ value: 'true', label: 'Active' }, { value: 'false', label: 'Deactivated' }], String(u?.active !== false)))}
    ${(app.db.allProjects || []).length > 1 ? html`<div class="field full"><label>On each project</label>
      <div class="proj-roles">${app.db.allProjects.map((p) => html`<label class="small">${p.name}${p.archived ? ' (archived)' : ''}${select(`pr_${p.id}`, [{ value: 'default', label: 'Usual role' }, ...app.db.roles.map((r) => ({ value: r.id, label: r.name })), { value: 'none', label: 'No access' }], u?.projectRoles?.[p.id] || 'default')}</label>`)}</div>
      <span class="hint">Administrators can open every project. “No access” hides the project from them entirely.</span>
    </div>` : ''}
  </div>`;
  app.modal({
    title: u ? `Edit ${u.name}` : 'Add person',
    body: String(body),
    submitLabel: u ? 'Save changes' : 'Add person',
    onSubmit: async (form, data) => {
      const payload = { ...Object.fromEntries(Object.entries(data).filter(([k]) => !k.startsWith('pr_'))), active: data.active === 'true' };
      if ((app.db.allProjects || []).length > 1) payload.projectRoles = Object.fromEntries(Object.entries(data).filter(([k, v]) => k.startsWith('pr_') && v !== 'default').map(([k, v]) => [k.slice(3), v]));
      if (u && u.active !== false && !payload.active) {
        const owns = app.db.tasks.filter((t) => t.ownerId === u.id && t.status !== 'done').length + (app.db.actions || []).filter((a) => a.assigneeId === u.id && a.status === 'open').length + app.db.workOrders.filter((w) => w.supervisorId === u.id && ['open', 'in_progress'].includes(w.status)).length;
        if (owns) app.toast(`${u.name} is still responsible for ${plural(owns, 'item')}. Hand their tasks and work orders over under My work → Team, and their action items from My work → Action items.`, 'info');
      }
      if (u) await app.call('PATCH', `/users/${u.id}`, withOrig({ ...u, roleId: u.baseRoleId || u.roleId }, payload));
      else await app.call('POST', '/users', payload);
      app.toast(u ? 'Saved.' : `${data.name} added.`);
    },
  });
}

function phaseForm(app, id) {
  const ph = id ? app.d.phases.get(id) : null;
  const body = html`<div class="form">
    ${field('Code', input('code', ph?.code, { required: true, placeholder: 'e.g. LND' }))}
    ${field('Order', input('order', ph?.order ?? app.db.phases.length + 1, { type: 'number', min: 0 }))}
    ${field('Name', input('name', ph?.name, { required: true, placeholder: 'e.g. Landscaping' }), { full: true })}
  </div>`;
  app.modal({
    title: ph ? `Edit phase ${ph.code}` : 'Add phase',
    body: String(body),
    onSubmit: async (form, data) => {
      if (ph) await app.call('PATCH', `/phases/${ph.id}`, data);
      else await app.call('POST', '/phases', data);
      app.toast('Phase saved.');
    },
  });
}

export default {
  id: 'admin',
  label: 'Admin',
  icon: 'admin',
  defaults: { tab: 'team', who: '', check: null },
  render,
  actions: {
    'user-new': (app) => userForm(app, null),
    'user-edit': (app, el) => userForm(app, el.dataset.id),
    'user-password': (app, el) => {
      const u = app.d.users.get(el.dataset.id);
      const self = u.id === app.user?.id;
      app.modal({
        title: `${u.hasPassword ? 'Reset' : 'Set'} password · ${u.name}`,
        body: String(html`
          ${!u.email ? html`<div class="notice warn" style="margin-bottom:12px">${icon('alertCircle')}<div>${u.name} has no email address yet. Add one with the edit button first — it's what they sign in with.</div></div>` : html`<p class="ink2" style="margin:0 0 12px">${u.name} signs in as <b>${u.email}</b>.${u.hasPassword && !self ? ' Setting a new password signs them out everywhere.' : ''}</p>`}
          <div class="form">
            <div class="field full"><label>New password</label><input type="password" name="password" required minlength="8" autocomplete="new-password"><span class="hint">At least 8 characters. Share it with them privately.</span></div>
            <div class="field full"><label>Repeat password</label><input type="password" name="again" required autocomplete="new-password"></div>
          </div>`),
        submitLabel: 'Save password',
        onSubmit: async (form, data) => {
          if (data.password !== data.again) throw new Error("The passwords don't match.");
          await app.call('POST', `/users/${u.id}/password`, { password: data.password });
          app.toast(`Password saved for ${u.name}.`);
        },
      });
    },
    'user-delete': async (app, el) => {
      const u = app.d.users.get(el.dataset.id);
      if (!(await app.confirm({ title: `Delete ${u.name}?`, message: 'Their past activity stays in the log. To keep them on record, deactivate them instead.', confirmLabel: 'Delete', danger: true }))) return;
      app.mutate('DELETE', `/users/${u.id}`, undefined, `${u.name} deleted.`);
    },
    'data-check': async (app) => {
      try {
        const r = await app.call('GET', '/admin/check');
        app.ui.admin.check = { ...r, at: new Date().toISOString() };
        app.render();
        app.toast(r.issues.length ? `${plural(r.issues.length, 'problem')} found.` : 'All clear — no problems found.', r.issues.length ? 'error' : 'good');
      } catch (e) {
        app.toast(e.message, 'error');
      }
    },
    'role-scope': (app, el) => app.mutate('PATCH', `/roles/${el.dataset.role}`, { scope: el.value }, `${app.d.roles.get(el.dataset.role).name}: records updated.`),
    'role-view': async (app, el) => {
      const role = app.d.roles.get(el.dataset.role);
      const views = new Set(Array.isArray(role.views) ? role.views : MODULES.map(([k]) => k));
      if (el.checked) views.add(el.dataset.view);
      else views.delete(el.dataset.view);
      const all = MODULES.every(([k]) => views.has(k));
      await app.mutate('PATCH', `/roles/${role.id}`, { views: all ? null : [...views] }, `${role.name}: modules updated.`);
      app.render();
    },
    'role-perm': async (app, el) => {
      const role = app.d.roles.get(el.dataset.role);
      const perms = new Set(role.permissions);
      if (el.checked) perms.add(el.dataset.perm);
      else perms.delete(el.dataset.perm);
      await app.mutate('PATCH', `/roles/${role.id}`, { permissions: [...perms] }, `${role.name} permissions updated.`);
      app.render();
    },
    'project-save': async (app, el) => {
      const form = el.closest('form');
      const data = formData(form);
      data.weeklyOff = asArray(data.weeklyOff).map(Number);
      data.billing = Object.fromEntries(Object.keys(data).filter((k) => k.startsWith('billing_')).map((k) => [k.slice(8), data[k]]));
      data.startGates = Object.fromEntries(Object.keys(data).filter((k) => k.startsWith('sg_')).map((k) => [k.slice(3), data[k]]));
      data.qc = Object.fromEntries(Object.keys(data).filter((k) => k.startsWith('qc_')).map((k) => [k.slice(3), data[k]]));
      const on = (n) => !!form.querySelector(`[name="${n}"]`)?.checked;
      data.uploadRules = {
        drawings: {
          numberPattern: data.ur_numberPattern || '',
          maxMb: data.ur_maxMb,
          sheetSizes: data.ur_sheetSizes,
          scales: data.ur_scales,
          disciplines: String(data.ur_disciplines || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => ({ code: l.split('=')[0], name: l.split('=').slice(1).join('=') || l })),
          types: asArray(data.ur_types),
          requireLocation: on('ur_requireLocation'),
          requireTask: on('ur_requireTask'),
          requireSheet: on('ur_requireSheet'),
          requireRevNote: on('ur_requireRevNote'),
        },
        photos: { categories: data.ur_categories, maxMb: data.ur_photoMaxMb, requireCaption: on('ur_requireCaption'), requireLocation: on('ur_photoLocation') },
      };
      for (const k of Object.keys(data)) if (k.startsWith('ur_')) delete data[k];
      data.holidays = collectLines(form, 'hol').filter((h) => h.date);
      data.slowPeriods = collectLines(form, 'slow').filter((x) => x.from || x.to || x.name.trim());
      if (!(await app.mutate('PUT', '/project', data, 'Project settings saved.'))) return;
      app.weather = null;
      app.loadWeather(true);
    },
    'loc-search': async (app, el) => {
      const form = el.closest('form');
      const q = form.querySelector('[data-loc-q]').value.trim();
      const box = form.querySelector('[data-loc-results]');
      box.textContent = 'Searching…';
      try {
        const r = await app.call('GET', `/geocode?q=${encodeURIComponent(q)}`);
        box.innerHTML = r.results.length
          ? String(html`${r.results.map((x) => html`<button type="button" class="btn sm" data-action="loc-pick" data-lat="${x.lat}" data-lon="${x.lon}" data-label="${x.label}">${icon('mapPin')}${x.label}</button>`)}`)
          : 'No places found.';
      } catch (e) {
        box.textContent = e.message;
      }
    },
    'loc-pick': (app, el) => {
      const form = el.closest('form');
      form.siteLat.value = el.dataset.lat;
      form.siteLon.value = el.dataset.lon;
      form.siteLabel.value = el.dataset.label;
      form.querySelector('[data-loc-label]').textContent = el.dataset.label;
      form.querySelector('[data-loc-coords]').textContent = `${el.dataset.lat}, ${el.dataset.lon} — save to apply`;
      form.querySelector('[data-loc-results]').innerHTML = '';
    },
    'phase-new': (app) => phaseForm(app, null),
    'phase-edit': (app, el) => phaseForm(app, el.dataset.id),
    'phase-delete': async (app, el) => {
      const ph = app.d.phases.get(el.dataset.id);
      if (!(await app.confirm({ title: `Delete phase ${ph.code}?`, message: `“${ph.name}” will be removed. Phases that still contain tasks can't be deleted.`, confirmLabel: 'Delete', danger: true }))) return;
      app.mutate('DELETE', `/phases/${ph.id}`, undefined, 'Phase deleted.');
    },
    'data-reset': async (app, el) => {
      const blank = el.dataset.mode === 'blank';
      const ok = await app.confirm({
        title: blank ? 'Start a blank project?' : 'Restore the sample project?',
        message: blank
          ? 'All tasks, inventory, vendors, purchase orders, work orders, drawings and activity will be permanently deleted. The team, roles, phases and project settings are kept.'
          : 'All current data — including anything you added and every uploaded drawing — will be permanently replaced with the sample building.',
        confirmLabel: blank ? 'Delete everything and start blank' : 'Replace with sample',
        danger: true,
      });
      if (!ok) return;
      app.ui.drawings.v = null;
      await app.mutate('POST', '/reset', { mode: el.dataset.mode }, blank ? 'Blank project ready. Start by adding phases and tasks.' : 'Sample project restored.');
    },
  },
};
