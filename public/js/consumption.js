// Material reconciliation (theoretical vs actual consumption), shared by the browser views.
//
// For every material with an allowed wastage % set (typically cement, steel, concrete, blocks, sand):
//   theoretical = the quantity planned for tasks that are finished
//   actual      = what those tasks really took: the larger of what was issued to them and what the
//                 site diary logged as used on them (diary use draws on issued stock first)
//   + general use (diary lines with no task) and stock-count losses (net negative adjustments)
// The excess over theoretical, as a % of theoretical, is checked against the allowance.
// Material handed to tasks still running is shown separately as work in progress, not judged yet.

const r3 = (n) => Math.round(n * 1000) / 1000;

export function consumptionCheck(db, item) {
  const tasks = new Map(db.tasks.map((t) => [t.id, t]));
  const issued = new Map(); // taskId -> qty
  let losses = 0;
  for (const m of db.movements) {
    if (m.itemId !== item.id) continue;
    if (m.qty < 0 && m.ref?.type === 'tasks') issued.set(m.ref.id, (issued.get(m.ref.id) || 0) - m.qty);
    if (m.type === 'adjustment' && !m.ref) losses -= m.qty;
  }
  const diary = new Map(); // taskId ('' = general) -> qty
  for (const l of db.dailyLogs || []) for (const x of l.materials || []) if (x.itemId === item.id) diary.set(x.taskId || '', (diary.get(x.taskId || '') || 0) + x.qty);

  const rows = [];
  let theoretical = 0;
  let actual = 0;
  let wip = 0;
  let wipExpected = 0;
  for (const t of db.tasks) {
    const planned = (t.materials || []).find((m) => m.itemId === item.id)?.qty || 0;
    const used = Math.max(issued.get(t.id) || 0, diary.get(t.id) || 0);
    if (!planned && !used) continue;
    if (t.status === 'done') {
      theoretical += planned;
      actual += used;
      rows.push({ task: t, planned, used, variance: planned ? (used - planned) / planned : null, done: true });
    } else if (used) {
      wip += used;
      wipExpected += planned * ((Number(t.progress) || 0) / 100);
      rows.push({ task: t, planned, used, variance: null, done: false });
    }
  }
  const general = diary.get('') || 0;
  losses = Math.max(0, losses);
  const total = actual + general + losses;
  const excess = total - theoretical;
  const variance = theoretical > 0 ? excess / theoretical : null;
  const allowance = Number(item.wastagePct) / 100;
  const status = variance == null ? 'none' : variance > allowance ? 'over' : variance < -Math.max(allowance, 0.02) ? 'under' : 'ok';
  return {
    item,
    allowance,
    theoretical: r3(theoretical),
    actual: r3(actual),
    general: r3(general),
    losses: r3(losses),
    total: r3(total),
    excess: r3(excess),
    variance,
    status,
    excessValue: Math.max(0, excess - theoretical * allowance) * (item.unitCost || 0),
    wip: r3(wip),
    wipExpected: r3(wipExpected),
    rows: rows.filter((r) => tasks.has(r.task.id)),
  };
}

/** Checks for every material that has an allowance set. */
export function consumptionChecks(db) {
  return db.items.filter((it) => it.wastagePct !== '' && it.wastagePct != null).map((it) => consumptionCheck(db, it));
}
