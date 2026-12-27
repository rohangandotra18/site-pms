// Upload standards: how drawings and site photos must be filed. Shared by the server (which enforces
// them) and the browser (forms, hints). Every value is a project setting (Admin → Project → Upload
// standards); these are only the starting point.

export const DRAWING_TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml' };

export const UPLOAD_DEFAULTS = {
  drawings: {
    // Drawing numbers: {DISC} discipline code, {N} digits, {A} letters, {X} letters or digits; anything else literal.
    // Empty = any number. Example: {DISC}-{N} accepts A-101, S-204.
    numberPattern: '',
    disciplines: [
      { code: 'A', name: 'Architectural' },
      { code: 'S', name: 'Structural' },
      { code: 'M', name: 'MEP' },
      { code: 'E', name: 'Electrical' },
      { code: 'P', name: 'Plumbing' },
      { code: 'F', name: 'Fire fighting' },
      { code: 'C', name: 'Civil' },
      { code: 'L', name: 'Landscape' },
      { code: 'X', name: 'Other' },
    ],
    sheetSizes: ['A0', 'A1', 'A2', 'A3', 'A4'],
    scales: ['1:20', '1:50', '1:100', '1:200', '1:500', 'NTS'],
    requireLocation: false, // at least one floor / block it applies to
    requireTask: false, // linked to at least one task
    requireSheet: false, // sheet size and scale filled in
    requireRevNote: true, // every revision after the first says what changed
    types: ['pdf', 'png', 'jpg', 'webp', 'svg'],
    maxMb: 50,
  },
  photos: {
    categories: ['Progress', 'Defect', 'Delivery', 'Safety', 'Measurement', 'Other'],
    requireCaption: false,
    requireLocation: false, // diary photos must name the floor (task photos take the task's floor)
    maxMb: 15,
  },
};

const clamp = (v, lo, hi, d) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Math.min(hi, Math.max(lo, Number(v))) : d);
const list = (v, d, max = 40, len = 40) => {
  const arr = (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\n,]+/) : d).map((x) => String(x ?? '').trim().slice(0, len)).filter(Boolean);
  return [...new Set(arr)].slice(0, max);
};
const yes = (v, d) => (v == null || v === '' ? d : v === true || v === 'true' || v === 'on');

/** The project's upload rules, complete and cleaned (also used to validate what the admin saves). */
export function uploadRules(project = {}) {
  const r = project.uploadRules || {};
  const dw = r.drawings || {};
  const ph = r.photos || {};
  const D = UPLOAD_DEFAULTS.drawings;
  const P = UPLOAD_DEFAULTS.photos;
  let disciplines = Array.isArray(dw.disciplines) ? dw.disciplines : D.disciplines;
  disciplines = disciplines
    .map((x) => (typeof x === 'string' ? { code: x.split(/[=:]/)[0], name: x.split(/[=:]/)[1] || x } : x))
    .map((x) => ({ code: String(x.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4), name: String(x.name || '').trim().slice(0, 40) }))
    .filter((x) => x.code && x.name)
    .filter((x, i, a) => a.findIndex((y) => y.code === x.code || y.name.toLowerCase() === x.name.toLowerCase()) === i)
    .slice(0, 30);
  if (!disciplines.length) disciplines = D.disciplines;
  const types = list(dw.types, D.types).filter((t) => DRAWING_TYPES[t]);
  return {
    drawings: {
      numberPattern: String(dw.numberPattern ?? D.numberPattern).trim().toUpperCase().slice(0, 60),
      disciplines,
      sheetSizes: list(dw.sheetSizes, D.sheetSizes, 20, 12),
      scales: list(dw.scales, D.scales, 30, 12),
      requireLocation: yes(dw.requireLocation, D.requireLocation),
      requireTask: yes(dw.requireTask, D.requireTask),
      requireSheet: yes(dw.requireSheet, D.requireSheet),
      requireRevNote: yes(dw.requireRevNote, D.requireRevNote),
      types: types.length ? types : D.types,
      maxMb: clamp(dw.maxMb, 1, 50, D.maxMb),
    },
    photos: {
      categories: list(ph.categories, P.categories, 20, 30).length ? list(ph.categories, P.categories, 20, 30) : P.categories,
      requireCaption: yes(ph.requireCaption, P.requireCaption),
      requireLocation: yes(ph.requireLocation, P.requireLocation),
      maxMb: clamp(ph.maxMb, 1, 15, P.maxMb),
    },
  };
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A regular expression for the drawing-number pattern, or null when any number is allowed. */
export function numberRegex(rules) {
  const p = rules.drawings.numberPattern;
  if (!p) return null;
  const codes = rules.drawings.disciplines.map((d) => esc(d.code)).join('|');
  const src = p
    .split(/(\{DISC\}|\{N\}|\{A\}|\{X\})/)
    .map((part) => ({ '{DISC}': `(${codes})`, '{N}': '\\d+', '{A}': '[A-Z]+', '{X}': '[A-Z0-9]+' })[part] ?? esc(part))
    .join('');
  return new RegExp(`^${src}$`);
}

/** An example drawing number for the pattern (for hints). */
export function numberExample(rules) {
  const p = rules.drawings.numberPattern;
  if (!p) return 'A-101';
  return p.replace(/\{DISC\}/g, rules.drawings.disciplines[0]?.code || 'A').replace(/\{N\}/g, '101').replace(/\{A\}/g, 'GF').replace(/\{X\}/g, 'B2');
}

/**
 * Problems with a drawing's details against the rules (empty when it's fine).
 * `d`: { no, discipline, locationIds, taskIds, sheetSize, scale }.
 */
export function drawingProblems(d, rules) {
  const r = rules.drawings;
  const out = [];
  const re = numberRegex(rules);
  const disc = r.disciplines.find((x) => x.name === d.discipline);
  if (re) {
    const m = String(d.no || '').match(re);
    if (!m) out.push(`Drawing number ${d.no} doesn't follow the project's format ${r.numberPattern} (e.g. ${numberExample(rules)}).`);
    else if (r.numberPattern.includes('{DISC}') && disc && m[1] !== disc.code) out.push(`Drawing number ${d.no} should start with ${disc.code} for ${disc.name} drawings.`);
  }
  if (r.requireLocation && !(d.locationIds || []).length) out.push('Choose the floor(s) or block this drawing applies to.');
  if (r.requireTask && !(d.taskIds || []).length) out.push('Link the drawing to at least one task.');
  if (r.requireSheet && (!d.sheetSize || !d.scale)) out.push('Fill in the sheet size and scale.');
  return out;
}
