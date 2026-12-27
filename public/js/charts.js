// Tiny SVG chart helpers (no libraries). Every mark has a hover tooltip via data-tip.
import { esc } from './ui.js';

const W = 640;

/**
 * Line chart. series: [{ name, color, dash, points: [{ x, y }] }] (x = number, shared scale)
 * opts: { height, yMax, yFmt, xTicks: [{ x, label }], marker: { x, label }, tip(x) → string, hitStep,
 *         band: { from, to, label } — a shaded stretch of x (e.g. a report's period) }
 */
export function lineChart(series, { width: W = 640, height = 220, yMax, yFmt = (v) => v, xTicks = [], marker, tip, hitStep = 1, area = false, band } = {}) {
  const pad = { l: 40, r: 12, t: 12, b: 26 };
  const all = series.flatMap((s) => s.points);
  if (!all.length) return '';
  const xMin = Math.min(...all.map((p) => p.x));
  const xMax = Math.max(...all.map((p) => p.x));
  const top = yMax ?? Math.max(1, ...all.map((p) => p.y)) * 1.1;
  const X = (x) => pad.l + ((x - xMin) / Math.max(1, xMax - xMin)) * (W - pad.l - pad.r);
  const Y = (y) => height - pad.b - (y / top) * (height - pad.t - pad.b);
  const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const v = top * f;
    return `<line x1="${pad.l}" x2="${W - pad.r}" y1="${Y(v)}" y2="${Y(v)}" class="c-grid"/><text x="${pad.l - 6}" y="${Y(v) + 4}" class="c-axis" text-anchor="end">${esc(yFmt(v))}</text>`;
  });
  const ticks = xTicks.filter((t) => t.x >= xMin && t.x <= xMax).map((t) => `<text x="${X(t.x)}" y="${height - 8}" class="c-axis" text-anchor="middle">${esc(t.label)}</text>`);
  const lines = series.map((s) => {
    const d = s.points.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)} ${Y(p.y).toFixed(1)}`).join(' ');
    const fill = area && s.area ? `<path d="${d} L${X(s.points.at(-1).x)} ${Y(0)} L${X(s.points[0].x)} ${Y(0)} Z" fill="${s.color}" opacity=".10"/>` : '';
    return `${fill}<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"${s.dash ? ' stroke-dasharray="5 4"' : ''}/>`;
  });
  const mk = marker && marker.x >= xMin && marker.x <= xMax ? `<line x1="${X(marker.x)}" x2="${X(marker.x)}" y1="${pad.t}" y2="${height - pad.b}" class="c-marker"/><text x="${X(marker.x) + 4}" y="${pad.t + 10}" class="c-marker-label">${esc(marker.label)}</text>` : '';
  const bd = band && band.to >= xMin && band.from <= xMax
    ? (() => {
        const a = X(Math.max(xMin, band.from));
        const b = Math.max(a + 2, X(Math.min(xMax, band.to)));
        return `<rect x="${a}" y="${pad.t}" width="${b - a}" height="${height - pad.t - pad.b}" class="c-band"/>${band.label ? `<text x="${(a + b) / 2}" y="${height - pad.b - 6}" class="c-band-label" text-anchor="middle">${esc(band.label)}</text>` : ''}`;
      })()
    : '';
  const hits = [];
  if (tip) {
    const step = Math.max(1, hitStep);
    for (let x = xMin; x <= xMax; x += step) {
      const w = Math.max(2, X(Math.min(xMax, x + step)) - X(x));
      hits.push(`<rect x="${X(x) - w / 2}" y="${pad.t}" width="${w}" height="${height - pad.t - pad.b}" fill="transparent" data-tip="${esc(tip(x))}"/>`);
    }
  }
  // Screen-reader summary: each series' value at the marker (e.g. today), or its last point.
  const at = (s) => (marker ? s.points.reduce((a, p) => (Math.abs(p.x - marker.x) < Math.abs(a.x - marker.x) ? p : a)) : s.points.at(-1));
  const summary = series.filter((s) => s.points.length).map((s) => `${s.name || 'Series'} ${yFmt(at(s).y)}`).join(', ');
  const aria = `Line chart${marker ? `, at ${marker.label}` : ''}: ${summary}`;
  return `<svg class="chart" viewBox="0 0 ${W} ${height}" role="img" aria-label="${esc(aria)}">${grid.join('')}${bd}${ticks.join('')}${lines.join('')}${mk}${hits.join('')}</svg>`;
}

/** Bar chart. bars: [{ label, value, tip, color, segments }] — segments: [{ value, color }] stacks the bar
 *  bottom-up (value is then their sum). */
export function barChart(bars, { width: W = 640, height = 200, yFmt = (v) => v, labelEvery = 1, color = 'var(--series-1)' } = {}) {
  const pad = { l: 40, r: 8, t: 10, b: 24 };
  if (!bars.length) return '';
  const top = Math.max(1, ...bars.map((b) => b.value)) * 1.12;
  const bw = (W - pad.l - pad.r) / bars.length;
  const Y = (y) => height - pad.b - (y / top) * (height - pad.t - pad.b);
  const grid = [0, 0.5, 1].map((f) => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${Y(top * f)}" y2="${Y(top * f)}" class="c-grid"/><text x="${pad.l - 6}" y="${Y(top * f) + 4}" class="c-axis" text-anchor="end">${esc(yFmt(top * f))}</text>`);
  const marks = bars.map((b, i) => {
    const x = pad.l + i * bw + 1;
    const w = Math.max(1, bw - 2);
    const h = Math.max(0, Y(0) - Y(b.value));
    const r = Math.min(4, w / 2, h);
    const y = Y(b.value);
    const path = h > 0 ? `M${x} ${Y(0)} V${y + r} Q${x} ${y} ${x + r} ${y} H${x + w - r} Q${x + w} ${y} ${x + w} ${y + r} V${Y(0)} Z` : '';
    // Stacked: square-cornered pieces from the bottom up (the rounded outline above is drawn as a clip).
    if (b.segments?.length && h > 0) {
      let base = 0;
      const id = `bc${Math.random().toString(36).slice(2, 8)}`;
      const pieces = b.segments.filter((sg) => sg.value > 0).map((sg) => {
        const y0 = Y(base);
        base += sg.value;
        const y1 = Y(base);
        return `<rect x="${x}" y="${y1}" width="${w}" height="${Math.max(0, y0 - y1)}" fill="${sg.color}"/>`;
      });
      const label = i % labelEvery === 0 ? `<text x="${x + w / 2}" y="${height - 8}" class="c-axis" text-anchor="middle">${esc(b.label)}</text>` : '';
      return `<clipPath id="${id}"><path d="${path}"/></clipPath><g clip-path="url(#${id})">${pieces.join('')}</g><rect x="${x}" y="${pad.t}" width="${w}" height="${height - pad.t - pad.b}" fill="transparent" data-tip="${esc(b.tip || `${b.label}: ${yFmt(b.value)}`)}"/>${label}`;
    }
    const label = i % labelEvery === 0 ? `<text x="${x + w / 2}" y="${height - 8}" class="c-axis" text-anchor="middle">${esc(b.label)}</text>` : '';
    return `${path ? `<path d="${path}" fill="${b.color || color}"/>` : ''}<rect x="${x}" y="${pad.t}" width="${w}" height="${height - pad.t - pad.b}" fill="transparent" data-tip="${esc(b.tip || `${b.label}: ${yFmt(b.value)}`)}"/>${label}`;
  });
  const aria = `Bar chart: ${bars.map((b) => String(b.tip || `${b.label} ${yFmt(b.value)}`).replace(/\s*\n\s*/g, ' ')).join('; ')}`;
  return `<svg class="chart" viewBox="0 0 ${W} ${height}" role="img" aria-label="${esc(aria)}">${grid.join('')}<line x1="${pad.l}" x2="${W - pad.r}" y1="${Y(0)}" y2="${Y(0)}" class="c-base"/>${marks.join('')}</svg>`;
}

/** Progress ring (donut) for a single percentage. */
export function ring(pct, { size = 96, stroke = 10, color = 'var(--accent)' } = {}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, pct));
  return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${Math.round(v)} percent">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--ring-track)" stroke-width="${stroke}"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${(c * v) / 100} ${c}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
    <text x="50%" y="50%" text-anchor="middle" dominant-baseline="central" class="ring-label">${Math.round(v)}%</text></svg>`;
}

export function legend(items) {
  return `<div class="legend">${items.map((i) => `<span><i style="background:${i.color};${i.dash ? 'background:repeating-linear-gradient(90deg,' + i.color + ' 0 5px,transparent 5px 8px)' : ''}"></i>${esc(i.name)}</span>`).join('')}</div>`;
}

/**
 * Sparkline: a tiny trend line for a tile. values: numbers, oldest first. opts.compare: a second series
 * drawn dashed and faint (e.g. the plan); opts.max/min fix the scale; opts.label: text for screen readers.
 */
export function sparkline(values, { compare = null, width = 96, height = 30, max, min, label = '' } = {}) {
  const all = [...values, ...(compare || [])].filter((v) => Number.isFinite(v));
  if (values.length < 2 || !all.length) return '';
  const hi = max ?? Math.max(...all);
  const lo = min ?? Math.min(...all);
  const span = hi - lo || 1;
  const pad = 2;
  const X = (i, n) => pad + (i / Math.max(1, n - 1)) * (width - pad * 2);
  const Y = (v) => height - pad - ((v - lo) / span) * (height - pad * 2);
  const path = (vs) => vs.map((v, i) => `${i ? 'L' : 'M'}${X(i, vs.length).toFixed(1)} ${Y(v).toFixed(1)}`).join(' ');
  const last = values.at(-1);
  return `<svg class="spark" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(label || 'Trend')}">${compare ? `<path d="${path(compare)}" class="spark-cmp"/>` : ''}<path d="${path(values)}" class="spark-line"/><circle cx="${X(values.length - 1, values.length).toFixed(1)}" cy="${Y(last).toFixed(1)}" r="2.4" class="spark-dot"/></svg>`;
}
