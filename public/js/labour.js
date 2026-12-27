// Labour-contractor ledger maths, shared by the server and the browser (pure functions, no DOM).
//
// Earnings come from the site diary: headcount × the day rate each line was logged at.
// Advances (kharchi) are paid during the week. A settlement closes a period: everything earned
// since the last settlement, minus every advance not yet deducted, is the net paid. If the
// advances were more than the earnings, the difference is carried forward as a new advance.

const r2 = (n) => Math.round(n * 100) / 100;
const nextDay = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

/** Diary earnings for one contractor between two dates (inclusive). */
export function earnedBetween(logs, contractorId, from, to) {
  let amount = 0;
  let mandays = 0;
  for (const l of logs) {
    if ((from && l.date < from) || (to && l.date > to)) continue;
    for (const h of l.headcount || []) {
      if (h.contractorId !== contractorId) continue;
      amount += h.count * h.rate;
      mandays += h.count;
    }
  }
  return { amount: r2(amount), mandays };
}

/** Last date already covered by a settlement for this contractor ('' if none). */
export function settledThrough(payments, contractorId) {
  return payments.filter((p) => p.contractorId === contractorId && p.type === 'settlement').reduce((a, p) => (p.periodTo > a ? p.periodTo : a), '');
}

/** Where a contractor stands up to `to`: unsettled earnings, undeducted advances, net due. */
export function ledgerPosition(logs, payments, contractorId, to) {
  const through = settledThrough(payments, contractorId);
  const from = through ? nextDay(through) : '';
  const earned = earnedBetween(logs, contractorId, from, to);
  const advances = payments.filter((p) => p.contractorId === contractorId && p.type === 'advance' && !p.settlementId && (!to || p.date <= to));
  const advanceTotal = r2(advances.reduce((a, p) => a + p.amount, 0));
  const net = r2(earned.amount - advanceTotal);
  return { through, from, to, earned: earned.amount, mandays: earned.mandays, advances, advanceTotal, net };
}
