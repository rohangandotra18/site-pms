// Cost & budget: what the job was budgeted at, what has been spent, what the work done so far is worth
// (earned value), what that work cost, and what the whole job is heading for. Pure: reads the app's db
// and derived data (d), no DOM. Shared by the Cost & budget page and the overview.
//
// Two ways of counting money, kept apart on purpose:
//   spent          cash basis — labour from the site diary, deliveries received (GRNs, with GST) and RA bills
//                  certified. Material bought ahead of use is "spent" but not yet "used".
//   cost of work   labour + materials actually used on the work (issued to a task or logged in the diary,
//                  whichever is more, at the item's average cost) + RA bills. This is what is compared with
//                  the value of the work done, so stock bought early doesn't look like an overrun.
//
// Budget at completion (BAC) = every task's labour / subcontract budget + its materials at today's average
// cost. Value of work done (EV) = each task's BAC × its % complete. Planned by today (PV) = each task's BAC
// × how far through its planned dates today is.

import { ledgerPosition } from './labour.js';
import { progressCurves } from './progress.js';
import { toDays, addDays, fromDays } from './schedule.js';

const frac = (x, a, b) => (b <= a ? (x >= a ? 1 : 0) : Math.max(0, Math.min(1, (x - a) / (b - a))));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const monthKey = (iso) => iso.slice(0, 7);
const monthEnd = (key) => {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const nextMonth = (key) => {
  const [y, m] = key.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

/** Every cost event: { date, kind: 'labour'|'materials'|'bills', basis: 'spent'|'used'|'both', amount, taskId, ref }. */
function costEvents(db, d) {
  const out = [];
  // Labour from the diary: named workers (hours ÷ 8 × day rate) and contractor headcount (× rate logged).
  const rate = (id) => d.workers.get(id)?.dailyRate || 0;
  for (const l of db.dailyLogs || []) {
    for (const a of l.attendance) {
      const amount = (a.hours / 8) * rate(a.workerId);
      if (amount) out.push({ date: l.date, kind: 'labour', basis: 'both', amount, taskId: a.taskId || null });
    }
    for (const h of l.headcount || []) {
      const amount = h.count * h.rate;
      if (amount) out.push({ date: l.date, kind: 'labour', basis: 'both', amount, taskId: h.taskId || null });
    }
  }
  // Deliveries received: each GRN at the order's prices, with GST.
  for (const po of db.purchaseOrders) {
    for (const r of po.receipts || []) {
      const lines = [];
      for (const rl of r.lines || []) {
        const pl = po.lines.find((l) => l.itemId === rl.itemId);
        if (pl && rl.qty) lines.push({ ...pl, qty: rl.qty });
      }
      if (!lines.length) continue;
      const amount = d.poTax({ ...po, lines }).total;
      if (amount) out.push({ date: r.date, kind: 'materials', basis: 'spent', amount, taskId: po.taskId || null, ref: { type: 'purchaseOrders', id: po.id } });
    }
  }
  // Subcontract RA bills once certified (gross + GST; TDS and retention are still the job's cost).
  for (const b of db.raBills || []) {
    const amount = (b.gross || 0) + (b.gst || 0);
    if (amount) out.push({ date: b.date, kind: 'bills', basis: 'both', amount, taskId: null, ref: { type: 'subcontracts', id: b.subcontractId } });
  }
  // Materials used: per task and item, the larger of what was issued to the task and what the diary logged
  // against it (the diary draws on the issue first). Diary lines with no task count as general use.
  const pairs = new Map(); // "taskId|itemId" -> [{ date, issued, logged }]
  const push = (k, e) => (pairs.has(k) ? pairs.get(k).push(e) : pairs.set(k, [e]));
  for (const mv of db.movements || []) {
    if (mv.type === 'issue' && mv.qty < 0 && mv.ref?.type === 'tasks') push(`${mv.ref.id}|${mv.itemId}`, { date: mv.date, issued: -mv.qty, logged: 0 });
  }
  for (const l of db.dailyLogs || []) {
    for (const m of l.materials || []) {
      if (m.taskId) push(`${m.taskId}|${m.itemId}`, { date: l.date, issued: 0, logged: m.qty });
      else push(`|${m.itemId}`, { date: l.date, issued: 0, logged: m.qty });
    }
  }
  for (const [k, evs] of pairs) {
    const [taskId, itemId] = k.split('|');
    const cost = d.items.get(itemId)?.unitCost || 0;
    if (!cost) continue;
    evs.sort((a, b) => a.date.localeCompare(b.date));
    let issued = 0;
    let logged = 0;
    let used = 0;
    for (const e of evs) {
      issued += e.issued;
      logged += e.logged;
      const now = Math.max(issued, logged);
      if (now > used) {
        out.push({ date: e.date, kind: 'materials', basis: 'used', amount: (now - used) * cost, taskId: taskId || null });
        used = now;
      }
    }
  }
  return out;
}

const blank = () => ({ labour: 0, materials: 0, bills: 0, total: 0 });
const add = (o, kind, amount) => {
  o[kind] += amount;
  o.total += amount;
};

/** Cash spent (labour from the diary, deliveries received, RA bills) with dates after `from` up to `to`. */
export function spentBetween(db, d, from, to) {
  return costEvents(db, d).filter((e) => e.basis !== 'used' && e.date > from && e.date <= to).reduce((a, e) => a + e.amount, 0);
}

/** opts.partial: the person sees only some tasks, so compare with those tasks' budgets, not the project's. */
export function costReport(db, d, { partial = false } = {}) {
  const s = d.sched;
  const today = d.today;
  const now = s.nowOffset;
  const unitCost = (id) => d.items.get(id)?.unitCost || 0;
  const matEst = (t) => t.materials.reduce((a, m) => a + m.qty * unitCost(m.itemId), 0);

  // Budget, value of work done and planned value, per task.
  const T = new Map();
  for (const t of db.tasks) {
    const n = s.byId[t.id];
    if (!n) continue;
    const bac = (t.budget || 0) + matEst(t);
    const p = (n.progress || 0) / 100;
    T.set(t.id, { t, n, bac, labourBudget: t.budget || 0, materialBudget: bac - (t.budget || 0), ev: bac * p, pv: bac * frac(now, n.bES, n.bEF), progress: n.progress || 0, used: 0, spent: 0, committed: 0 });
  }
  const bac = [...T.values()].reduce((a, x) => a + x.bac, 0);
  const ev = [...T.values()].reduce((a, x) => a + x.ev, 0);
  const pv = [...T.values()].reduce((a, x) => a + x.pv, 0);

  // What has been spent and what the work cost, to date.
  const events = costEvents(db, d).filter((e) => e.date <= today);
  const spent = blank();
  const used = blank();
  const unlinked = { spent: 0, used: 0, committed: 0, kinds: new Set() };
  for (const e of events) {
    const x = e.taskId && T.get(e.taskId);
    if (e.basis !== 'used') {
      add(spent, e.kind, e.amount);
      if (x) x.spent += e.amount;
      else unlinked.spent += e.amount;
    }
    if (e.basis !== 'spent') {
      add(used, e.kind, e.amount);
      if (x) x.used += e.amount;
      else {
        unlinked.used += e.amount;
        unlinked.kinds.add(e.kind);
      }
    }
  }

  // Still to pay on what has been agreed: open orders (the part not yet delivered) and subcontract balances.
  const committed = { orders: 0, subcontracts: 0, total: 0 };
  for (const po of db.purchaseOrders) {
    if (!['ordered', 'partially_received'].includes(po.status)) continue;
    const left = Math.max(0, d.poTotal(po) - d.poReceivedValue(po));
    committed.orders += left;
    const x = po.taskId && T.get(po.taskId);
    if (x) x.committed += left;
    else unlinked.committed += left;
  }
  for (const sc of db.subcontracts || []) {
    if (sc.status === 'closed') continue;
    const value = sc.boq.reduce((a, b) => a + b.rate * b.qty, 0);
    const billed = (db.raBills || []).filter((b) => b.subcontractId === sc.id).reduce((a, b) => a + b.gross, 0);
    const left = Math.max(0, value - billed) * (1 + (sc.gstin && sc.gstPct ? sc.gstPct / 100 : 0));
    committed.subcontracts += left;
    unlinked.committed += left;
  }
  committed.total = committed.orders + committed.subcontracts;

  // Performance and the forecast final cost. Each task is one of:
  //   missing   done or under way, but with little or no cost recorded (under a quarter of the value of the
  //             work done — fees or work paid outside the app): counted at its full budget, so the forecast
  //             isn't flattered by costs nobody entered, and left out of the cost rate.
  //   measured  under way or done, with its cost recorded: the value of its work against that cost (plus
  //             costs not linked to any task, to stay on the safe side) gives the cost rate (CPI); what's
  //             left of its budget is projected at that rate.
  //   not started: its budget at the cost rate (material issued ahead counts towards it).
  // The rate only ever makes the forecast worse: work running over budget is assumed to carry on that way,
  // but savings so far aren't assumed to continue (the rest is taken at budget). Early on (measured work
  // under 5% of the budget) the rate is too noisy to use at all; it is never taken below 0.5.
  const all = [...T.values()];
  const missing = all.filter((x) => x.ev > 0 && x.used < x.ev * 0.25);
  const measured = all.filter((x) => x.ev > 0 && !missing.includes(x));
  const evMeasured = measured.reduce((a, x) => a + x.ev, 0);
  const costMeasured = measured.reduce((a, x) => a + x.used, 0) + unlinked.used;
  const cpi = costMeasured > 0 && evMeasured > 0 ? evMeasured / costMeasured : null;
  const cpiReliable = cpi != null && bac > 0 && evMeasured / bac >= 0.05;
  const rateUsed = cpiReliable ? clamp(cpi, 0.5, 1) : 1;
  const forecastOf = (x) => (missing.includes(x) ? Math.max(x.bac, x.used) : x.ev > 0 ? x.used + Math.max(0, x.bac - x.ev) / rateUsed : Math.max(x.used, x.bac / rateUsed));
  for (const x of all) x.forecast = forecastOf(x);
  const eac = all.reduce((a, x) => a + x.forecast, 0) + unlinked.used;
  // Value of the work done minus its cost, leaving out work with no cost recorded (it would look like a saving).
  const varianceOf = (xs) => xs.filter((x) => !missing.includes(x)).reduce((a, x) => a + x.ev - x.used, 0);
  const budget = partial ? 0 : Number(db.project.budget) || 0;
  const target = budget || bac;

  // Phases.
  const phases = d.phaseList.map((phase) => {
    const xs = [...T.values()].filter((x) => x.t.phaseId === phase.id);
    const sum = (k) => xs.reduce((a, x) => a + x[k], 0);
    const pb = sum('bac');
    return { phase, count: xs.length, done: xs.filter((x) => x.t.status === 'done').length, bac: pb, ev: sum('ev'), pv: sum('pv'), used: sum('used'), spent: sum('spent'), committed: sum('committed'), progress: pb ? (sum('ev') / pb) * 100 : 0, forecast: sum('forecast'), variance: varianceOf(xs), missing: xs.filter((x) => missing.includes(x)) };
  }).filter((r) => r.count);

  // Tasks costing more than the work done on them is worth (well under way or finished, so early
  // material issues don't count as overruns).
  const overruns = [...T.values()]
    .filter((x) => (x.progress >= 30 || x.t.status === 'done') && x.used - x.ev > Math.max(1000, x.bac * 0.05))
    .map((x) => ({ ...x, over: x.used - x.ev }))
    .sort((a, b) => b.over - a.over);

  // Month by month: spending in the month, and the cumulative planned value, value of work done, cost of
  // work and spending at each month end (today for the current month). Planned value runs to the planned finish.
  const firstKey = monthKey([db.project.startDate, ...events.map((e) => e.date)].sort()[0]);
  const lastPlanned = [...T.values()].reduce((a, x) => (x.n.baselineFinish > a ? x.n.baselineFinish : a), today);
  const lastKey = monthKey(lastPlanned > today ? lastPlanned : today);
  const curKey = monthKey(today);
  const curves = progressCurves(db.tasks, s, { weight: (t) => T.get(t.id)?.bac || 0 });
  const months = [];
  for (let k = firstKey; k <= lastKey; k = nextMonth(k)) {
    const end = monthEnd(k);
    const at = end > today ? today : end;
    const off = toDays(end) - s.startDay;
    const pvAt = [...T.values()].reduce((a, x) => a + x.bac * frac(off, x.n.bES, x.n.bEF), 0);
    const m = { key: k, end, off, pv: pvAt, past: k <= curKey };
    if (m.past) {
      const inMonth = events.filter((e) => monthKey(e.date) === k);
      m.month = blank();
      for (const e of inMonth) if (e.basis !== 'used') add(m.month, e.kind, e.amount);
      m.spent = events.filter((e) => e.basis !== 'used' && e.date <= at).reduce((a, e) => a + e.amount, 0);
      m.used = events.filter((e) => e.basis !== 'spent' && e.date <= at).reduce((a, e) => a + e.amount, 0);
      m.atOff = toDays(at) - s.startDay;
      m.ev = (curves.actual(m.atOff) / 100) * bac;
    }
    months.push(m);
  }

  return {
    today, budget, bac, target, unallocated: budget ? budget - bac : 0,
    labourBudget: [...T.values()].reduce((a, x) => a + x.labourBudget, 0),
    materialBudget: [...T.values()].reduce((a, x) => a + x.materialBudget, 0),
    ev, pv, spent, used, committed, unlinked,
    inStore: db.items.reduce((a, it) => a + Math.max(0, it.onHand) * (it.unitCost || 0), 0),
    missing, missingBudget: missing.reduce((a, x) => a + x.bac, 0),
    cpi, cpiReliable, rateUsed, spi: pv > 0 ? ev / pv : null,
    variance: varianceOf(all) - unlinked.used,
    eac, vac: target - eac,
    phases, overruns, months,
    tasks: T,
  };
}

/** Payments coming up: certified bills not paid, contractor balances, deliveries due. Sorted by date. */
export function paymentsDue(db, d, { days = 30 } = {}) {
  const today = d.today;
  const until = addDays(today, days);
  const rows = [];
  for (const b of db.raBills || []) {
    if (b.status !== 'certified') continue;
    const sc = (db.subcontracts || []).find((x) => x.id === b.subcontractId);
    rows.push({ kind: 'bill', date: b.date, overdue: false, amount: b.net, title: `${b.no} — ${sc?.name || 'Subcontractor'}`, meta: 'RA bill certified, not paid yet', ref: { type: 'subcontracts', id: b.subcontractId } });
  }
  for (const lc of db.labourContractors || []) {
    const pos = ledgerPosition(db.dailyLogs || [], db.labourPayments || [], lc.id, today);
    if (pos.net <= 0.5) continue;
    rows.push({ kind: 'labour', date: today, overdue: false, amount: pos.net, title: lc.name, meta: `Labour contractor · ${pos.mandays} man-days to settle${pos.advanceTotal ? ', less advances' : ''}`, ref: { type: 'labourContractors', id: lc.id } });
  }
  for (const po of db.purchaseOrders) {
    if (!['ordered', 'partially_received'].includes(po.status) || po.expectedDate > until) continue;
    const left = Math.max(0, d.poTotal(po) - d.poReceivedValue(po));
    if (left <= 0.5) continue;
    const v = d.vendors.get(po.vendorId);
    rows.push({ kind: 'delivery', date: po.expectedDate, overdue: po.expectedDate < today, amount: left, title: `${po.no} — ${v?.name || 'Vendor'}`, meta: po.status === 'partially_received' ? 'Rest of a part-delivered order' : 'Delivery expected', ref: { type: 'purchaseOrders', id: po.id } });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
  const retention = (db.raBills || []).reduce((a, b) => a + (b.retention || 0), 0);
  return { rows, total: rows.reduce((a, r) => a + r.amount, 0), until, retention };
}

/**
 * Money needed month by month from today to the forecast finish — a guide for arranging funds. Made of:
 *   due       certified RA bills not yet paid and labour contractor balances: this month
 *   orders    the undelivered part of placed orders: the month each is expected (late ones: this month)
 *   materials materials still to buy for unfinished tasks — their remaining quantities after what is in store
 *             and on order (earliest-starting tasks first), at average cost: the month the task starts
 *   labour    what's left of each unfinished task's labour / subcontract budget (raised at the cost rate when
 *             work is running over), spread over its remaining forecast working days
 * Retention held on RA bills is paid after the defects period, so it isn't in these months.
 * C: the costReport() for the same data (for the cost rate). Returns { months, total, next3, peak, finish }.
 */
export function cashForecast(db, d, C) {
  const s = d.sched;
  const today = d.today;
  const cur = monthKey(today);
  const todayOff = toDays(today) - s.startDay;
  const rows = new Map();
  const row = (key) => {
    const k = key < cur ? cur : key;
    if (!rows.has(k)) rows.set(k, { key: k, due: 0, orders: 0, materials: 0, labour: 0, total: 0 });
    return rows.get(k);
  };
  const put = (key, kind, amount) => {
    if (!(amount > 0.5)) return;
    const r = row(key);
    r[kind] += amount;
    r.total += amount;
  };

  // Due now.
  for (const p of paymentsDue(db, d, { days: 0 }).rows) if (p.kind !== 'delivery') put(cur, 'due', p.amount);
  // Placed orders, when they are expected.
  for (const po of db.purchaseOrders) {
    if (!['ordered', 'partially_received'].includes(po.status)) continue;
    put(monthKey(po.expectedDate || today), 'orders', Math.max(0, d.poTotal(po) - d.poReceivedValue(po)));
  }

  // Materials still to buy: unfinished tasks' remaining quantities, after stock in hand and on order.
  const usedOn = {};
  for (const l of db.dailyLogs || []) for (const m of l.materials || []) if (m.taskId) usedOn[`${m.taskId}|${m.itemId}`] = (usedOn[`${m.taskId}|${m.itemId}`] || 0) + m.qty;
  const supply = new Map(db.items.map((it) => [it.id, Math.max(0, it.onHand)]));
  for (const po of db.purchaseOrders) {
    if (!['ordered', 'partially_received'].includes(po.status)) continue;
    for (const l of po.lines) supply.set(l.itemId, (supply.get(l.itemId) || 0) + Math.max(0, l.qty - l.receivedQty));
  }
  const demand = [];
  for (const t of db.tasks) {
    if (t.status === 'done' || t.materialsIssued) continue;
    const n = s.byId[t.id];
    if (!n) continue;
    for (const m of t.materials) {
      const left = Math.max(0, m.qty - (usedOn[`${t.id}|${m.itemId}`] || 0));
      if (left > 0) demand.push({ itemId: m.itemId, qty: left, start: n.start, fES: n.fES });
    }
  }
  demand.sort((a, b) => a.fES - b.fES);
  for (const x of demand) {
    const have = supply.get(x.itemId) || 0;
    const take = Math.min(have, x.qty);
    supply.set(x.itemId, have - take);
    put(monthKey(x.start), 'materials', (x.qty - take) * (d.items.get(x.itemId)?.unitCost || 0));
  }

  // Labour and subcontract work still to do, over each task's remaining forecast working days.
  const rate = C.rateUsed || 1;
  for (const x of C.tasks.values()) {
    if (x.t.status === 'done' || !x.labourBudget) continue;
    const left = (x.labourBudget * (1 - x.progress / 100)) / rate;
    if (left <= 0.5) continue;
    const a = Math.max(todayOff, x.n.fES);
    const b = Math.max(a, x.n.fEF - 1);
    const per = new Map();
    let days = 0;
    for (let off = a; off <= b; off++) {
      if (!s.calendar.isWorking(off)) continue;
      const k = monthKey(fromDays(s.startDay + off));
      per.set(k, (per.get(k) || 0) + 1);
      days += 1;
    }
    if (!days) put(monthKey(fromDays(s.startDay + a)), 'labour', left);
    else for (const [k, n] of per) put(k, 'labour', (left * n) / days);
  }

  // Every month from now to the last one with money in it (no gaps).
  const keys = [...rows.keys()].sort();
  const last = keys.at(-1) || cur;
  const months = [];
  let run = 0;
  for (let k = cur; k <= last; k = nextMonth(k)) {
    const r = rows.get(k) || { key: k, due: 0, orders: 0, materials: 0, labour: 0, total: 0 };
    run += r.total;
    months.push({ ...r, end: monthEnd(k), running: run });
  }
  const total = run;
  const peak = months.reduce((a, r) => (!a || r.total > a.total ? r : a), null);
  return { months, total, next3: months.slice(0, 3).reduce((a, r) => a + r.total, 0), peak, finish: s.forecastFinish };
}
