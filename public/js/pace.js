// Pace & completion forecast.
//
// The schedule engine (schedule.js) answers "when could we finish if every remaining task runs at its
// planned duration?" (the critical-path forecast). That ignores how fast the site is actually working.
// This module measures the real pace from what has been done and forecasts from it:
//
// 1. Work is measured in task-days: each task is worth its planned working-day duration, so a 10-day
//    slab counts ten times a 1-day survey. "Earned" work = duration × progress.
// 2. The earned-work history is rebuilt from actual start/finish dates (in-progress work is spread
//    evenly from its start to today), giving earned work at any past day.
// 3. Pace = earned task-days per working day (several crews in parallel can earn more than 1).
//    We blend the recent pace (last 4 weeks, 60%) with the whole-project pace (40%), so a recent
//    slowdown or speed-up shows quickly without one odd week swinging the forecast.
// 4. Weekly paces over the last 8 weeks give the spread. Week-to-week swings average out over the
//    remaining work, so the range uses the uncertainty of the average pace (an 80% range:
//    ± 1.28 × std-dev ÷ √weeks); the pessimistic pace never drops below half the blended pace.
// 5. Pace forecast = today + remaining task-days ÷ pace (counted in working days, so weekly offs,
//    holidays and slow periods are respected). The expected finish is the LATER of the pace forecast and
//    the critical-path forecast: a fast pace can't beat the longest chain of prerequisites, and a
//    correct chain can't beat a site that isn't producing.
// 6. Buffer: the target handover (project setting) minus the expected finish, in working days. When no
//    target is set, the planned finish plus the project's buffer % (default 10%) is the target. How much
//    of that buffer is used, compared with how far through the work we are, gives a green/amber/red
//    "fever" zone (critical-chain buffer management).

import { fromDays, toDays } from './schedule.js';

const RECENT_DAYS = 28;
const WEEKS = 8;
const RECENT_WEIGHT = 0.6;

const frac = (x, a, b) => (b <= a ? (x >= a ? 1 : 0) : Math.max(0, Math.min(1, (x - a) / (b - a))));

export function computePace(project, tasks, sched) {
  const s = sched;
  const cal = s.calendar;
  const start = s.startDay;
  const now = s.nowOffset;
  const iso = (off) => fromDays(start + off);
  const workDays = (a, b) => Math.max(0, cal.workBetween(a, b));

  // ---- 1-2. Work, earned work and its history.
  const parts = [];
  let total = 0;
  let earned = 0;
  let planned = 0;
  let firstStart = Infinity;
  for (const t of tasks) {
    const n = s.byId[t.id];
    if (!n) continue;
    const w = Math.max(1, n.duration);
    total += w;
    planned += w * frac(now, n.bES, n.bEF);
    const p = n.progress / 100;
    if (p <= 0) continue;
    earned += w * p;
    const a = t.actualStart ? toDays(t.actualStart) - start : n.fES;
    const b = t.status === 'done' ? (t.actualEnd ? toDays(t.actualEnd) - start + 1 : n.fEF) : Math.max(a + 1, now);
    parts.push({ w: w * p, a: Math.min(a, b - 1), b });
    firstStart = Math.min(firstStart, a);
  }
  const earnedAt = (x) => parts.reduce((sum, q) => sum + q.w * frac(x, q.a, q.b), 0);
  const remaining = Math.max(0, total - earned);

  // ---- 3. Pace: overall, recent, blended.
  const sinceStart = Number.isFinite(firstStart) ? workDays(firstStart, now) : 0;
  const overall = sinceStart > 0 ? earnedAt(now) / sinceStart : 0;
  const recentFrom = Math.max(Number.isFinite(firstStart) ? firstStart : now, now - RECENT_DAYS);
  const recentWd = workDays(recentFrom, now);
  const recent = recentWd > 0 ? (earnedAt(now) - earnedAt(recentFrom)) / recentWd : 0;
  const blended = recentWd >= 5 ? RECENT_WEIGHT * recent + (1 - RECENT_WEIGHT) * overall : overall;

  // ---- 4. Weekly paces (oldest first) and their spread.
  const weeks = [];
  for (let k = WEEKS; k >= 1; k--) {
    const a = now - 7 * k;
    const b = now - 7 * (k - 1);
    if (b <= 0) continue;
    const wd = workDays(Math.max(0, a), b);
    const done = earnedAt(b) - earnedAt(Math.max(0, a));
    weeks.push({ from: iso(Math.max(0, a)), to: iso(b - 1), pace: wd > 0 ? done / wd : 0, earned: done, workDays: wd });
  }
  const active = weeks.filter((w) => w.workDays > 0);
  const mean = active.length ? active.reduce((x, w) => x + w.pace, 0) / active.length : 0;
  const sd = active.length > 1 ? Math.sqrt(active.reduce((x, w) => x + (w.pace - mean) ** 2, 0) / (active.length - 1)) : 0;
  const last2 = active.slice(-2);
  const prev2 = active.slice(-4, -2);
  const avg = (l) => (l.length ? l.reduce((x, w) => x + w.pace, 0) / l.length : 0);
  const spread = active.length > 1 ? (1.28 * sd) / Math.sqrt(active.length) : blended * 0.25;
  const trend = prev2.length && avg(prev2) > 0 ? avg(last2) / avg(prev2) - 1 : null; // +0.2 = 20% faster lately

  // ---- 5. Forecasts. Offsets are end-exclusive (day after the last working day).
  const finishAfter = (pace) => (remaining <= 0 ? now : pace > 0 ? cal.endAfter(now, Math.ceil(remaining / pace)) : null);
  const optimisticPace = blended + spread;
  const pessimisticPace = blended > 0 ? Math.max(blended - spread, blended * 0.5) : 0;
  const cpmEnd = s.forecastEnd;
  const paceEnd = finishAfter(blended);
  const pick = (end) => (end == null ? null : Math.max(end, cpmEnd));
  const expectedEnd = pick(paceEnd) ?? cpmEnd;
  const optimisticEnd = pick(finishAfter(optimisticPace)) ?? cpmEnd;
  const pessimisticEnd = pick(finishAfter(pessimisticPace));
  const limitedBy = paceEnd == null ? 'nopace' : paceEnd > cpmEnd ? 'pace' : 'path';

  // ---- 6. Target, required pace and buffer.
  const baseWd = workDays(0, s.baselineEnd);
  const bufferPct = project.bufferPct ?? 10;
  const targetEnd = project.targetHandover ? toDays(project.targetHandover) - start + 1 : cal.endAfter(s.baselineEnd, Math.round((baseWd * bufferPct) / 100));
  const plannedPace = baseWd > 0 ? total / baseWd : 0;
  const wdToTarget = workDays(now, targetEnd);
  const neededPace = remaining <= 0 ? 0 : wdToTarget > 0 ? remaining / wdToTarget : Infinity;
  const bufferSize = cal.workBetween(s.baselineEnd, targetEnd); // contingency the plan left
  const bufferLeft = cal.workBetween(expectedEnd, targetEnd); // what's left after the expected finish (negative = late)
  const used = bufferSize > 0 ? Math.max(0, (bufferSize - bufferLeft) / bufferSize) : bufferLeft < 0 ? 1 : 0;
  const progress = total ? earned / total : 0;
  // Fever chart: the buffer you may have used grows as the work progresses.
  const greenLine = 0.15 + 0.55 * progress;
  const redLine = 0.4 + 0.6 * progress;
  const zone = bufferLeft < 0 ? 'critical' : used <= greenLine ? 'good' : used <= redLine ? 'warning' : 'critical';

  return {
    total,
    earned,
    remaining,
    progress,
    plannedPct: total ? planned / total : 0,
    spi: planned > 0 ? earned / planned : null,
    pace: { overall, recent, blended, planned: plannedPace, needed: neededPace, optimistic: optimisticPace, pessimistic: pessimisticPace, sd, spread, trend },
    weeks,
    finish: {
      cpm: iso(Math.max(0, cpmEnd - 1)),
      pace: paceEnd == null ? null : iso(Math.max(0, paceEnd - 1)),
      expected: iso(Math.max(0, expectedEnd - 1)),
      optimistic: iso(Math.max(0, optimisticEnd - 1)),
      pessimistic: pessimisticEnd == null ? null : iso(Math.max(0, pessimisticEnd - 1)),
      baseline: s.baselineFinish,
      target: iso(Math.max(0, targetEnd - 1)),
      targetSet: !!project.targetHandover,
      limitedBy,
    },
    buffer: { size: bufferSize, left: bufferLeft, used, zone, greenLine, redLine, pct: bufferPct },
  };
}

/**
 * What-if: the expected finish if the site worked at `pace` task-days per working day from today.
 * Same rule as the forecast — never earlier than the critical path. Returns { finish, bufferLeft } (ISO, working days).
 */
export function finishAtPace(P, sched, pace) {
  const cal = sched.calendar;
  const now = sched.nowOffset;
  if (P.remaining <= 0) return { finish: fromDays(sched.startDay + Math.max(0, now - 1)), bufferLeft: P.buffer.left };
  if (!(pace > 0)) return { finish: null, bufferLeft: null };
  const end = Math.max(cal.endAfter(now, Math.ceil(P.remaining / pace)), sched.forecastEnd);
  const targetEnd = toDays(P.finish.target) - sched.startDay + 1;
  return { finish: fromDays(sched.startDay + end - 1), bufferLeft: cal.workBetween(end, targetEnd), limitedByPath: end === sched.forecastEnd };
}

/** Each phase: completion, planned finish (due), forecast/actual finish and its smallest buffer. */
export function phaseForecast(phases, tasks, sched) {
  const rows = taskBuffers(tasks, sched);
  return phases
    .map((ph) => {
      const mine = rows.filter((r) => r.t.phaseId === ph.id);
      if (!mine.length) return null;
      let w = 0;
      let e = 0;
      for (const r of mine) {
        const x = Math.max(1, r.n.duration);
        w += x;
        e += x * (r.progress / 100);
      }
      const open = mine.filter((r) => !r.state.startsWith('done'));
      const due = mine.reduce((m, r) => (r.due > m ? r.due : m), '');
      const finish = mine.reduce((m, r) => (r.finish > m ? r.finish : m), '');
      const buffer = open.length ? Math.min(...open.map((r) => r.buffer)) : null;
      const vsDue = Math.round(toDays(finish) - toDays(due));
      const state = !open.length ? (vsDue > 0 ? 'done_late' : 'done_ok') : open.some((r) => r.state === 'overdue') ? 'overdue' : vsDue > 0 ? 'late' : buffer <= 3 ? 'risk' : 'ok';
      return { phase: ph, count: mine.length, done: mine.length - open.length, progress: w ? (e / w) * 100 : 0, due, finish, vsDue, buffer, state };
    })
    .filter(Boolean);
}

/**
 * Every task with its due date, forecast/actual finish, completion and buffer.
 * due = planned (baseline) finish; latest = the last day it can finish without moving handover;
 * buffer = working days of float; vsDue = calendar days the (forecast or actual) finish is after the due date.
 */
export function taskBuffers(tasks, sched) {
  const s = sched;
  const iso = (off) => fromDays(s.startDay + off);
  return tasks
    .map((t) => {
      const n = s.byId[t.id];
      if (!n) return null;
      const done = t.status === 'done';
      const finish = done && t.actualEnd ? t.actualEnd : n.finish;
      const vsDue = Math.round((toDays(finish) - toDays(n.baselineFinish)));
      const buffer = done ? null : n.float;
      let state;
      if (done) state = vsDue > 0 ? 'done_late' : 'done_ok';
      else if (n.overdue) state = 'overdue';
      else if (vsDue > 0) state = 'late';
      else if (n.critical || buffer <= 3) state = 'risk';
      else state = 'ok';
      return { t, n, due: n.baselineFinish, start: done && t.actualStart ? t.actualStart : n.start, finish, latest: done ? null : iso(Math.max(n.fES, n.fLF - 1)), vsDue, buffer, progress: n.progress, state };
    })
    .filter(Boolean);
}
