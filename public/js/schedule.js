// Scheduling engine shared by the browser and the server (pure functions, no DOM).
//
// Durations are working days, counted on the project calendar (weekly day off + holidays).
// A project with no calendar set counts every day, as before. Internally every date is an
// integer calendar-day offset from the project start; "end" values are exclusive (a 5-day
// task starting on a Monday with Sunday off ends after Friday, so its end is Saturday's offset).

export const DAY_MS = 86400000;

const pad = (n) => String(n).padStart(2, '0');

/** ISO date (YYYY-MM-DD) -> absolute day number. */
export function toDays(iso) {
  return Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
}

/** Absolute day number -> ISO date. */
export function fromDays(n) {
  return new Date(n * DAY_MS).toISOString().slice(0, 10);
}

/** Today's date in the local timezone, as ISO. */
export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(iso, n) {
  return fromDays(toDays(iso) + n);
}

export function diffDays(aIso, bIso) {
  return toDays(aIso) - toDays(bIso);
}

/**
 * Working-day calendar for a project. project.weeklyOff: weekday numbers (0 = Sunday);
 * project.holidays: [{ date, name }]; project.slowPeriods: [{ name, from, to, output (10–100 %),
 * scope: 'all' | 'outdoor' }] — e.g. monsoon (outdoor work at 70 %) or Diwali–Chhath, when
 * migrant labour goes home (all work at 60 %). A working day in a slow period only delivers
 * `output` % of a day's work, so tasks running through it take longer. Offsets are calendar
 * days from `start` (absolute day number).
 */
export function makeCalendar(project, start) {
  let off = Array.isArray(project?.weeklyOff) ? project.weeklyOff.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : [];
  if (off.length >= 7) off = []; // a calendar with no working days would never finish anything
  const offSet = new Set(off);
  const hol = new Set((project?.holidays || []).map((h) => toDays(h.date) - start));
  const slow = (project?.slowPeriods || [])
    .filter((p) => p && p.from && p.to && p.to >= p.from && Number(p.output) > 0 && Number(p.output) < 100)
    .map((p) => ({ name: p.name || 'Slow period', a: toDays(p.from) - start, b: toDays(p.to) - start, f: Math.max(0.1, Number(p.output) / 100), outdoor: p.scope === 'outdoor' }));
  /** Share of a normal day's work done on offset `o` (1 = full). Overlapping periods take the lowest. */
  const output = (o, outdoor = false) => {
    let f = 1;
    for (const p of slow) if (o >= p.a && o <= p.b && (!p.outdoor || outdoor) && p.f < f) f = p.f;
    return f;
  };
  /** Slow periods touching [a, b) for this kind of work. */
  const slowIn = (a, b, outdoor = false) => slow.filter((p) => p.a < b && p.b >= a && (!p.outdoor || outdoor));
  const plain = !offSet.size && !hol.size && !slow.length;
  // Absolute day 0 (1970-01-01) was a Thursday (4).
  const isWorking = (o) => plain || (!offSet.has((((start + o + 4) % 7) + 7) % 7) && !hol.has(o));
  const nextWorking = (o) => {
    if (plain) return o;
    for (let i = 0; i < 400 && !isWorking(o); i++) o++;
    return o;
  };
  /** Exclusive end of `n` days of work starting at offset `s` (s is moved to a working day first). */
  const endAfter = (s, n, outdoor = false) => {
    if (n <= 0) return s;
    if (plain) return s + n;
    let o = nextWorking(s);
    let left = n;
    for (let guard = 0; guard < 20000; guard++) {
      if (isWorking(o)) left -= output(o, outdoor);
      o++;
      if (left <= 1e-9) return o;
    }
    return o;
  };
  /** Latest start so that `n` days of work finish by exclusive end `e`. */
  const startBefore = (e, n, outdoor = false) => {
    if (n <= 0) return e;
    if (plain) return e - n;
    let o = e;
    let left = n;
    for (let guard = 0; left > 1e-9 && guard < 20000; guard++) {
      o--;
      if (isWorking(o)) left -= output(o, outdoor);
    }
    return o;
  };
  /** Days of work that fit in [a, b) for this kind of work (slow periods count partly). */
  const workIn = (a, b, outdoor = false) => {
    if (plain) return b - a;
    let n = 0;
    for (let o = a; o < b; o++) if (isWorking(o)) n += output(o, outdoor);
    return n;
  };
  // Running count of working days from offset `lo`: pre[i] = working days in [lo, lo + i). Built once and
  // widened when needed, so a count over any span is one subtraction (float = days to handover runs to
  // thousands of days per task on a long project). Whole days only, so results match counting day by day.
  let lo = 0;
  let pre = [0];
  const cover = (a, b) => {
    const hi = lo + pre.length - 1;
    if (a >= lo && b <= hi) return;
    const nlo = Math.min(a, lo) - (a < lo ? 365 : 0);
    const nhi = Math.max(b, hi) + (b > hi ? 365 : 0);
    const next = new Array(nhi - nlo + 1);
    next[0] = 0;
    for (let o = nlo, i = 0; o < nhi; o++, i++) next[i + 1] = next[i] + (isWorking(o) ? 1 : 0);
    lo = nlo;
    pre = next;
  };
  /** Working days in [a, b). Negative when b < a. */
  const workBetween = (a, b) => {
    if (plain) return b - a;
    if (b < a) return -workBetween(b, a);
    cover(a, b);
    return pre[b - lo] - pre[a - lo];
  };
  /** Offset after waiting `n` full working days from `o` (curing, a lag after prerequisites). */
  const afterWorking = (o, n) => {
    if (n <= 0) return o;
    if (plain) return o + n;
    for (let left = n, guard = 0; left > 0 && guard < 20000; guard++, o++) if (isWorking(o)) left--;
    return o;
  };
  return { plain, isWorking, nextWorking, endAfter, startBefore, workBetween, workIn, output, slowIn, slow, afterWorking };
}

/** Kahn topological sort. Unknown prerequisite ids are ignored. */
export function topoOrder(tasks) {
  const ids = new Set(tasks.map((t) => t.id));
  const indeg = new Map();
  const succ = new Map();
  for (const t of tasks) {
    indeg.set(t.id, 0);
    succ.set(t.id, []);
  }
  for (const t of tasks) {
    for (const p of t.prerequisites || []) {
      if (!ids.has(p) || p === t.id) continue;
      indeg.set(t.id, indeg.get(t.id) + 1);
      succ.get(p).push(t.id);
    }
  }
  const queue = tasks.filter((t) => indeg.get(t.id) === 0).map((t) => t.id);
  const order = [];
  while (queue.length) {
    const id = queue.shift();
    order.push(id);
    for (const s of succ.get(id)) {
      indeg.set(s, indeg.get(s) - 1);
      if (indeg.get(s) === 0) queue.push(s);
    }
  }
  return { order, succ, hasCycle: order.length !== tasks.length };
}

/** Would giving `taskId` these prerequisites create a dependency loop? */
export function wouldCycle(tasks, taskId, prereqIds) {
  const graph = new Map(tasks.map((t) => [t.id, t.prerequisites || []]));
  graph.set(taskId, prereqIds);
  const stack = [...prereqIds];
  const seen = new Set();
  while (stack.length) {
    const id = stack.pop();
    if (id === taskId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const p of graph.get(id) || []) stack.push(p);
  }
  return false;
}

/** Every task that (transitively) depends on `taskId`. */
export function downstreamOf(tasks, taskId) {
  const { succ } = topoOrder(tasks);
  const out = new Set();
  const stack = [...(succ.get(taskId) || [])];
  while (stack.length) {
    const id = stack.pop();
    if (out.has(id)) continue;
    out.add(id);
    stack.push(...(succ.get(id) || []));
  }
  return out;
}

/**
 * Critical-path schedule.
 *
 * baseline  – pure CPM from the project start date using planned durations (a task added later is
 *             planned from the day it was added: t.addedOn).
 * forecast  – what will actually happen: finished tasks use their actual dates, running
 *             tasks finish after their remaining work, and nothing unstarted can begin
 *             before today. Float and the critical path are measured on the forecast.
 *
 * opts.release(task) – for a finished task whose QC hasn't passed: the ISO date it is expected to
 *             clear (its successors wait for it and can't start before then). null when it is clear.
 */
export function computeSchedule(project, tasks, today = todayISO(), opts = {}) {
  const start = toDays(project.startDate);
  const now = toDays(today) - start;
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const { order, succ, hasCycle } = topoOrder(tasks);
  const cal = makeCalendar(project, start);
  const s = {};

  for (const id of order) {
    const t = byId.get(id);
    const prereqs = (t.prerequisites || []).filter((p) => byId.has(p) && p !== id);
    const dur = Math.max(0, Math.round(Number(t.duration) || 0));
    const outdoor = !!t.weather; // weather-sensitive work is what outdoor slow periods (monsoon) affect
    // Lag: working days to wait after the prerequisites finish (curing, setting) before this can start.
    const lag = prereqs.length ? Math.max(0, Math.round(Number(t.lag) || 0)) : 0;
    // A task added after the project started was planned from the day it was added, not before.
    const bReady = Math.max(cal.afterWorking(Math.max(0, ...prereqs.map((p) => s[p].bEF)), lag), t.addedOn ? toDays(t.addedOn) - start : 0);
    const bES = dur > 0 ? cal.nextWorking(bReady) : bReady;
    const bEF = cal.endAfter(bES, dur, outdoor);
    const prereqEnd = cal.afterWorking(Math.max(0, ...prereqs.map((p) => s[p].relEF)), lag);
    const progress = t.status === 'done' ? 100 : Math.min(100, Math.max(0, Number(t.progress) || 0));
    const remaining = Math.ceil(dur * (1 - progress / 100));

    let fES;
    let fEF;
    if (t.status === 'done') {
      fES = t.actualStart ? toDays(t.actualStart) - start : Math.max(bES, prereqEnd);
      fEF = t.actualEnd ? toDays(t.actualEnd) - start + 1 : cal.endAfter(fES, dur, outdoor);
    } else if (t.status === 'in_progress') {
      fES = t.actualStart ? toDays(t.actualStart) - start : Math.min(now, Math.max(prereqEnd, bES));
      fEF = Math.max(cal.endAfter(now, remaining, outdoor), fES + (dur > 0 ? 1 : 0));
    } else {
      fES = Math.max(prereqEnd, now);
      if (dur > 0) fES = cal.nextWorking(fES);
      fEF = cal.endAfter(fES, t.actualStart ? remaining : dur, outdoor);
    }

    const blockedBy = prereqs.filter((p) => byId.get(p).status !== 'done' || s[p].held);
    let state = t.status;
    if (t.status === 'not_started') state = blockedBy.length ? 'blocked' : 'ready';

    s[id] = {
      id,
      outdoor,
      duration: dur,
      progress,
      bES,
      bEF,
      fES,
      fEF,
      relEF: fEF,
      held: false,
      lag,
      // When the wait after the prerequisites ends (ISO), if the task hasn't started and is still waiting.
      lagUntil: lag && t.status === 'not_started' && !blockedBy.length && prereqEnd > now ? fromDays(start + prereqEnd) : null,
      blockedBy,
      state,
      successors: succ.get(id) || [],
    };
    // A finished task still in QC holds the tasks after it until the day after it is expected to clear.
    const rel = t.status === 'done' && opts.release ? opts.release(t) : null;
    if (rel) {
      s[id].held = true;
      s[id].relEF = Math.max(fEF, toDays(rel) - start + 1);
    }
  }

  const baselineEnd = Math.max(0, ...order.map((id) => s[id].bEF));
  const forecastEnd = Math.max(0, ...order.map((id) => s[id].fEF));

  // Backward pass on the forecast network.
  for (const id of [...order].reverse()) {
    const node = s[id];
    const succs = node.successors.filter((x) => s[x]);
    const lf = succs.length ? Math.min(...succs.map((x) => s[x].fLS)) : forecastEnd;
    node.fLF = lf;
    // Float is counted in working days: finishing on Saturday before a Sunday off is still critical.
    node.fLS = cal.startBefore(lf, cal.workIn(node.fES, node.fEF, node.outdoor), node.outdoor);
    node.float = cal.workBetween(node.fEF, lf);
    node.critical = byId.get(id).status !== 'done' && node.float <= 0;
    node.overdue = byId.get(id).status !== 'done' && now >= node.bEF && node.bEF > 0;
    node.slip = node.fEF - node.bEF;
    // ISO helpers for display. Finish dates are inclusive (last day of work).
    // Slow periods (monsoon, festivals) this task's forecast runs through, and the days they add.
    if (byId.get(id).status !== 'done' && node.duration > 0) {
      node.slowPeriods = cal.slowIn(node.fES, node.fEF, node.outdoor).map((p) => p.name);
      node.slowDays = node.slowPeriods.length ? cal.workBetween(node.fES, node.fEF) - Math.ceil(cal.workIn(node.fES, node.fEF, node.outdoor) - 1e-9) : 0;
    } else {
      node.slowPeriods = [];
      node.slowDays = 0;
    }
    node.baselineStart = fromDays(start + node.bES);
    node.baselineFinish = fromDays(start + Math.max(node.bES, node.bEF - 1));
    node.start = fromDays(start + node.fES);
    node.finish = fromDays(start + Math.max(node.fES, node.fEF - 1));
  }

  let weighted = 0;
  let total = 0;
  const counts = { done: 0, in_progress: 0, ready: 0, blocked: 0, on_hold: 0, overdue: 0, critical: 0 };
  for (const id of order) {
    const node = s[id];
    const w = Math.max(1, node.duration);
    total += w;
    weighted += w * (node.progress / 100);
    counts[node.state] = (counts[node.state] || 0) + 1;
    if (node.overdue) counts.overdue += 1;
    if (node.critical) counts.critical += 1;
  }

  return {
    byId: s,
    order,
    hasCycle,
    startDay: start,
    nowOffset: now,
    baselineEnd,
    forecastEnd,
    baselineFinish: fromDays(start + Math.max(0, baselineEnd - 1)),
    forecastFinish: fromDays(start + Math.max(0, forecastEnd - 1)),
    slipDays: forecastEnd - baselineEnd,
    calendar: cal,
    progressPct: total ? (weighted / total) * 100 : 0,
    counts,
  };
}
