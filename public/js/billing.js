// Subcontract running-account (RA) bills from the measurement book. Shared by server and browser.
//
// A bill takes every unbilled measurement up to a date, values it at the BOQ rates (gross), adds
// GST if the subcontractor is GST-registered, and deducts:
//   TDS        — on the gross before GST. Rate: individual/HUF, others, or no PAN (Admin → Project).
//                Not deducted while this bill is within the single-bill limit AND the financial-year
//                total stays within the yearly limit; once the yearly limit is crossed, TDS is also
//                caught up on that year's earlier bills that had none.
//   Retention  — a % of gross held back until the defects period ends.
//   Advance    — mobilisation advance recovered as a % of each bill's gross, until it is all back.
//   Other      — debit notes, material issued to the subcontractor, etc.
// All rates and limits are settings, not fixed here: check them against the current rules.

export const DEFAULT_BILLING = {
  tdsIndividual: 1, // % — individual / HUF contractor
  tdsOther: 2, // % — firm, company, others
  tdsNoPan: 20, // % — no valid PAN
  tdsSingle: 30000, // ₹ — single bill limit
  tdsYear: 100000, // ₹ — financial-year limit per contractor
  retentionPct: 5, // % default for new subcontracts
  advanceRecoveryPct: 10, // % of gross recovered per bill, default
};
export const billingSettings = (project) => ({ ...DEFAULT_BILLING, ...(project?.billing || {}) });

const r2 = (n) => Math.round(n * 100) / 100;
const r3 = (n) => Math.round(n * 1000) / 1000;

export const PAN_RE = /^[A-Z]{5}\d{4}[A-Z]$/;
/** PAN's 4th letter: P = individual, H = HUF (both at the individual rate). */
export const panIsIndividual = (pan) => /^[A-Z]{3}[PH]/.test(pan || '');

/** Measurement-book quantity: nos × L × B × D (blank dimensions count as 1); negative for deductions. */
export function mbQty(m) {
  const dims = [m.nos, m.length, m.breadth, m.depth].filter((x) => x !== '' && x != null).map(Number);
  const q = dims.length ? dims.reduce((a, b) => a * b, 1) : 0;
  return r3(m.deduct ? -q : q);
}

/** Indian financial year (April–March) a date falls in, as its start date. */
export const fyStart = (iso) => {
  const [y, m] = iso.split('-').map(Number);
  return `${m >= 4 ? y : y - 1}-04-01`;
};

export function tdsRateFor(sc, settings) {
  if (!sc.pan) return settings.tdsNoPan;
  return panIsIndividual(sc.pan) || sc.entityType === 'individual' ? settings.tdsIndividual : settings.tdsOther;
}

/** Where each BOQ item stands: contract qty, billed so far, unbilled measured, balance. */
export function boqStatus(sc, measurements) {
  return sc.boq.map((b) => {
    const ms = measurements.filter((m) => m.subcontractId === sc.id && m.boqCode === b.code);
    const billed = r3(ms.filter((m) => m.raBillId).reduce((a, m) => a + m.qty, 0));
    const unbilled = r3(ms.filter((m) => !m.raBillId).reduce((a, m) => a + m.qty, 0));
    return { ...b, billed, unbilled, measured: r3(billed + unbilled), balance: r3(b.qty - billed - unbilled) };
  });
}

/** Works out an RA bill without saving it. other: [{ label, amount }]. */
export function prepareBill(sc, measurements, bills, project, upTo, other = []) {
  const set = billingSettings(project);
  const mine = bills.filter((b) => b.subcontractId === sc.id);
  const take = measurements.filter((m) => m.subcontractId === sc.id && !m.raBillId && m.date <= upTo);
  const status = boqStatus(sc, measurements);
  const items = sc.boq
    .map((b) => {
      const qty = r3(take.filter((m) => m.boqCode === b.code).reduce((a, m) => a + m.qty, 0));
      const st = status.find((x) => x.code === b.code);
      return { code: b.code, description: b.description, unit: b.unit, rate: b.rate, contractQty: b.qty, prevQty: st.billed, qty, uptoQty: r3(st.billed + qty), amount: r2(qty * b.rate), overContract: st.billed + qty > b.qty + 1e-9 };
    })
    .filter((x) => x.qty !== 0);
  const gross = r2(items.reduce((a, x) => a + x.amount, 0));
  const gst = sc.gstin && sc.gstPct ? r2((gross * sc.gstPct) / 100) : 0;

  // TDS with the single-bill and yearly limits (and catch-up when the yearly limit is first crossed).
  const fy = fyStart(upTo);
  const fyBills = mine.filter((b) => fyStart(b.upTo) === fy);
  const fyGrossBefore = fyBills.reduce((a, b) => a + b.gross, 0);
  const untaxedBefore = fyBills.filter((b) => !b.tds).reduce((a, b) => a + b.gross, 0);
  const tdsRate = tdsRateFor(sc, set);
  const withinLimits = gross <= set.tdsSingle && fyGrossBefore + gross <= set.tdsYear;
  const tdsBase = withinLimits || gross <= 0 ? 0 : r2(gross + untaxedBefore);
  const tds = r2((tdsBase * tdsRate) / 100);

  const retention = r2((Math.max(0, gross) * (sc.retentionPct || 0)) / 100);
  const advanceRecovered = mine.reduce((a, b) => a + (b.advanceRecovery || 0), 0);
  const advanceLeft = r2(Math.max(0, (sc.advance || 0) - advanceRecovered));
  const advanceRecovery = r2(Math.min(advanceLeft, (Math.max(0, gross) * (sc.advanceRecoveryPct || 0)) / 100));
  const others = other.filter((o) => o && Number(o.amount)).map((o) => ({ label: String(o.label || 'Deduction'), amount: r2(Number(o.amount)) }));
  const otherTotal = r2(others.reduce((a, o) => a + o.amount, 0));
  const net = r2(gross + gst - tds - retention - advanceRecovery - otherTotal);
  return {
    upTo,
    items,
    measurementIds: take.map((m) => m.id),
    gross,
    gstPct: gst ? sc.gstPct : 0,
    gst,
    tdsRate,
    tdsBase,
    tds,
    tdsNote: withinLimits ? `No TDS: within ₹${set.tdsSingle} per bill and ₹${set.tdsYear} a year` : untaxedBefore ? `Includes catch-up on ₹${r2(untaxedBefore)} billed earlier this year without TDS` : '',
    retentionPct: sc.retentionPct || 0,
    retention,
    advanceRecovery,
    advanceLeftAfter: r2(advanceLeft - advanceRecovery),
    other: others,
    otherTotal,
    net,
    cumulativeGross: r2(mine.reduce((a, b) => a + b.gross, 0) + gross),
    retentionHeld: r2(mine.reduce((a, b) => a + b.retention, 0) + retention),
  };
}
