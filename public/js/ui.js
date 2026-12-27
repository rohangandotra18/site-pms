// Small UI toolkit: escaping, icons, formatting, pills and form fragments.
import { toDays, todayISO } from './schedule.js';

export const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Tagged template that escapes interpolations unless they are wrapped with raw(). */
class Raw {
  constructor(s) {
    this.s = s;
  }
  toString() {
    return this.s;
  }
}
export const raw = (s) => new Raw(String(s ?? ''));
export function html(strings, ...vals) {
  let out = strings[0];
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (v instanceof Raw) out += v.s;
    else if (Array.isArray(v)) out += v.map((x) => (x instanceof Raw ? x.s : esc(x))).join('');
    else if (v === false || v == null) out += '';
    else out += esc(v);
    out += strings[i + 1];
  }
  return raw(out);
}

// ---------------------------------------------------------------------------------------
// Icons (24x24 stroke)
const P = {
  overview: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  schedule: '<path d="M3 5h8M7 10h10M5 15h8M11 20h10"/><path d="M3 3v18" opacity=".5"/>',
  workorders: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h3"/>',
  workforce: '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 20c.6-3.3 2.8-5 5.5-5s4.9 1.7 5.5 5"/><circle cx="17" cy="9" r="2.4"/><path d="M16 14.6c2.3.1 3.9 1.6 4.5 4.4"/>',
  inventory: '<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z"/><path d="M3 7.5 12 12l9-4.5M12 12v9"/>',
  purchasing: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4M9 12h7M9 16h7"/>',
  vendors: '<path d="M2 16V7h11v9M13 10h4l3 3v3h-7"/><circle cx="6.5" cy="17.5" r="2"/><circle cx="16.5" cy="17.5" r="2"/>',
  drawings: '<path d="M3 4h18v16H3z"/><path d="M3 9h7v11M10 13h11M15 4v5"/>',
  admin: '<path d="M12 3 4.5 6v5.5c0 4.6 3.1 8.2 7.5 9.5 4.4-1.3 7.5-4.9 7.5-9.5V6z"/><path d="m9 12 2 2 4-4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  camera: '<path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.8 2.8L16.5 9.5"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17.5v.01"/>',
  alertCircle: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5v.01"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  circle: '<circle cx="12" cy="12" r="8"/>',
  halfCircle: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>',
  diamond: '<path d="M12 3 21 12 12 21 3 12z"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>',
  zoomIn: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5M11 8v6M8 11h6"/>',
  zoomOut: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5M8 11h6"/>',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  pin: '<path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  message: '<path d="M4 5h16v11H9l-5 4z"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  arrowLeft: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronUp: '<path d="m6 15 6-6 6 6"/>',
  printer: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  report: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 17v-3M12 17v-6M15 17v-4"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  building: '<path d="M4 21V5l8-2v18M12 7l8 2v12M3 21h18M7 8h2M7 12h2M7 16h2M15 12h2M15 16h2"/>',
  file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
  truck: '<path d="M2 16V7h11v9M13 10h4l3 3v3h-7"/><circle cx="6.5" cy="17.5" r="2"/><circle cx="16.5" cy="17.5" r="2"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 20c.6-3.3 2.8-5 5.5-5s4.9 1.7 5.5 5"/><circle cx="17" cy="9" r="2.4"/><path d="M16 14.6c2.3.1 3.9 1.6 4.5 4.4"/>',
  box: '<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z"/><path d="M3 7.5 12 12l9-4.5M12 12v9"/>',
  minus: '<path d="M5 12h14"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  coins: '<ellipse cx="9" cy="7" rx="5.5" ry="2.5"/><path d="M3.5 7v5c0 1.4 2.5 2.5 5.5 2.5s5.5-1.1 5.5-2.5V7"/><path d="M9.5 17c.6 1.2 2.9 2 5.5 2 3 0 5.5-1.1 5.5-2.5v-5c0-1.2-1.8-2.2-4.3-2.4"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  diary: '<path d="M5 4h11a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2z"/><path d="M5 18a2 2 0 0 1 2-2h11M9 8h6M9 11h4"/>',
  weather: '<path d="M7 18h10a4 4 0 0 0 .4-8A6 6 0 0 0 6 11a3.5 3.5 0 0 0 1 7z"/>',
  cloud: '<path d="M7 18h10a4 4 0 0 0 .4-8A6 6 0 0 0 6 11a3.5 3.5 0 0 0 1 7z"/>',
  cloudSun: '<path d="M8 4v1.5M3.5 9H5M4.8 5.8l1 1M12.2 5.8l-1 1"/><path d="M5.8 11.5a3.2 3.2 0 1 1 5.6-2.9"/><path d="M9 20h8a3.5 3.5 0 0 0 .3-7 5 5 0 0 0-9.6 1.4A2.8 2.8 0 0 0 9 20z"/>',
  rain: '<path d="M7 15h10a4 4 0 0 0 .4-8A6 6 0 0 0 6 8a3.5 3.5 0 0 0 1 7z"/><path d="M8 18l-1 3M12 18l-1 3M16 18l-1 3"/>',
  storm: '<path d="M7 14h10a4 4 0 0 0 .4-8A6 6 0 0 0 6 7a3.5 3.5 0 0 0 1 7z"/><path d="m12 14-2 4h4l-2 4"/>',
  snow: '<path d="M7 14h10a4 4 0 0 0 .4-8A6 6 0 0 0 6 7a3.5 3.5 0 0 0 1 7z"/><path d="M8 18v.01M12 18v.01M16 18v.01M10 21v.01M14 21v.01"/>',
  fog: '<path d="M7 12h10a4 4 0 0 0 .4-8A6 6 0 0 0 6 5a3.5 3.5 0 0 0 1 7zM4 16h16M6 20h12"/>',
  wind: '<path d="M3 8h11a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h8"/>',
  droplet: '<path d="M12 3s6 6.4 6 11a6 6 0 0 1-12 0c0-4.6 6-11 6-11z"/>',
  thermo: '<path d="M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0z"/>',
  hardhat: '<path d="M3 17h18M5 17v-3a7 7 0 0 1 14 0v3M10 7V5h4v2"/>',
  chart: '<path d="M4 20V4M4 20h16M8 16v-5M12 16V8M16 16v-3"/>',
  mapPin: '<path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  inbox: '<path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5 5h14l2 8v6H3v-6z"/>',
  user: '<circle cx="12" cy="8" r="3.6"/><path d="M5 20.5c.8-3.8 3.6-5.8 7-5.8s6.2 2 7 5.8"/>',
  send: '<path d="M21 3 10 14M21 3l-7 18-4-7-7-4z"/>',
  task: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
  shield: '<path d="M12 3 4.5 6v5.5c0 4.6 3.1 8.2 7.5 9.5 4.4-1.3 7.5-4.9 7.5-9.5V6z"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  logout: '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M10 16l-4-4 4-4M6 12h10"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  corner: '<path d="M9 10 4 15l5 5"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/>',
};
export const icon = (name, cls = '') => raw(`<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[name] || P.circle}</svg>`);

// ---------------------------------------------------------------------------------------
// Formatting
let currency = 'INR';
let locale; // undefined = the browser's own number and date style

// Number & date styles a project can pick (Admin → Project settings). Blank = automatic.
export const LOCALES = [
  { value: '', label: 'Automatic — Indian style for INR, otherwise this browser’s' },
  { value: 'en-IN', label: 'Indian — 12,34,567 · ₹12.35L · 17 Nov 2026' },
  { value: 'en-GB', label: 'International — 1,234,567 · 17 Nov 2026' },
  { value: 'en-US', label: 'US — 1,234,567 · Nov 17, 2026' },
];
export const resolveLocale = (project) => project?.locale || (project?.currency === 'INR' ? 'en-IN' : undefined);

/** Set the currency and number/date style from the project settings. */
export function setFormat(project) {
  currency = project?.currency || 'INR';
  locale = resolveLocale(project);
}
// Formatters are expensive to create (~0.1 ms each) and a big page formats thousands of dates and amounts,
// so each one is made once per locale and set of options and then reused.
const fmtCache = new Map();
function formatter(kind, opts) {
  const key = `${kind}|${locale || ''}|${currency}|${JSON.stringify(opts)}`;
  let f = fmtCache.get(key);
  if (!f) {
    f = kind === 'date' ? new Intl.DateTimeFormat(locale, opts) : new Intl.NumberFormat(locale, opts);
    fmtCache.set(key, f);
  }
  return f;
}
/** toLocaleDateString in the project's style (for weekday / month labels). */
export const dateLabel = (d, opts) => formatter('date', opts || {}).format(d);

// Common units, including the ones Indian sites buy and measure in.
export const UNITS = ['nos', 'bag', 'kg', 'MT', 'cum', 'sqm', 'sqft', 'cft', 'brass', 'rmt', 'L', 'box', 'sheet', 'roll', 'coil', 'length', 'set', 'pail', 'trip'];
/** "₹6,000/brass" for a vendor price-list line sold in its own unit, else ''. */
export const packNote = (c) => (c?.packUnit ? `${money(c.packPrice, { cents: true })}/${c.packUnit}` : '');
/** "15 brass" — a stock quantity expressed in the vendor's unit, else ''. */
export const packQty = (c, q) => (c?.packUnit && c.packSize > 0 ? `${qty(q / c.packSize)} ${c.packUnit}` : '');
export const unitDatalist = () => html`<datalist id="unit-list">${UNITS.map((u) => html`<option value="${u}"></option>`)}</datalist>`;

export function money(n, { compact = false, cents = false } = {}) {
  const v = Number(n) || 0;
  try {
    return formatter('number', {
      style: 'currency',
      currency,
      notation: compact && Math.abs(v) >= 10000 ? 'compact' : 'standard',
      maximumFractionDigits: compact ? (Math.abs(v) >= 10000 ? 2 : 0) : cents ? 2 : 0,
      minimumFractionDigits: cents && !compact ? 2 : 0,
    }).format(v);
  } catch {
    return `${currency} ${v.toLocaleString(locale)}`;
  }
}
export function qty(n, digits = 2) {
  const v = Number(n) || 0;
  return formatter('number', { maximumFractionDigits: digits }).format(v);
}
const thisYear = new Date().getFullYear();
export function fmtDate(iso, { year } = {}) {
  if (!iso) return '—';
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '—';
  const showYear = year ?? d.getFullYear() !== thisYear;
  return formatter('date', showYear ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' }).format(d);
}
export function fmtDateTime(isoTs) {
  if (!isoTs) return '—';
  const d = new Date(isoTs);
  return `${fmtDate(isoTs.slice(0, 10))}, ${formatter('date', { hour: 'numeric', minute: '2-digit' }).format(d)}`;
}
// Today's day number, worked out at most once a minute (relDay runs for every row of a big list).
let todayCache = { at: 0, n: 0 };
export function daysFromToday(iso) {
  if (Date.now() - todayCache.at > 60000) todayCache = { at: Date.now(), n: toDays(todayISO()) };
  return toDays(String(iso).slice(0, 10)) - todayCache.n;
}
export function relDay(iso) {
  if (!iso) return '';
  const n = daysFromToday(iso);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  return n > 0 ? `in ${n} days` : `${-n} days ago`;
}
export function timeAgo(isoTs) {
  const diff = (Date.now() - new Date(isoTs).getTime()) / 1000;
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} d ago`;
  return fmtDate(isoTs.slice(0, 10));
}
export const pct = (n) => `${Math.round(Number(n) || 0)}%`;
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const initials = (name) =>
  String(name || '?')
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

// ---------------------------------------------------------------------------------------
// Pills — status colour always travels with an icon and a text label.
export function pill(kind, label, iconName) {
  const ic = iconName ? icon(iconName) : raw('<span class="dot"></span>');
  // Short labels never wrap, even in tight table cells (long ones still may).
  const short = String(label ?? '').replace(/<[^>]*>/g, '').trim().length <= 16;
  return html`<span class="pill ${kind}${short ? ' short' : ''}">${ic}${label}</span>`;
}

export const TASK_STATE = {
  done: ['good', 'Done', 'checkCircle'],
  in_progress: ['info', 'In progress', 'halfCircle'],
  ready: ['info', 'Ready to start', 'play'],
  blocked: ['neutral', 'Waiting', 'lock'],
  on_hold: ['warning', 'On hold', 'pause'],
};
export const taskPill = (state) => pill(...(TASK_STATE[state] || ['neutral', state, 'circle']));

export const WO_STATE = {
  open: ['neutral', 'Open', 'circle'],
  in_progress: ['info', 'In progress', 'halfCircle'],
  completed: ['good', 'Completed', 'checkCircle'],
  cancelled: ['neutral', 'Cancelled', 'x'],
};
export const woPill = (s) => pill(...(WO_STATE[s] || ['neutral', s, 'circle']));

export const PO_STATE = {
  draft: ['neutral', 'Draft', 'edit'],
  pending_approval: ['warning', 'Awaiting approval', 'clock'],
  approved: ['info', 'Approved — to place', 'checkCircle'],
  ordered: ['info', 'Ordered', 'truck'],
  partially_received: ['warning', 'Part received', 'halfCircle'],
  received: ['good', 'Received', 'checkCircle'],
  cancelled: ['neutral', 'Cancelled', 'x'],
};
export const poPill = (s) => pill(...(PO_STATE[s] || ['neutral', s, 'circle']));

export const REV_STATE = {
  for_review: ['warning', 'Awaiting review', 'clock'],
  approved: ['good', 'Approved for construction', 'checkCircle'],
  changes_requested: ['critical', 'Changes requested', 'alertCircle'],
  superseded: ['neutral', 'Superseded', 'layers'],
  none: ['neutral', 'No file yet', 'file'],
};
export const revPill = (s, short = false) => {
  const [k, l, i] = REV_STATE[s] || REV_STATE.none;
  return pill(k, short && s === 'approved' ? 'Approved' : l, i);
};

export const STOCK_STATE = {
  short: ['critical', 'Shortfall', 'alert'],
  low: ['warning', 'Low stock', 'alertCircle'],
  ok: ['good', 'OK', 'check'],
  idle: ['neutral', 'Not needed', 'minus'],
};
export const stockPill = (s) => pill(...(STOCK_STATE[s] || STOCK_STATE.ok));

export const PRIORITY = {
  low: ['neutral', 'Low', 'minus'],
  normal: ['neutral', 'Normal', 'circle'],
  high: ['serious', 'High', 'flag'],
  urgent: ['critical', 'Urgent', 'alert'],
};
export const priorityPill = (p) => pill(...(PRIORITY[p] || PRIORITY.normal));

export const ACTION_STATE = {
  open: ['info', 'Open', 'circle'],
  overdue: ['serious', 'Overdue', 'clock'],
  done: ['good', 'Done', 'checkCircle'],
  cancelled: ['neutral', 'Cancelled', 'x'],
};
/** Status pill for an action item; an open one past its due date shows as overdue. */
export const actionPill = (a, today = todayISO()) => pill(...ACTION_STATE[a.status === 'open' && (a.dueDate < today || (a.dueDate === today && a.dueTime && a.dueTime < new Date().toTimeString().slice(0, 5))) ? 'overdue' : a.status] || ACTION_STATE.open);
/** "9:30 am" from "09:30" in the project's style. */
export function fmtTime(hm) {
  if (!hm) return '';
  const [h, m] = hm.split(':').map(Number);
  return formatter('date', { hour: 'numeric', minute: '2-digit' }).format(new Date(2000, 0, 1, h, m));
}
/** When an action item is scheduled: "20 Nov, 9:00 am → 21 Nov, 5:00 pm" or "due 21 Nov, 5:00 pm". */
export function actionWhen(a) {
  const due = `${fmtDate(a.dueDate)}${a.dueTime ? `, ${fmtTime(a.dueTime)}` : ''}`;
  if (!a.startDate) return `due ${due}`;
  const start = `${fmtDate(a.startDate)}${a.startTime ? `, ${fmtTime(a.startTime)}` : ''}`;
  return a.startDate === a.dueDate && a.startTime && a.dueTime ? `${fmtDate(a.dueDate)}, ${fmtTime(a.startTime)} – ${fmtTime(a.dueTime)}` : `${start} → ${due}`;
}

/** The fields of a record a form is about to send, as they were when the form opened (server refuses stale overwrites). */
export function withOrig(rec, payload) {
  if (!rec) return payload;
  const orig = {};
  for (const k of Object.keys(payload)) orig[k] = rec[k] ?? null;
  return { ...payload, _orig: orig };
}

export function meter(value, { cls = '' } = {}) {
  const v = Math.max(0, Math.min(100, Number(value) || 0));
  return html`<div class="meter ${cls}" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(v)}"><span style="width:${v}%"></span></div>`;
}
export function progressCell(value) {
  return html`<div class="progress-cell">${meter(value, { cls: value >= 100 ? 'good thin' : 'thin' })}<span class="pct">${pct(value)}</span></div>`;
}
/** A steady colour for a person (same name → same hue everywhere). */
export function avatarHue(name) {
  let h = 0;
  for (const ch of String(name || '?')) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}
export const avatar = (name) => html`<span class="avatar" title="${name}" style="--av-h:${avatarHue(name)}">${initials(name)}</span>`;

export function emptyState(title, text = '', iconName = 'inbox') {
  return html`<div class="empty"><span class="empty-ico">${icon(iconName)}</span><b>${title}</b>${text ? html`<span>${text}</span>` : ''}</div>`;
}

// ---------------------------------------------------------------------------------------
// Form fragments
export function field(label, control, { full = false, hint = '' } = {}) {
  return html`<div class="field ${full ? 'full' : ''}"><label>${label}</label>${control}${hint ? html`<span class="hint">${hint}</span>` : ''}</div>`;
}
export function input(name, value = '', { type = 'text', required = false, placeholder = '', min, max, step, list, attrs = '' } = {}) {
  return html`<input type="${type}" name="${name}" value="${value ?? ''}" ${raw(required ? 'required' : '')} placeholder="${placeholder}" ${raw(min != null ? `min="${esc(min)}"` : '')} ${raw(max != null ? `max="${esc(max)}"` : '')} ${raw(step != null ? `step="${esc(step)}"` : '')} ${raw(list ? `list="${esc(list)}"` : '')} ${raw(attrs)}>`;
}
export function select(name, options, value, { required = false, placeholder = '', attrs = '' } = {}) {
  const opts = options.map((o) => {
    if (o.group) return html`<optgroup label="${o.group}">${o.options.map((x) => html`<option value="${x.value}" ${raw(String(x.value) === String(value) ? 'selected' : '')}>${x.label}</option>`)}</optgroup>`;
    return html`<option value="${o.value}" ${raw(String(o.value) === String(value) ? 'selected' : '')}>${o.label}</option>`;
  });
  return html`<select name="${name}" ${raw(required ? 'required' : '')} ${raw(attrs)}>${placeholder ? html`<option value="">${placeholder}</option>` : ''}${opts}</select>`;
}
export function textarea(name, value = '', { placeholder = '', rows = 3 } = {}) {
  return html`<textarea name="${name}" rows="${rows}" placeholder="${placeholder}">${value ?? ''}</textarea>`;
}
/** Filterable checkbox list. groups: [{ label, items: [{ value, label, meta, checked, disabled }] }] */
export function checklist(name, groups, { placeholder = 'Filter…' } = {}) {
  return html`<div class="checklist">
    <input type="search" placeholder="${placeholder}" data-input="checklist-filter" aria-label="Filter list">
    <div class="checklist-items">
      ${groups.map(
        (g) => html`${g.label ? html`<div class="grp">${g.label}</div>` : ''}${g.items.map(
          (it) => html`<label data-text="${`${it.label} ${it.meta || ''}`.toLowerCase()}"><input type="checkbox" name="${name}" value="${it.value}" ${raw(it.checked ? 'checked' : '')} ${raw(it.disabled ? 'disabled' : '')}> <span>${it.label}</span>${it.meta ? html`<span class="muted">${it.meta}</span>` : ''}</label>`,
        )}`,
      )}
    </div>
  </div>`;
}

/** Collect repeated line rows: every [data-line] row inside [data-lines=name], fields by data-field. */
export function collectLines(form, name) {
  const wrap = form.querySelector(`[data-lines="${name}"]`);
  if (!wrap) return [];
  return [...wrap.querySelectorAll('[data-line]')].map((row) => {
    const o = {};
    row.querySelectorAll('[data-field]').forEach((el) => {
      o[el.dataset.field] = el.value;
    });
    return o;
  });
}

export function formData(form) {
  const fd = new FormData(form);
  const o = {};
  for (const [k, v] of fd.entries()) {
    if (k in o) o[k] = [].concat(o[k], v);
    else o[k] = v;
  }
  return o;
}
export const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

/** Print a document from a hidden frame (works where pop-ups are blocked, e.g. phones). body is trusted HTML. */
export function printDoc(title, body) {
  document.querySelector('iframe[data-print]')?.remove();
  const frame = document.createElement('iframe');
  frame.dataset.print = title;
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  document.body.appendChild(frame);
  const w = frame.contentWindow;
  w.document.write(`<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><style>body{font:12.5px system-ui,sans-serif;margin:28px;color:#111}h1{font-size:19px;margin:0 0 2px}table{width:100%;border-collapse:collapse;margin-top:12px}td,th{border:1px solid #999;padding:5px 7px;text-align:left;vertical-align:top}.n{text-align:right;white-space:nowrap}.kv td{border:none;padding:2px 12px 2px 0}.tot td{font-weight:700}.sig{display:flex;justify-content:space-between;margin-top:56px}.sig div{border-top:1px solid #555;width:28%;padding-top:4px}</style>${body}`);
  w.document.close();
  // Wait for pictures (report photos) to load, up to 8 seconds, so they make it onto the page.
  const imgs = [...w.document.images].filter((img) => !img.complete);
  const loaded = Promise.all(
    imgs.map(
      (img) =>
        new Promise((r) => {
          img.addEventListener('load', r, { once: true });
          img.addEventListener('error', r, { once: true });
        }),
    ),
  );
  Promise.race([loaded, new Promise((r) => setTimeout(r, 8000))]).then(() => setTimeout(() => w.print(), 100));
  return frame;
}
