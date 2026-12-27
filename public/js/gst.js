// GST rules shared by the server and the browser (pure functions, no DOM).
//
// Rates live on each inventory item (editable), and are copied onto a PO line when the order
// is drafted, so later rate changes don't rewrite old orders. A vendor without a GSTIN is
// treated as unregistered (no GST charged). Same state as the site → CGST + SGST, half each;
// a different state → IGST.

// GST state codes (first two digits of a GSTIN).
export const GST_STATES = [
  ['01', 'Jammu & Kashmir'], ['02', 'Himachal Pradesh'], ['03', 'Punjab'], ['04', 'Chandigarh'], ['05', 'Uttarakhand'],
  ['06', 'Haryana'], ['07', 'Delhi'], ['08', 'Rajasthan'], ['09', 'Uttar Pradesh'], ['10', 'Bihar'], ['11', 'Sikkim'],
  ['12', 'Arunachal Pradesh'], ['13', 'Nagaland'], ['14', 'Manipur'], ['15', 'Mizoram'], ['16', 'Tripura'],
  ['17', 'Meghalaya'], ['18', 'Assam'], ['19', 'West Bengal'], ['20', 'Jharkhand'], ['21', 'Odisha'],
  ['22', 'Chhattisgarh'], ['23', 'Madhya Pradesh'], ['24', 'Gujarat'], ['26', 'Dadra & Nagar Haveli and Daman & Diu'],
  ['27', 'Maharashtra'], ['29', 'Karnataka'], ['30', 'Goa'], ['31', 'Lakshadweep'], ['32', 'Kerala'],
  ['33', 'Tamil Nadu'], ['34', 'Puducherry'], ['35', 'Andaman & Nicobar Islands'], ['36', 'Telangana'],
  ['37', 'Andhra Pradesh'], ['38', 'Ladakh'],
];
export const gstStateName = (code) => GST_STATES.find(([c]) => c === code)?.[1] || '';

// 15 characters: state code, PAN (5 letters, 4 digits, letter), entity number, 'Z', check character.
export const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const r2 = (n) => Math.round(n * 100) / 100;

/** Tax on one quantity of a PO line, given whether the vendor is registered / inter-state. */
function lineTax(amount, rate, tax) {
  if (!tax.registered || !rate) return 0;
  return amount * (rate / 100);
}

/** How GST applies between this vendor and the site. */
export function gstContext(vendor, project) {
  const gstin = vendor?.gstin || '';
  const registered = !!gstin;
  const vendorState = registered ? gstin.slice(0, 2) : '';
  const interstate = registered && !!project?.gstState && vendorState !== project.gstState;
  return { registered, vendorState, interstate };
}

/** Totals for a PO: taxable value, CGST/SGST or IGST, and total payable. `field` = 'qty' or 'receivedQty'. */
export function poTax(po, vendor, project, field = 'qty') {
  const ctx = gstContext(vendor, project);
  let taxable = 0;
  let gst = 0;
  for (const l of po.lines) {
    const amount = (l[field] || 0) * (l.unitPrice || 0);
    taxable += amount;
    gst += lineTax(amount, l.gstRate ?? 0, ctx);
  }
  taxable = r2(taxable);
  gst = r2(gst);
  const half = r2(gst / 2);
  return {
    ...ctx,
    taxable,
    gst,
    igst: ctx.interstate ? gst : 0,
    cgst: ctx.interstate ? 0 : half,
    sgst: ctx.interstate ? 0 : r2(gst - half),
    total: r2(taxable + gst),
  };
}

/** Landed unit cost for stock valuation: GST is added when it can't be claimed back. */
export function landedUnitCost(line, vendor, project) {
  const ctx = gstContext(vendor, project);
  if (project?.gstInCost === false || !ctx.registered) return line.unitPrice;
  return r2(line.unitPrice * (1 + (line.gstRate ?? 0) / 100));
}
