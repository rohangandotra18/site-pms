// Quality checks (QC), shared by the server and the browser (pure functions, no DOM).
//
// A task that needs QC goes through these steps after it is marked complete:
//   inspection  → pass: done.   → fail: the defects are repaired, then re-checked, until a check passes.
// Each step has a planned date, counted in working days on the project calendar:
//   inspection  `inspectDays` after completion
//   repair      `repairDays`  after a failed check
//   re-check    `recheckDays` after the repair
// With `hold` on (the default), tasks that wait on this one can't start until its QC passes.
//
// Records (db.inspections), oldest first per task:
//   { id, no, taskId, kind: 'inspection' | 'repair', result: 'pass' | 'fail' | null, notes, date, by, at }

import { makeCalendar, toDays, fromDays, todayISO } from './schedule.js';

export const QC_DEFAULTS = { inspectDays: 2, repairDays: 1, recheckDays: 1, hold: true, newTasks: true };

/** The project's QC settings, with defaults for anything not set. */
export function qcSettings(project) {
  const q = project?.qc || {};
  const days = (v, d) => (v === '' || v == null || !Number.isFinite(Number(v)) ? d : Math.max(0, Math.min(60, Math.round(Number(v)))));
  return {
    inspectDays: days(q.inspectDays, QC_DEFAULTS.inspectDays),
    repairDays: days(q.repairDays, QC_DEFAULTS.repairDays),
    recheckDays: days(q.recheckDays, QC_DEFAULTS.recheckDays),
    hold: q.hold !== false,
    newTasks: q.newTasks !== false,
  };
}

/** A function giving the date `n` working days after an ISO date (0: that day, or the next working day). */
export function workdayAdder(project) {
  const start = toDays(project.startDate);
  const cal = makeCalendar(project, start);
  return (iso, n) => {
    let o = toDays(iso) - start;
    if (n <= 0) return fromDays(start + cal.nextWorking(o));
    for (let left = n, guard = 0; left > 0 && guard < 5000; guard++) {
      o++;
      if (cal.isWorking(o)) left--;
    }
    return fromDays(start + o);
  };
}

const daysBetween = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);

export const QC_STATE = {
  none: ['neutral', 'No QC', 'minus'],
  after_work: ['neutral', 'QC after completion', 'shield'],
  awaiting_inspection: ['info', 'Awaiting QC', 'shield'],
  awaiting_repair: ['critical', 'QC failed — repair', 'alert'],
  awaiting_recheck: ['warning', 'Awaiting re-check', 'shield'],
  passed: ['good', 'QC passed', 'checkCircle'],
};

export const QC_STEP = { complete: 'Work completed', inspection: 'QC inspection', repair: 'Repair', recheck: 'Re-check' };

/**
 * Where one task is in QC.
 * Returns { state, cleared, steps: [{ kind, planned, actual, late, record }], next: { kind, due, lateBy } | null,
 *           round, release } — `release` is the date successors can expect QC to be cleared (null when cleared).
 */
export function qcState(task, records, settings, add, today = todayISO()) {
  if (!task.qcRequired) return { state: 'none', cleared: true, steps: [], next: null, round: 0, release: null, failures: 0 };
  if (task.status !== 'done' || !task.actualEnd) return { state: 'after_work', cleared: false, steps: [], next: null, round: 0, release: null, failures: 0 };
  const steps = [{ kind: 'complete', planned: null, actual: task.actualEnd, late: 0, record: null }];
  let next = { kind: 'inspection', due: add(task.actualEnd, settings.inspectDays) };
  let round = 1;
  let failures = 0;
  let passed = false;
  for (const r of records) {
    if (passed || !next) break;
    if (r.kind === 'inspection' && (next.kind === 'inspection' || next.kind === 'recheck')) {
      steps.push({ kind: next.kind, planned: next.due, actual: r.date, late: Math.max(0, daysBetween(r.date, next.due)), record: r });
      if (r.result === 'pass') {
        passed = true;
        next = null;
      } else {
        failures++;
        next = { kind: 'repair', due: add(r.date, settings.repairDays) };
      }
    } else if (r.kind === 'repair' && next.kind === 'repair') {
      steps.push({ kind: 'repair', planned: next.due, actual: r.date, late: Math.max(0, daysBetween(r.date, next.due)), record: r });
      round++;
      next = { kind: 'recheck', due: add(r.date, settings.recheckDays) };
    }
  }
  if (next) next.lateBy = Math.max(0, daysBetween(today, next.due));
  const state = passed ? 'passed' : { inspection: 'awaiting_inspection', repair: 'awaiting_repair', recheck: 'awaiting_recheck' }[next.kind];
  let release = null;
  if (next) {
    const due = next.due > today ? next.due : today;
    release = next.kind === 'repair' ? add(due, settings.recheckDays) : due;
  }
  return { state, cleared: passed, steps, next, round, release, failures };
}

/** QC state of every task: Map taskId → qcState(...). */
export function qcIndex(db, today = todayISO()) {
  const settings = qcSettings(db.project);
  const add = workdayAdder(db.project);
  const byTask = new Map();
  for (const r of db.inspections || []) {
    if (!byTask.has(r.taskId)) byTask.set(r.taskId, []);
    byTask.get(r.taskId).push(r);
  }
  const out = new Map();
  for (const t of db.tasks || []) out.set(t.id, qcState(t, byTask.get(t.id) || [], settings, add, today));
  out.settings = settings;
  return out;
}

/**
 * For computeSchedule: the date each finished task releases the tasks that wait on it, or null.
 * Only when QC holds successors (the project setting).
 */
export function qcRelease(qc) {
  if (!qc.settings.hold) return () => null;
  return (task) => {
    const q = qc.get(task.id);
    return q && task.status === 'done' && !q.cleared ? q.release : null;
  };
}
