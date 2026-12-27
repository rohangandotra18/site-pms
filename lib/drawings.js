// Generates the sample drawing set (SVG sheets) for the demo project.
// Building: 24 m x 15 m, ground + 3 floors, two apartments per floor around a central core.
// Structural grid: 1-6 at x = 0, 5, 10, 14, 19, 24 m; A-D at y = 0, 5, 10, 15 m.

const SHEET_W = 1400;
const SHEET_H = 990;
const FONT = 'Helvetica, Arial, sans-serif';
const INK = '#1d1d1b';
const GRID_X = [0, 5, 10, 14, 19, 24];
const GRID_Y = [0, 5, 10, 15];
const GRID_X_LABELS = ['1', '2', '3', '4', '5', '6'];
const GRID_Y_LABELS = ['A', 'B', 'C', 'D'];

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const f = (n) => Math.round(n * 10) / 10;

function text(x, y, str, { size = 10, weight = 400, anchor = 'start', fill = INK, rotate = 0, spacing = 0 } = {}) {
  const tr = rotate ? ` transform="rotate(${rotate} ${f(x)} ${f(y)})"` : '';
  const ls = spacing ? ` letter-spacing="${spacing}"` : '';
  return `<text x="${f(x)}" y="${f(y)}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="${fill}"${ls}${tr}>${esc(str)}</text>`;
}

function wrap(str, max) {
  const words = String(str).split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > max && line) {
      lines.push(line);
      line = w;
    } else {
      line = (line + ' ' + w).trim();
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Scalloped revision cloud around a rectangle. */
function cloud(x, y, w, h, r = 7) {
  let d = `M${f(x)} ${f(y)}`;
  const edge = (dx, dy, len) => {
    const n = Math.max(2, Math.round(len / (r * 2)));
    const sx = dx / n;
    const sy = dy / n;
    for (let i = 0; i < n; i++) d += ` a${r} ${r} 0 0 1 ${f(sx)} ${f(sy)}`;
  };
  edge(w, 0, w);
  edge(0, h, h);
  edge(-w, 0, w);
  edge(0, -h, h);
  return `<path d="${d}" fill="none" stroke="#c0392b" stroke-width="1.6"/>`;
}

function revTriangle(x, y, label) {
  return `<g><path d="M${x} ${y - 11} L${x + 11} ${y + 8} L${x - 11} ${y + 8} Z" fill="#fff" stroke="#c0392b" stroke-width="1.5"/>${text(x, y + 5, label, { size: 10, weight: 700, anchor: 'middle', fill: '#c0392b' })}</g>`;
}

function northArrow(cx, cy, r = 26) {
  return `<g>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${INK}" stroke-width="1.2"/>
    <path d="M${cx} ${cy - r + 4} L${cx + 9} ${cy + 10} L${cx} ${cy + 4} Z" fill="${INK}"/>
    <path d="M${cx} ${cy - r + 4} L${cx - 9} ${cy + 10} L${cx} ${cy + 4} Z" fill="#fff" stroke="${INK}" stroke-width="1"/>
    ${text(cx, cy - r - 6, 'N', { size: 13, weight: 700, anchor: 'middle' })}
  </g>`;
}

/** Full sheet: border, title block and drawing body. */
function sheet(o) {
  const x0 = 1130;
  const x1 = 1380;
  const cx = (x0 + x1) / 2;
  const parts = [];
  parts.push(`<rect x="10" y="10" width="${SHEET_W - 20}" height="${SHEET_H - 20}" fill="none" stroke="${INK}" stroke-width="2"/>`);
  parts.push(`<rect x="20" y="20" width="${SHEET_W - 40}" height="${SHEET_H - 40}" fill="none" stroke="${INK}" stroke-width="1"/>`);
  parts.push(`<line x1="${x0}" y1="20" x2="${x0}" y2="${SHEET_H - 20}" stroke="${INK}" stroke-width="1.5"/>`);
  const hr = (y) => parts.push(`<line x1="${x0}" y1="${y}" x2="${x1}" y2="${y}" stroke="${INK}" stroke-width="1"/>`);
  const label = (y, str) => parts.push(text(x0 + 10, y, str, { size: 8, weight: 700, fill: '#666', spacing: 1 }));

  // Firm
  parts.push(text(x0 + 10, 50, 'NORTHLINE', { size: 20, weight: 800, spacing: 2 }));
  parts.push(text(x0 + 10, 70, 'ARCHITECTURE STUDIO', { size: 10, weight: 700, spacing: 2.4 }));
  parts.push(text(x0 + 10, 92, 'Architects · Planners · Interiors', { size: 9, fill: '#555' }));
  hr(108);

  // Project
  label(124, 'PROJECT');
  wrap(o.project.name, 30).slice(0, 2).forEach((l, i) => parts.push(text(x0 + 10, 142 + i * 15, l, { size: 12, weight: 700 })));
  parts.push(text(x0 + 10, 182, `Client: ${o.project.client}`, { size: 9 }));
  parts.push(text(x0 + 10, 196, o.project.location, { size: 9 }));
  hr(208);

  // Notes
  label(224, 'NOTES');
  let ny = 242;
  (o.notes || []).forEach((n, i) => {
    wrap(n, 40).forEach((l, j) => {
      if (ny > 455) return;
      parts.push(text(x0 + 10, ny, `${j === 0 ? `${i + 1}.` : ''}`, { size: 8.5 }));
      parts.push(text(x0 + 24, ny, l, { size: 8.5 }));
      ny += 12;
    });
    ny += 3;
  });
  hr(468);

  // Revisions
  label(484, 'REVISIONS');
  parts.push(text(x0 + 10, 500, 'REV', { size: 8, weight: 700 }));
  parts.push(text(x0 + 40, 500, 'DATE', { size: 8, weight: 700 }));
  parts.push(text(x0 + 104, 500, 'DESCRIPTION', { size: 8, weight: 700 }));
  let ry = 516;
  for (const r of o.revisions || []) {
    parts.push(text(x0 + 10, ry, r[0], { size: 9, weight: 700 }));
    parts.push(text(x0 + 40, ry, r[1], { size: 8.5 }));
    wrap(r[2], 24).slice(0, 3).forEach((l, j) => parts.push(text(x0 + 104, ry + j * 11, l, { size: 8.5 })));
    ry += Math.min(3, wrap(r[2], 24).length) * 11 + 8;
  }
  hr(618);

  // North arrow / key
  if (o.north) parts.push(northArrow(cx, 672));
  else parts.push(text(cx, 676, o.keyNote || '', { size: 9, anchor: 'middle', fill: '#555' }));
  hr(722);

  // Status stamp
  const stampColor = o.status === 'FOR CONSTRUCTION' ? '#1b7f3b' : o.status === 'SUPERSEDED' ? '#777' : '#b35c00';
  parts.push(`<rect x="${x0 + 14}" y="734" width="${x1 - x0 - 28}" height="34" fill="none" stroke="${stampColor}" stroke-width="2"/>`);
  parts.push(text(cx, 757, o.status, { size: 13, weight: 800, anchor: 'middle', fill: stampColor, spacing: 1.5 }));
  hr(780);

  // Title
  label(796, 'DRAWING TITLE');
  wrap(o.title.toUpperCase(), 24).slice(0, 2).forEach((l, i) => parts.push(text(x0 + 10, 818 + i * 18, l, { size: 15, weight: 800 })));
  hr(856);

  // Scale / date / drawn / checked
  const cell = (x, lab, val) => {
    parts.push(text(x + 8, 871, lab, { size: 7.5, weight: 700, fill: '#666', spacing: 0.8 }));
    parts.push(text(x + 8, 888, val, { size: 9.5, weight: 600 }));
  };
  cell(x0, 'SCALE', o.scale);
  cell(x0 + 62, 'DATE', o.date);
  cell(x0 + 140, 'DRAWN', 'LF');
  cell(x0 + 195, 'CHECKED', 'SM');
  for (const x of [x0 + 62, x0 + 140, x0 + 195]) parts.push(`<line x1="${x}" y1="856" x2="${x}" y2="898" stroke="${INK}" stroke-width="0.8"/>`);
  hr(898);

  // Number + rev
  label(913, 'DRAWING NO.');
  parts.push(text(x0 + 10, 950, o.no, { size: 28, weight: 800 }));
  parts.push(`<line x1="${x1 - 70}" y1="898" x2="${x1 - 70}" y2="${SHEET_H - 20}" stroke="${INK}" stroke-width="1"/>`);
  parts.push(text(x1 - 60, 913, 'REV', { size: 8, weight: 700, fill: '#666', spacing: 1 }));
  parts.push(text(x1 - 35, 952, o.rev, { size: 30, weight: 800, anchor: 'middle' }));

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SHEET_W} ${SHEET_H}" width="${SHEET_W}" height="${SHEET_H}" font-family="${FONT}">
<rect width="${SHEET_W}" height="${SHEET_H}" fill="#ffffff"/>
${o.body}
${parts.join('\n')}
</svg>`;
}

// ---------------------------------------------------------------------------------------
// Plan helpers

function planKit(ox, oy, S) {
  const X = (m) => ox + m * S;
  const Y = (m) => oy + m * S;
  const out = [];
  const add = (s) => out.push(s);

  const rect = (r, { fill = 'none', stroke = INK, sw = 1, dash = '' } = {}) =>
    add(`<rect x="${f(X(r[0]))}" y="${f(Y(r[1]))}" width="${f(r[2] * S)}" height="${f(r[3] * S)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`);
  const line = (x1, y1, x2, y2, { stroke = INK, sw = 1, dash = '' } = {}) =>
    add(`<line x1="${f(X(x1))}" y1="${f(Y(y1))}" x2="${f(X(x2))}" y2="${f(Y(y2))}" stroke="${stroke}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`);
  const label = (x, y, str, opt) => add(text(X(x), Y(y), str, opt));

  function gridLines(xs, ys, xl, yl, ext = 2.6) {
    const w = xs[xs.length - 1];
    const h = ys[ys.length - 1];
    xs.forEach((x, i) => {
      line(x, -ext + 0.4, x, h + 1.4, { stroke: '#8a8a8a', sw: 0.8, dash: '14 4 3 4' });
      add(`<circle cx="${f(X(x))}" cy="${f(Y(-ext))}" r="13" fill="#fff" stroke="${INK}" stroke-width="1.1"/>`);
      add(text(X(x), Y(-ext) + 4.5, xl[i], { size: 12, weight: 700, anchor: 'middle' }));
    });
    ys.forEach((y, i) => {
      line(-ext + 0.4, y, w + 1.4, y, { stroke: '#8a8a8a', sw: 0.8, dash: '14 4 3 4' });
      add(`<circle cx="${f(X(-ext))}" cy="${f(Y(y))}" r="13" fill="#fff" stroke="${INK}" stroke-width="1.1"/>`);
      add(text(X(-ext), Y(y) + 4.5, yl[i], { size: 12, weight: 700, anchor: 'middle' }));
    });
  }

  function dimH(x1, x2, y, lab) {
    line(x1, y, x2, y, { sw: 0.7 });
    for (const x of [x1, x2]) {
      add(`<line x1="${f(X(x) - 4)}" y1="${f(Y(y) + 4)}" x2="${f(X(x) + 4)}" y2="${f(Y(y) - 4)}" stroke="${INK}" stroke-width="1.2"/>`);
      line(x, y - 0.25, x, y + 0.25, { sw: 0.6 });
    }
    add(text((X(x1) + X(x2)) / 2, Y(y) - 4, lab, { size: 9, anchor: 'middle' }));
  }

  function dimV(y1, y2, x, lab) {
    line(x, y1, x, y2, { sw: 0.7 });
    for (const y of [y1, y2]) {
      add(`<line x1="${f(X(x) - 4)}" y1="${f(Y(y) + 4)}" x2="${f(X(x) + 4)}" y2="${f(Y(y) - 4)}" stroke="${INK}" stroke-width="1.2"/>`);
      line(x - 0.25, y, x + 0.25, y, { sw: 0.6 });
    }
    add(text(X(x) - 4, (Y(y1) + Y(y2)) / 2, lab, { size: 9, anchor: 'middle', rotate: -90 }));
  }

  /** White-out a piece of wall. orient 'h' = wall runs along x at height y. */
  function cut(orient, x, y, len, thick) {
    if (orient === 'h') add(`<rect x="${f(X(x))}" y="${f(Y(y) - thick / 2 - 1)}" width="${f(len * S)}" height="${f(thick + 2)}" fill="#fff"/>`);
    else add(`<rect x="${f(X(x) - thick / 2 - 1)}" y="${f(Y(y))}" width="${f(thick + 2)}" height="${f(len * S)}" fill="#fff"/>`);
  }

  function door(orient, x, y, len, sign = 1, thick = 6) {
    cut(orient, x, y, len, thick);
    if (orient === 'h') {
      line(x, y, x, y + sign * len, { sw: 1.4 });
      add(`<path d="M${f(X(x + len))} ${f(Y(y))} A${f(len * S)} ${f(len * S)} 0 0 ${sign > 0 ? 1 : 0} ${f(X(x))} ${f(Y(y + sign * len))}" fill="none" stroke="${INK}" stroke-width="0.7" stroke-dasharray="3 2"/>`);
    } else {
      line(x, y, x + sign * len, y, { sw: 1.4 });
      add(`<path d="M${f(X(x))} ${f(Y(y + len))} A${f(len * S)} ${f(len * S)} 0 0 ${sign > 0 ? 0 : 1} ${f(X(x + sign * len))} ${f(Y(y))}" fill="none" stroke="${INK}" stroke-width="0.7" stroke-dasharray="3 2"/>`);
    }
  }

  function doubleDoor(x, y, len, sign = 1, thick = 10) {
    cut('h', x, y, len, thick);
    const h = len / 2;
    line(x, y, x, y + sign * h, { sw: 1.4 });
    line(x + len, y, x + len, y + sign * h, { sw: 1.4 });
    add(`<path d="M${f(X(x + h))} ${f(Y(y))} A${f(h * S)} ${f(h * S)} 0 0 ${sign > 0 ? 1 : 0} ${f(X(x))} ${f(Y(y + sign * h))}" fill="none" stroke="${INK}" stroke-width="0.7" stroke-dasharray="3 2"/>`);
    add(`<path d="M${f(X(x + h))} ${f(Y(y))} A${f(h * S)} ${f(h * S)} 0 0 ${sign > 0 ? 0 : 1} ${f(X(x + len))} ${f(Y(y + sign * h))}" fill="none" stroke="${INK}" stroke-width="0.7" stroke-dasharray="3 2"/>`);
  }

  function windowOpening(orient, x, y, len, thick = 10) {
    cut(orient, x, y, len, thick);
    const t = thick / 2 / S;
    if (orient === 'h') {
      line(x, y - t, x + len, y - t, { sw: 0.8 });
      line(x, y, x + len, y, { sw: 0.6 });
      line(x, y + t, x + len, y + t, { sw: 0.8 });
      line(x, y - t, x, y + t, { sw: 1 });
      line(x + len, y - t, x + len, y + t, { sw: 1 });
    } else {
      line(x - t, y, x - t, y + len, { sw: 0.8 });
      line(x, y, x, y + len, { sw: 0.6 });
      line(x + t, y, x + t, y + len, { sw: 0.8 });
      line(x - t, y, x + t, y, { sw: 1 });
      line(x - t, y + len, x + t, y + len, { sw: 1 });
    }
  }

  function slidingDoor(x, y, len, thick = 10) {
    cut('h', x, y, len, thick);
    const t = thick / 2 / S;
    line(x, y - t * 0.5, x + len * 0.55, y - t * 0.5, { sw: 1.6 });
    line(x + len * 0.45, y + t * 0.5, x + len, y + t * 0.5, { sw: 1.6 });
    line(x, y - t, x, y + t, { sw: 1 });
    line(x + len, y - t, x + len, y + t, { sw: 1 });
  }

  function roomLabel(r, name, { sub = true } = {}) {
    const cx = r[0] + r[2] / 2;
    const cy = r[1] + r[3] / 2;
    add(text(X(cx), Y(cy) - 1, name, { size: 10, weight: 700, anchor: 'middle', spacing: 0.6 }));
    if (sub) add(text(X(cx), Y(cy) + 12, `${(r[2] - 0.2).toFixed(1)} × ${(r[3] - 0.2).toFixed(1)} m`, { size: 8.5, anchor: 'middle', fill: '#555' }));
  }

  return { X, Y, S, add, out, rect, line, label, gridLines, dimH, dimV, cut, door, doubleDoor, windowOpening, slidingDoor, roomLabel };
}

const APARTMENT = [
  { name: 'BEDROOM 1', r: [0, 0, 5, 5] },
  { name: 'BEDROOM 2', r: [5, 0, 5, 5] },
  { name: 'BATH', r: [0, 5, 2.5, 3], wet: true },
  { name: 'PASSAGE', r: [2.5, 5, 5, 3] },
  { name: 'BATH', r: [7.5, 5, 2.5, 3], wet: true },
  { name: 'KITCHEN', r: [0, 8, 4, 7], wet: true },
  { name: 'LIVING / DINING', r: [4, 8, 6, 7] },
];
const mirror = ([x, y, w, h]) => [24 - x - w, y, w, h];
const mx = (x, len = 0) => 24 - x - len;

/** variant: 'ground-a' | 'ground-b' | 'typical' */
function floorPlanBody(variant) {
  const k = planKit(150, 200, 36);
  const { add, rect, line, X, Y } = k;
  const typical = variant === 'typical';
  const aptNames = typical ? ['APARTMENT 1A', 'APARTMENT 1B'] : ['APARTMENT G-A', 'APARTMENT G-B'];

  k.gridLines(GRID_X, GRID_Y, GRID_X_LABELS, GRID_Y_LABELS);

  // Balconies (typical floors) sit outside the south wall.
  if (typical) {
    for (const r of [[4.5, 15, 5, 1.5], mirror([4.5, 15, 5, 1.5])]) {
      rect(r, { fill: '#f6f6f3', sw: 1 });
      line(r[0] + 0.1, r[1] + r[3] - 0.12, r[0] + r[2] - 0.1, r[1] + r[3] - 0.12, { sw: 0.6, dash: '4 3' });
      k.label(r[0] + r[2] / 2, r[1] + 0.95, 'BALCONY', { size: 8.5, weight: 700, anchor: 'middle', spacing: 0.6 });
    }
  }

  // Wet-area tint, then room walls.
  for (const side of [0, 1]) {
    for (const room of APARTMENT) {
      const r = side ? mirror(room.r) : room.r;
      if (room.wet) rect(r, { fill: '#eef3f7', stroke: 'none' });
    }
  }
  const core = [
    { name: 'STAIR', r: [10, 0, 4, 6] },
    { name: 'LIFT', r: [10, 6, 1.8, 3] },
    { name: '', r: [11.8, 6, 2.2, 3] },
    { name: typical ? 'LIFT LOBBY' : 'ENTRANCE LOBBY', r: [10, 9, 4, 6] },
  ];
  for (const side of [0, 1]) for (const room of APARTMENT) rect(side ? mirror(room.r) : room.r, { sw: 5.4 });
  for (const room of core) rect(room.r, { sw: 5.4 });
  rect([0, 0, 24, 15], { sw: 9 });

  // Stair: two flights, landing at the north end.
  for (let y = 1.4; y <= 5.61; y += 0.3) {
    line(10.08, y, 11.95, y, { sw: 0.7 });
    line(12.05, y, 13.92, y, { sw: 0.7 });
  }
  line(12, 1.4, 12, 5.95, { sw: 2.4 });
  add(`<path d="M${f(X(11))} ${f(Y(5.5))} L${f(X(11))} ${f(Y(0.8))} L${f(X(13))} ${f(Y(0.8))} L${f(X(13))} ${f(Y(4.6))}" fill="none" stroke="${INK}" stroke-width="1"/>`);
  add(`<path d="M${f(X(13) - 5)} ${f(Y(4.6) - 8)} L${f(X(13))} ${f(Y(4.6))} L${f(X(13) + 5)} ${f(Y(4.6) - 8)}" fill="none" stroke="${INK}" stroke-width="1"/>`);
  k.label(11, 5.85, 'UP', { size: 8, weight: 700, anchor: 'middle' });
  line(10.1, 3.6, 13.9, 2.9, { sw: 0.8 });

  // Lift shaft cross.
  line(10, 6, 11.8, 9, { sw: 0.6 });
  line(11.8, 6, 10, 9, { sw: 0.6 });
  k.label(10.9, 7.6, 'LIFT', { size: 8.5, weight: 700, anchor: 'middle' });

  // Columns at every grid intersection.
  for (const x of GRID_X) for (const y of GRID_Y) add(`<rect x="${f(X(x) - 6.5)}" y="${f(Y(y) - 6.5)}" width="13" height="13" fill="${INK}"/>`);

  // Openings inside each apartment (A side, then mirrored).
  for (const side of [0, 1]) {
    const m = (x, len) => (side ? mx(x, len) : x);
    const s = side ? -1 : 1;
    // Bedroom doors into passage.
    k.door('h', m(3.5, 0.9), 5, 0.9, -1);
    k.door('h', m(5.6, 0.9), 5, 0.9, -1);
    // Bath doors.
    k.door('v', side ? 24 - 2.5 : 2.5, 6.0, 0.8, -s);
    k.door('v', side ? 24 - 7.5 : 7.5, 6.0, 0.8, s);
    // Passage -> living opening, kitchen <-> living opening.
    k.cut('h', m(5.2, 1.4), 8, 1.4, 6);
    k.cut('v', side ? 24 - 4 : 4, 9.2, 1.6, 6);
    // Apartment entrance from the lobby.
    k.door('v', side ? 14 : 10, 11, 1.0, side ? 1 : -1);
    // External windows.
    k.windowOpening('h', m(1.5, 2), 0, 2);
    k.windowOpening('h', m(6.5, 2), 0, 2);
    k.windowOpening('v', side ? 24 : 0, 1.5, 2);
    k.windowOpening('v', side ? 24 : 0, 6.1, 1);
    k.windowOpening('v', side ? 24 : 0, 10.5, 2.2);
    k.windowOpening('h', m(1, 2), 15, 2);
    if (typical) k.slidingDoor(m(5.8, 2.4), 15, 2.4);
    else k.windowOpening('h', m(5.5, 3), 15, 3);
  }

  // Core openings.
  k.cut('h', 12.05, 6, 1.9, 6); // stair -> corridor
  k.cut('h', 12.2, 9, 1.6, 6); // corridor -> lobby
  k.door('v', 11.8, 7, 0.9, 1); // lift door
  k.windowOpening('h', 10.8, 0, 2.4);

  if (variant === 'ground-a') {
    k.door('h', 11.5, 15, 1.0, -1, 10);
  } else if (variant === 'ground-b') {
    k.doubleDoor(11.2, 15, 1.6, -1, 10);
    // Access ramp.
    rect([10.4, 15.15, 3.2, 2.4], { fill: '#f6f6f3', sw: 1 });
    for (let y = 15.45; y < 17.5; y += 0.3) line(10.5, y, 13.5, y, { sw: 0.4, stroke: '#888' });
    add(`<path d="M${f(X(12))} ${f(Y(17.3))} L${f(X(12))} ${f(Y(15.5))} M${f(X(12) - 5)} ${f(Y(15.5) + 8)} L${f(X(12))} ${f(Y(15.5))} L${f(X(12) + 5)} ${f(Y(15.5) + 8)}" fill="none" stroke="${INK}" stroke-width="1"/>`);
    k.label(13.75, 16.6, 'RAMP 1:12', { size: 8.5, weight: 700 });
    add(cloud(X(10.1), Y(14.6), 3.9 * 36, 3.2 * 36));
    add(revTriangle(X(14.4), Y(14.4), 'B'));
  } else {
    k.windowOpening('h', 11.2, 15, 1.6);
  }

  // Room labels.
  for (const side of [0, 1]) {
    for (const room of APARTMENT) k.roomLabel(side ? mirror(room.r) : room.r, room.name, { sub: room.name !== 'PASSAGE' });
  }
  k.roomLabel([10, 9, 4, 6], typical ? 'LIFT LOBBY' : 'ENTRANCE', { sub: false });
  if (!typical) k.label(12, 12.6, 'LOBBY', { size: 10, weight: 700, anchor: 'middle', spacing: 0.6 });
  k.label(5, -0.6, aptNames[0], { size: 11, weight: 800, anchor: 'middle', spacing: 1, fill: '#2a5d9f' });
  k.label(19, -0.6, aptNames[1], { size: 11, weight: 800, anchor: 'middle', spacing: 1, fill: '#2a5d9f' });

  // Dimensions.
  for (let i = 0; i < GRID_X.length - 1; i++) k.dimH(GRID_X[i], GRID_X[i + 1], -1.2, String((GRID_X[i + 1] - GRID_X[i]) * 1000));
  k.dimH(0, 24, -1.9, '24000');
  for (let i = 0; i < GRID_Y.length - 1; i++) k.dimV(GRID_Y[i], GRID_Y[i + 1], -1.2, String((GRID_Y[i + 1] - GRID_Y[i]) * 1000));
  k.dimV(0, 15, -1.9, '15000');

  // Section marker A-A through x = 7.
  line(7, -2.2, 7, 17.6, { stroke: '#c0392b', sw: 1, dash: '16 4 3 4' });
  for (const y of [-2.2, 17.6]) {
    add(`<circle cx="${f(X(7))}" cy="${f(Y(y))}" r="11" fill="#fff" stroke="#c0392b" stroke-width="1.3"/>`);
    add(text(X(7), Y(y) + 4, 'A', { size: 11, weight: 700, anchor: 'middle', fill: '#c0392b' }));
    add(`<path d="M${f(X(7) - 13)} ${f(Y(y))} l-12 0 l5 -5 M${f(X(7) - 25)} ${f(Y(y))} l5 5" fill="none" stroke="#c0392b" stroke-width="1.3"/>`);
  }

  const title = variant === 'typical' ? 'TYPICAL FLOOR PLAN (LEVELS 1–3)' : 'GROUND FLOOR PLAN';
  add(text(X(0), 905, title, { size: 15, weight: 800, spacing: 1 }));
  add(`<line x1="${X(0)}" y1="912" x2="${X(0) + 330}" y2="912" stroke="${INK}" stroke-width="1.5"/>`);
  add(text(X(0), 930, 'SCALE 1:100 · ALL DIMENSIONS IN MILLIMETRES UNLESS NOTED', { size: 9, fill: '#555', spacing: 0.5 }));
  return k.out.join('\n');
}

function sitePlanBody(project) {
  const k = planKit(130, 120, 20);
  const { add, rect, line, X, Y } = k;
  // Road
  add(`<rect x="${X(-2)}" y="${Y(34.6)}" width="${46 * 20}" height="64" fill="#efefec"/>`);
  line(-2, 36.2, 44, 36.2, { stroke: '#999', sw: 1.2, dash: '18 10' });
  k.label(21, 37.6, project.location.split(',')[0].toUpperCase() || 'ACCESS ROAD', { size: 12, weight: 700, anchor: 'middle', spacing: 3, fill: '#555' });
  // Landscape zones
  for (const r of [[0.4, 23, 18, 11], [24, 23, 8.6, 11], [0.4, 0.4, 8.2, 22.2]]) rect(r, { fill: '#edf3e6', stroke: 'none' });
  // Plot boundary wall
  rect([0, 0, 42, 34], { sw: 4 });
  // Gates
  k.cut('h', 33.5, 34, 4.5, 4);
  k.cut('h', 19.4, 34, 2.2, 4);
  line(33.5, 34, 35.6, 33.2, { sw: 1.4 });
  line(38, 34, 35.9, 33.2, { sw: 1.4 });
  // Driveway and parking
  rect([33.5, 6, 4.5, 28], { fill: '#f1f1ee', stroke: '#999', sw: 0.8 });
  for (let i = 0; i < 7; i++) {
    const y = 6 + i * 2.5;
    rect([38, y, 4, 2.5], { fill: '#fff', stroke: '#777', sw: 0.8 });
    k.label(40, y + 1.6, `P${i + 1}`, { size: 8, anchor: 'middle', fill: '#555' });
  }
  k.label(35.75, 30, 'DRIVEWAY', { size: 8.5, weight: 700, anchor: 'middle', rotate: -90, fill: '#555' });
  // Footpath to entrance
  rect([20.2, 22, 1.6, 12], { fill: '#f1f1ee', stroke: '#999', sw: 0.8 });
  // Building footprint with hatch
  add(`<defs><pattern id="hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke="#9aa5b1" stroke-width="1.2"/></pattern></defs>`);
  rect([9, 7, 24, 15], { fill: 'url(#hatch)', sw: 3 });
  add(`<rect x="${X(13.5)}" y="${Y(12.2)}" width="${15 * 20}" height="${4.6 * 20}" fill="#fff" stroke="${INK}" stroke-width="1"/>`);
  k.label(21, 13.6, 'PROPOSED G+3 RESIDENTIAL BLOCK', { size: 11, weight: 800, anchor: 'middle' });
  k.label(21, 14.6, 'FOOTPRINT 24.0 × 15.0 m = 360 m²', { size: 9, anchor: 'middle' });
  k.label(21, 15.6, 'FFL +0.45 ABOVE FINISHED GROUND', { size: 9, anchor: 'middle' });
  // Trees
  const trees = [[3, 26], [7, 30], [12, 27], [16, 31], [27, 27], [30, 31], [3, 5], [5, 12], [3, 18], [24, 3], [29, 3], [15, 3]];
  for (const [x, y] of trees) {
    add(`<circle cx="${X(x)}" cy="${Y(y)}" r="22" fill="#dfe9d3" stroke="#6d8b4f" stroke-width="1"/>`);
    add(`<circle cx="${X(x)}" cy="${Y(y)}" r="2" fill="#6d8b4f"/>`);
  }
  // Utilities
  line(25, 34.6, 25, 22, { stroke: '#2a78d6', sw: 1.4, dash: '8 4' });
  k.label(25.4, 28, 'W', { size: 10, weight: 700, fill: '#2a78d6' });
  line(17, 22, 17, 34.6, { stroke: '#8a5a2b', sw: 1.4, dash: '8 4' });
  add(`<circle cx="${X(17)}" cy="${Y(27)}" r="7" fill="#fff" stroke="#8a5a2b" stroke-width="1.3"/>`);
  k.label(17.6, 26.4, 'MH', { size: 8.5, weight: 700, fill: '#8a5a2b' });
  k.label(16.2, 30.5, 'S', { size: 10, weight: 700, fill: '#8a5a2b' });
  rect([39, 30.5, 2.6, 3], { fill: '#fff', sw: 1.2 });
  k.label(40.3, 32.4, 'TX', { size: 8.5, weight: 700, anchor: 'middle' });
  // Setback dimensions
  k.dimH(0, 9, 4.2, '9000');
  k.dimH(33, 42, 4.2, '9000');
  k.dimV(0, 7, 6.4, '7000');
  k.dimV(22, 34, 6.4, '12000');
  k.dimH(0, 42, -1.4, 'PLOT 42000');
  k.dimV(0, 34, -1.4, '34000');
  add(northArrow(X(44.5) + 10, Y(2.5), 22));
  add(text(X(0), 905, 'SITE PLAN', { size: 15, weight: 800, spacing: 1 }));
  add(`<line x1="${X(0)}" y1="912" x2="${X(0) + 330}" y2="912" stroke="${INK}" stroke-width="1.5"/>`);
  add(text(X(0), 930, 'SCALE 1:200 · PLOT AREA 1,428 m² · GROUND COVERAGE 25.2%', { size: 9, fill: '#555', spacing: 0.5 }));
  return k.out.join('\n');
}

function elevationBody() {
  const S = 32;
  const ox = 150;
  const gy = 820;
  const X = (m) => ox + m * S;
  const L = (lvl) => gy - (0.45 + lvl) * S; // lvl relative to FFL
  const out = [];
  const add = (s) => out.push(s);
  const r = (x, y, w, h, fill = 'none', sw = 1, stroke = INK) =>
    add(`<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`);

  // Ground
  add(`<line x1="${X(-2)}" y1="${gy}" x2="${X(26)}" y2="${gy}" stroke="${INK}" stroke-width="2.4"/>`);
  for (let x = X(-2); x < X(26); x += 14) add(`<line x1="${x}" y1="${gy + 2}" x2="${x - 10}" y2="${gy + 12}" stroke="#888" stroke-width="0.8"/>`);
  // Body
  r(X(0), L(13.8), 24 * S, gy - L(13.8), '#fbfaf6', 2);
  r(X(10), L(16.0), 4 * S, L(13.8) - L(16.0), '#f3f2ec', 1.6);
  add(text(X(12), L(14.9) + 4, 'LIFT MACHINE ROOM', { size: 8, anchor: 'middle', weight: 700 }));
  // Plinth band
  r(X(0), L(0), 24 * S, 0.45 * S, '#e7e5dd', 1);
  // Slab bands + parapet coping
  for (const lvl of [3.2, 6.4, 9.6, 12.8]) r(X(0), L(lvl) - 3, 24 * S, 0.22 * S, '#e7e5dd', 0.8);
  r(X(-0.1), L(13.8) - 4, 24.2 * S, 5, '#cfcac0', 0.8);

  const win = (x, lvl, w, sill, h, mull = 2) => {
    r(X(x), L(lvl + sill + h), w * S, h * S, '#dfe8f0', 1.2);
    for (let i = 1; i < mull; i++) add(`<line x1="${f(X(x + (w * i) / mull))}" y1="${f(L(lvl + sill + h))}" x2="${f(X(x + (w * i) / mull))}" y2="${f(L(lvl + sill))}" stroke="${INK}" stroke-width="0.8"/>`);
    add(`<line x1="${f(X(x) - 3)}" y1="${f(L(lvl + sill))}" x2="${f(X(x + w) + 3)}" y2="${f(L(lvl + sill))}" stroke="${INK}" stroke-width="2"/>`);
  };

  for (const [i, lvl] of [0, 3.2, 6.4, 9.6].entries()) {
    for (const side of [0, 1]) {
      const m = (x, w) => (side ? 24 - x - w : x);
      win(m(1, 2), lvl, 2, 0.9, 1.2, 2);
      if (i === 0) {
        win(m(5.5, 3), lvl, 3, 0.9, 1.5, 3);
      } else {
        win(m(5.8, 2.4), lvl, 2.4, 0, 2.1, 2);
        // Balcony slab + railing
        const bx = m(4.5, 5);
        r(X(bx), L(lvl) - 2, 5 * S, 0.18 * S, '#d9d6cc', 1);
        add(`<line x1="${X(bx)}" y1="${f(L(lvl + 1.1))}" x2="${X(bx + 5)}" y2="${f(L(lvl + 1.1))}" stroke="${INK}" stroke-width="1.6"/>`);
        for (let x = bx; x <= bx + 5.001; x += 0.25) add(`<line x1="${f(X(x))}" y1="${f(L(lvl + 1.1))}" x2="${f(X(x))}" y2="${f(L(lvl))}" stroke="${INK}" stroke-width="0.6"/>`);
      }
    }
    if (i === 0) {
      r(X(11.2), L(2.4), 1.6 * S, 2.4 * S, '#cfdbe6', 1.4);
      add(`<line x1="${X(12)}" y1="${f(L(2.4))}" x2="${X(12)}" y2="${f(L(0))}" stroke="${INK}" stroke-width="1"/>`);
      r(X(10.4), L(2.75), 3.2 * S, 0.18 * S, '#cfcac0', 1);
    } else {
      win(11.2, lvl, 1.6, 1.0, 1.4, 2);
    }
  }

  // Level markers
  const levels = [[0, 'GF  FFL +0.00'], [3.2, 'L1  +3.20'], [6.4, 'L2  +6.40'], [9.6, 'L3  +9.60'], [12.8, 'ROOF  +12.80'], [13.8, 'PARAPET  +13.80']];
  for (const [lvl, lab] of levels) {
    const y = L(lvl);
    add(`<line x1="${X(24) + 8}" y1="${f(y)}" x2="${X(24) + 60}" y2="${f(y)}" stroke="${INK}" stroke-width="0.6" stroke-dasharray="4 3"/>`);
    add(`<path d="M${X(24) + 68} ${f(y)} l7 -8 l-14 0 Z" fill="${INK}"/>`);
    add(text(X(24) + 82, y + 4, lab, { size: 9.5, weight: 600 }));
  }
  // Height dimension
  add(`<line x1="${X(-1.3)}" y1="${gy}" x2="${X(-1.3)}" y2="${f(L(13.8))}" stroke="${INK}" stroke-width="0.7"/>`);
  for (const y of [gy, L(13.8)]) add(`<line x1="${X(-1.3) - 4}" y1="${f(y + 4)}" x2="${X(-1.3) + 4}" y2="${f(y - 4)}" stroke="${INK}" stroke-width="1.2"/>`);
  add(text(X(-1.3) - 5, (gy + L(13.8)) / 2, '14250 OVERALL', { size: 9, anchor: 'middle', rotate: -90 }));

  // Material callouts
  const callout = (x1, y1, x2, y2, lab) => {
    add(`<path d="M${f(x1)} ${f(y1)} L${f(x2)} ${f(y2)} L${f(x2 + 12)} ${f(y2)}" fill="none" stroke="${INK}" stroke-width="0.7"/>`);
    add(`<circle cx="${f(x1)}" cy="${f(y1)}" r="2.2" fill="${INK}"/>`);
    add(text(x2 + 16, y2 + 3.5, lab, { size: 9 }));
  };
  callout(X(3.6), L(11.5), X(3.6), 170, 'Textured render, off-white (RAL 9001)');
  callout(X(7), L(10.4), X(7) + 40, 150, 'Powder-coated aluminium, grey frames');
  callout(X(18.5), L(7.4), X(19.5), 130, 'MS balcony railing, 1100 high');
  callout(X(12), L(14.9), X(15), 110, 'Lift machine room, rendered');
  callout(X(22.5), L(13.85), X(23), 90, 'Precast parapet coping');

  add(text(X(0), 905, 'SOUTH (FRONT) ELEVATION', { size: 15, weight: 800, spacing: 1 }));
  add(`<line x1="${X(0)}" y1="912" x2="${X(0) + 330}" y2="912" stroke="${INK}" stroke-width="1.5"/>`);
  add(text(X(0), 930, 'SCALE 1:100', { size: 9, fill: '#555', spacing: 0.5 }));
  return out.join('\n');
}

function sectionBody() {
  const S = 32;
  const ox = 370;
  const gy = 690;
  const X = (m) => ox + m * S; // m = distance from north face (grid A)
  const L = (lvl) => gy - (0.45 + lvl) * S;
  const D = (depth) => gy + depth * S; // below finished ground
  const out = [];
  const add = (s) => out.push(s);
  const r = (x, y, w, h, fill = 'none', sw = 1, stroke = INK) =>
    add(`<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`);
  const CUT = '#5b5b58';

  add(`<defs><pattern id="soil" width="12" height="12" patternUnits="userSpaceOnUse"><path d="M0 12 L12 0" stroke="#b9a98a" stroke-width="0.8"/><circle cx="3" cy="3" r="0.8" fill="#b9a98a"/></pattern></defs>`);
  // Soil
  add(`<rect x="${X(-3)}" y="${gy}" width="${21 * S}" height="${2.9 * S}" fill="url(#soil)"/>`);
  add(`<line x1="${X(-3)}" y1="${gy}" x2="${X(18)}" y2="${gy}" stroke="${INK}" stroke-width="2"/>`);

  // Foundations at grid A-D (0, 5, 10, 15)
  for (const y of GRID_Y) {
    const w = y === 0 || y === 15 ? 2.2 : 2.6;
    r(X(y) - (w / 2) * S, D(2.2) - 0.6 * S, w * S, 0.6 * S, CUT, 1);
    r(X(y) - (w / 2 + 0.1) * S, D(2.2), (w + 0.2) * S, 0.08 * S, '#bbb', 0.6);
    r(X(y) - 0.2 * S, L(0) + 0.15 * S, 0.4 * S, D(1.6) - L(0) - 0.15 * S, CUT, 1);
  }
  // Plinth beam + ground slab
  r(X(0), L(0) + 0.15 * S, 15 * S, 0.45 * S, 'none', 0.8);
  r(X(0), L(0), 15 * S, 0.15 * S, CUT, 1);

  // Floors
  for (const lvl of [3.2, 6.4, 9.6, 12.8]) {
    const balcony = lvl < 12.8 ? 1.5 : 0;
    r(X(0), L(lvl), (15 + balcony) * S, 0.15 * S, CUT, 1);
    for (const y of GRID_Y) r(X(y) - 0.15 * S, L(lvl) + 0.15 * S, 0.3 * S, 0.45 * S, CUT, 1);
    if (balcony) {
      add(`<line x1="${X(16.5)}" y1="${f(L(lvl))}" x2="${X(16.5)}" y2="${f(L(lvl + 1.1))}" stroke="${INK}" stroke-width="1.6"/>`);
      add(`<line x1="${X(15)}" y1="${f(L(lvl + 1.1))}" x2="${X(16.5)}" y2="${f(L(lvl + 1.1))}" stroke="${INK}" stroke-width="1.6"/>`);
    }
  }
  // Parapets
  for (const y of [0, 14.8]) r(X(y), L(13.8), 0.2 * S, (13.8 - 12.95) * S, CUT, 1);
  add(`<line x1="${X(0.2)}" y1="${f(L(12.95) - 2)}" x2="${X(14.8)}" y2="${f(L(12.95) - 2)}" stroke="#2a78d6" stroke-width="2"/>`);
  add(text(X(7.5), L(12.95) - 8, 'WATERPROOFING MEMBRANE + SCREED TO FALL 1:100', { size: 8.5, anchor: 'middle', fill: '#2a5d9f', weight: 700 }));

  // Walls cut at A (north) and D (south) with openings, internal walls at 5 and 8.
  for (const lvl of [0, 3.2, 6.4, 9.6]) {
    const top = lvl + 3.2 - 0.6;
    // North wall: window sill 0.9, head 2.1
    r(X(0), L(lvl + 0.9), 0.25 * S, 0.9 * S - 0.15 * S, '#d8d6cf', 0.8);
    r(X(0), L(top), 0.25 * S, (top - (lvl + 2.1)) * S, '#d8d6cf', 0.8);
    r(X(0) + 2, L(lvl + 2.1), 0.25 * S - 4, 1.2 * S, '#dfe8f0', 0.6);
    // South wall
    const southOpen = lvl === 0 ? [0.9, 2.4] : [0, 2.1];
    if (southOpen[0] > 0) r(X(14.75), L(lvl + southOpen[0]), 0.25 * S, southOpen[0] * S - 0.15 * S, '#d8d6cf', 0.8);
    r(X(14.75), L(top), 0.25 * S, (top - (lvl + southOpen[1])) * S, '#d8d6cf', 0.8);
    r(X(14.75) + 2, L(lvl + southOpen[1]), 0.25 * S - 4, (southOpen[1] - southOpen[0]) * S - (southOpen[0] ? 0 : 0.15 * S), '#dfe8f0', 0.6);
    for (const y of [5, 8]) r(X(y) - 0.075 * S, L(lvl + 2.6), 0.15 * S, 2.45 * S, '#d8d6cf', 0.8);
    // Room names
    const lab = lvl === 0 ? 'GROUND' : `LEVEL ${Math.round(lvl / 3.2)}`;
    add(text(X(2.5), L(lvl + 1.4), 'BEDROOM 1', { size: 8.5, anchor: 'middle', weight: 700 }));
    add(text(X(6.5), L(lvl + 1.4), 'PASSAGE', { size: 8.5, anchor: 'middle', weight: 700 }));
    add(text(X(11.5), L(lvl + 1.4), 'LIVING / DINING', { size: 8.5, anchor: 'middle', weight: 700 }));
    add(text(X(11.5), L(lvl + 1.4) + 12, lab, { size: 8, anchor: 'middle', fill: '#666' }));
  }

  // Grid bubbles along the bottom
  GRID_Y.forEach((y, i) => {
    add(`<line x1="${X(y)}" y1="${f(L(13.8) - 20)}" x2="${X(y)}" y2="${f(D(2.2) + 26)}" stroke="#8a8a8a" stroke-width="0.7" stroke-dasharray="14 4 3 4"/>`);
    add(`<circle cx="${X(y)}" cy="${f(D(2.2) + 42)}" r="13" fill="#fff" stroke="${INK}" stroke-width="1.1"/>`);
    add(text(X(y), D(2.2) + 46.5, GRID_Y_LABELS[i], { size: 12, weight: 700, anchor: 'middle' }));
  });

  // Levels
  const levels = [[-2.65, 'FOUNDING LEVEL −2.20 FGL'], [0, 'GF  FFL +0.00'], [3.2, 'L1  +3.20'], [6.4, 'L2  +6.40'], [9.6, 'L3  +9.60'], [12.8, 'ROOF  +12.80'], [13.8, 'PARAPET  +13.80']];
  for (const [lvl, lab] of levels) {
    const y = L(lvl);
    add(`<line x1="${X(-0.3)}" y1="${f(y)}" x2="${X(-4.2)}" y2="${f(y)}" stroke="${INK}" stroke-width="0.6" stroke-dasharray="4 3"/>`);
    add(`<path d="M${X(-4.4)} ${f(y)} l7 -8 l-14 0 Z" fill="${INK}"/>`);
    add(text(X(-4.4) - 12, y + 4, lab, { size: 9.5, weight: 600, anchor: 'end' }));
  }
  // Floor-to-floor dims on the right
  for (const lvl of [0, 3.2, 6.4, 9.6]) {
    const x = X(18);
    add(`<line x1="${x}" y1="${f(L(lvl))}" x2="${x}" y2="${f(L(lvl + 3.2))}" stroke="${INK}" stroke-width="0.7"/>`);
    for (const y of [L(lvl), L(lvl + 3.2)]) add(`<line x1="${x - 4}" y1="${f(y + 4)}" x2="${x + 4}" y2="${f(y - 4)}" stroke="${INK}" stroke-width="1.2"/>`);
    add(text(x + 14, (L(lvl) + L(lvl + 3.2)) / 2, '3200', { size: 9, anchor: 'middle', rotate: -90 }));
  }
  add(text(X(0) - 4, L(13.8) - 30, 'NORTH', { size: 9, weight: 700, fill: '#666' }));
  add(text(X(15), L(13.8) - 30, 'SOUTH', { size: 9, weight: 700, fill: '#666', anchor: 'end' }));

  add(text(X(-6), 905, 'SECTION A–A', { size: 15, weight: 800, spacing: 1 }));
  add(`<line x1="${X(-6)}" y1="912" x2="${X(-6) + 330}" y2="912" stroke="${INK}" stroke-width="1.5"/>`);
  add(text(X(-6), 930, 'SCALE 1:100 · SECTION LINE SHOWN ON A-101 / A-102', { size: 9, fill: '#555', spacing: 0.5 }));
  return out.join('\n');
}

function foundationBody() {
  const k = planKit(190, 170, 30);
  const { add, rect, X, Y } = k;
  k.gridLines(GRID_X, GRID_Y, GRID_X_LABELS, GRID_Y_LABELS, 2.4);
  add(`<defs><pattern id="pit" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke="#777" stroke-width="1"/></pattern></defs>`);
  // Plinth beams along grid lines
  for (const y of GRID_Y) rect([0, y - 0.15, 24, 0.3], { fill: '#f1f0eb', sw: 0.8 });
  for (const x of GRID_X) rect([x - 0.15, 0, 0.3, 15], { fill: '#f1f0eb', sw: 0.8 });
  // Footings
  const type = (x, y) => {
    const edgeX = x === 0 || x === 24;
    const edgeY = y === 0 || y === 15;
    if (edgeX && edgeY) return ['F1', 1.8];
    if (edgeX || edgeY) return ['F2', 2.2];
    return ['F3', 2.6];
  };
  for (const x of GRID_X) {
    for (const y of GRID_Y) {
      const [mark, s] = type(x, y);
      rect([x - s / 2, y - s / 2, s, s], { fill: 'none', sw: 1.4, dash: '6 3' });
      add(`<rect x="${f(X(x) - 6)}" y="${f(Y(y) - 6)}" width="12" height="12" fill="${INK}"/>`);
      k.label(x + s / 2 - 0.1, y - s / 2 + 0.55, mark, { size: 9, weight: 700, anchor: 'end', fill: '#2a5d9f' });
    }
  }
  // Lift pit
  rect([10.1, 6.1, 1.6, 2.8], { fill: 'url(#pit)', sw: 1.6 });
  k.label(10.9, 9.7, 'LIFT PIT −1.50', { size: 8.5, weight: 700, anchor: 'middle' });
  for (let i = 0; i < GRID_X.length - 1; i++) k.dimH(GRID_X[i], GRID_X[i + 1], -1.1, String((GRID_X[i + 1] - GRID_X[i]) * 1000));
  for (let i = 0; i < GRID_Y.length - 1; i++) k.dimV(GRID_Y[i], GRID_Y[i + 1], -1.1, String((GRID_Y[i + 1] - GRID_Y[i]) * 1000));

  // Footing schedule table
  const tx = 60;
  const ty = 700;
  const cols = [0, 90, 230, 330, 560, 1040];
  const rows = [
    ['MARK', 'SIZE (L × B × D)', 'FOUNDING', 'BOTTOM MESH', 'LOCATION'],
    ['F1', '1800 × 1800 × 600', '−2.20 FGL', 'T16 @ 150 c/c both ways', 'Corner columns A1, A6, D1, D6'],
    ['F2', '2200 × 2200 × 600', '−2.20 FGL', 'T16 @ 125 c/c both ways', 'Perimeter columns'],
    ['F3', '2600 × 2600 × 600', '−2.20 FGL', 'T16 @ 100 c/c both ways', 'Interior columns'],
    ['PB1', '300 × 450 plinth beam', 'Top FGL', '4-T16 top & bottom, T10 links @ 150', 'All grid lines'],
  ];
  add(text(tx, ty - 12, 'FOOTING SCHEDULE', { size: 11, weight: 800, spacing: 1 }));
  rows.forEach((row, i) => {
    const y = ty + i * 26;
    add(`<rect x="${tx}" y="${y}" width="${cols[5]}" height="26" fill="${i === 0 ? '#f1f0eb' : '#fff'}" stroke="${INK}" stroke-width="0.8"/>`);
    row.forEach((cell, j) => add(text(tx + cols[j] + 8, y + 17, cell, { size: 9.5, weight: i === 0 || j === 0 ? 700 : 400 })));
    cols.slice(1, 5).forEach((c) => add(`<line x1="${tx + c}" y1="${y}" x2="${tx + c}" y2="${y + 26}" stroke="${INK}" stroke-width="0.8"/>`));
  });
  add(text(tx, 905, 'FOUNDATION LAYOUT', { size: 15, weight: 800, spacing: 1 }));
  add(`<line x1="${tx}" y1="912" x2="${tx + 330}" y2="912" stroke="${INK}" stroke-width="1.5"/>`);
  add(text(tx, 930, 'SCALE 1:100 · READ WITH A-101 AND GEOTECHNICAL REPORT', { size: 9, fill: '#555', spacing: 0.5 }));
  return k.out.join('\n');
}

const fmtDate = (iso) => {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y.slice(2)}`;
};

/**
 * Returns the sample drawing register plus the SVG files for each revision.
 * `dates` supplies ISO dates for the issue events (relative to the project timeline).
 */
export function buildSampleDrawings(project, dates) {
  const common = [
    'Do not scale from this drawing; use written dimensions only.',
    'All levels are in metres relative to ground floor FFL +0.00 (= +0.45 above finished ground).',
  ];
  const archNotes = [
    ...common,
    'Wall thicknesses: external 250 mm, internal 150 mm block.',
    'Read with structural drawings S-series for column and beam sizes.',
    'Report any discrepancy to the architect before work proceeds.',
  ];
  const sheets = [
    {
      key: 'A-001',
      title: 'Site plan',
      discipline: 'Architectural',
      level: 'Site',
      revs: [{ rev: 'A', date: dates.early, status: 'approved', note: 'Issued for construction', stamp: 'FOR CONSTRUCTION' }],
      body: () => sitePlanBody(project),
      notes: [...common, 'Setbacks per local planning approval.', 'Driveway finish: interlocking pavers on 150 mm sub-base.', 'Utility routes indicative; confirm with service authorities.'],
      north: true,
      scale: '1:200',
    },
    {
      key: 'A-101',
      title: 'Ground floor plan',
      discipline: 'Architectural',
      level: 'Ground floor',
      revs: [
        { rev: 'A', date: dates.early, status: 'superseded', note: 'Issued for construction', stamp: 'SUPERSEDED', variant: 'ground-a' },
        { rev: 'B', date: dates.recent, status: 'approved', note: 'Entrance widened to 1.6 m double door; access ramp 1:12 added', stamp: 'FOR CONSTRUCTION', variant: 'ground-b' },
      ],
      body: (r) => floorPlanBody(r.variant),
      notes: archNotes,
      north: true,
      scale: '1:100',
    },
    {
      key: 'A-102',
      title: 'Typical floor plan (L1–L3)',
      discipline: 'Architectural',
      level: 'Levels 1–3',
      revs: [{ rev: 'A', date: dates.early, status: 'approved', note: 'Issued for construction', stamp: 'FOR CONSTRUCTION' }],
      body: () => floorPlanBody('typical'),
      notes: [...archNotes, 'Balcony slabs cantilever 1500 mm; see S-201.'],
      north: true,
      scale: '1:100',
    },
    {
      key: 'A-201',
      title: 'South elevation',
      discipline: 'Architectural',
      level: 'Elevations',
      revs: [{ rev: 'A', date: dates.latest, status: 'for_review', note: 'Issued for coordination review', stamp: 'FOR REVIEW' }],
      body: () => elevationBody(),
      notes: [...common, 'External colours subject to client sample approval.', 'Window sizes to be verified on site before fabrication.'],
      keyNote: 'Looking north',
      scale: '1:100',
    },
    {
      key: 'A-301',
      title: 'Section A–A',
      discipline: 'Architectural',
      level: 'Sections',
      revs: [{ rev: 'A', date: dates.latest, status: 'for_review', note: 'Issued for coordination review', stamp: 'FOR REVIEW' }],
      body: () => sectionBody(),
      notes: [...common, 'Floor-to-floor height 3200 mm typical.', 'Roof: membrane waterproofing with 50 mm insulation board and screed to falls.'],
      keyNote: 'Section cut at x = 7.0 m',
      scale: '1:100',
    },
    {
      key: 'S-101',
      title: 'Foundation layout',
      discipline: 'Structural',
      level: 'Foundations',
      revs: [{ rev: 'A', date: dates.early, status: 'approved', note: 'Issued for construction', stamp: 'FOR CONSTRUCTION' }],
      body: () => foundationBody(),
      notes: [
        'Concrete grade C30 for footings and plinth beams.',
        'Clear cover: 50 mm footings, 40 mm plinth beams.',
        'Safe bearing capacity 200 kN/m² per geotechnical report.',
        'PCC 1:4:8, 75 mm thick under all footings.',
        'Anti-termite treatment before PCC.',
      ],
      north: true,
      scale: '1:100',
    },
  ];

  const files = [];
  const drawings = sheets.map((sh) => {
    const revisions = sh.revs.map((r, i) => {
      const fileId = `${sh.key.toLowerCase()}-rev-${r.rev.toLowerCase()}`;
      const revisionsTable = sh.revs.slice(0, i + 1).map((x) => [x.rev, fmtDate(x.date), x.note]);
      const svg = sheet({
        project,
        title: sh.title,
        no: sh.key,
        rev: r.rev,
        scale: sh.scale,
        date: fmtDate(r.date),
        status: r.stamp,
        notes: sh.notes,
        north: sh.north,
        keyNote: sh.keyNote,
        revisions: revisionsTable,
        body: sh.body(r),
      });
      files.push({ name: `${fileId}.svg`, content: svg });
      return {
        rev: r.rev,
        fileId: `${fileId}.svg`,
        fileName: `${sh.key}_${sh.title.replace(/[^A-Za-z0-9]+/g, '-')}_Rev${r.rev}.svg`,
        mime: 'image/svg+xml',
        size: Buffer.byteLength(svg),
        uploadedAt: `${r.date}T09:30:00.000Z`,
        note: r.note,
        status: r.status,
      };
    });
    return { key: sh.key, title: sh.title, discipline: sh.discipline, level: sh.level, revisions };
  });
  return { drawings, files };
}
