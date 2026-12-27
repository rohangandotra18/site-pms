// Cumulative progress over time (the S-curve), shared by the overview chart and the progress report.
// x is a day offset from the project start, as in the schedule. Work is weighted by duration (at least
// one day, so milestones count a little).
//   planned(x)  the original plan: each task spread evenly over its baseline dates
//   actual(x)   up to today: finished work on its actual dates, running work spread from its start to
//               today; after today: the forecast (what's left spread over the forecast dates)

// opts.weight(task, node): what each task counts for — duration by default; budget gives earned value.
const byDuration = (t, n) => Math.max(1, n.duration);

export function progressCurves(tasks, sched, { weight = byDuration } = {}) {
  const rows = tasks.map((t) => [t, sched.byId[t.id]]).filter(([, n]) => n);
  const W = new Map(rows.map(([t, n]) => [t.id, Math.max(0, Number(weight(t, n)) || 0)]));
  const totalW = rows.reduce((a, [t]) => a + W.get(t.id), 0) || 1;
  const now = sched.nowOffset;
  const frac = (x, a, b) => (b <= a ? (x >= a ? 1 : 0) : Math.max(0, Math.min(1, (x - a) / (b - a))));
  // Each point is worked out once (chart hover tips and tables ask for the same points again).
  const memo = (f) => {
    const m = new Map();
    return (x) => (m.has(x) ? m.get(x) : (m.set(x, f(x)), m.get(x)));
  };
  const planned = memo((x) => (rows.reduce((a, [t, n]) => a + W.get(t.id) * frac(x, n.bES, n.bEF), 0) / totalW) * 100);
  const actual = memo(
    (x) =>
      (rows.reduce((a, [t, n]) => {
        const w = W.get(t.id);
        // Finished work counts in full from today on (a task finished today ends tomorrow on the day scale).
        if (t.status === 'done') return a + w * (x >= now ? 1 : frac(x, n.fES, n.fEF));
        if (t.status === 'in_progress' || t.status === 'on_hold') {
          const p = n.progress / 100;
          return a + w * (x <= now ? p * frac(x, n.fES, Math.max(n.fES + 1, now)) : p + (1 - p) * frac(x, now, n.fEF));
        }
        return a + w * frac(x, n.fES, n.fEF);
      }, 0) /
        totalW) *
      100,
  );
  return { planned, actual, now, total: totalW, empty: !rows.length };
}
