// Material indents (purchase requests from site), shared by the server and the browser.
//
// An indent lists items and quantities someone needs, by a date, optionally for a task and location.
// It is approved by a manager (if the project asks for that), then procurement turns it into one or more
// purchase orders, one per vendor. Each PO made from it carries `indentId`; what has been ordered and
// received against each indent line is worked out from those POs, item by item.
//
// Stored status: submitted → approved | rejected; approved → closed (short-closed); any → cancelled.
// The stage shown to people adds the purchasing progress on top of "approved".

const PLACED = ['ordered', 'partially_received', 'received'];

export const INDENT_STAGE = {
  submitted: ['warning', 'Awaiting approval', 'clock'],
  approved: ['info', 'To order', 'purchasing'],
  po_draft: ['info', 'PO drafted', 'edit'],
  part_ordered: ['info', 'Partly ordered', 'truck'],
  ordered: ['info', 'On order', 'truck'],
  received: ['good', 'Received', 'check'],
  closed: ['neutral', 'Closed', 'check'],
  rejected: ['critical', 'Sent back', 'alertCircle'],
  cancelled: ['neutral', 'Cancelled', 'x'],
};
export const OPEN_STAGES = ['submitted', 'approved', 'po_draft', 'part_ordered', 'ordered'];

const r3 = (n) => Math.round(n * 1000) / 1000;

/**
 * Lines with what is on POs (any not cancelled), placed with vendors, received and still to order;
 * the stage; and the dates of each step.
 */
export function indentProgress(ind, purchaseOrders, today = new Date().toISOString().slice(0, 10)) {
  const pos = (purchaseOrders || []).filter((p) => p.indentId === ind.id && p.status !== 'cancelled');
  const lines = ind.lines.map((l) => {
    let onPo = 0;
    let placed = 0;
    let received = 0;
    for (const p of pos) {
      for (const pl of p.lines) {
        if (pl.itemId !== l.itemId) continue;
        onPo += pl.qty;
        if (PLACED.includes(p.status)) placed += pl.qty;
        received += pl.receivedQty || 0;
      }
    }
    return { ...l, onPo: r3(onPo), placed: r3(placed), received: r3(received), toOrder: r3(Math.max(0, l.qty - onPo)), toReceive: r3(Math.max(0, l.qty - received)) };
  });
  let stage = ind.status;
  if (ind.status === 'approved') {
    if (lines.every((l) => l.received >= l.qty - 1e-9)) stage = 'received';
    else if (lines.every((l) => l.placed >= l.qty - 1e-9)) stage = 'ordered';
    else if (lines.some((l) => l.placed > 0)) stage = 'part_ordered';
    else if (lines.some((l) => l.onPo > 0)) stage = 'po_draft';
  }
  const ev = (action) => (ind.events || []).find((e) => e.action === action)?.at?.slice(0, 10) || null;
  const placedPos = pos.filter((p) => PLACED.includes(p.status));
  const receiptDates = pos.flatMap((p) => (p.receipts || []).map((g) => g.date)).sort();
  const dates = {
    raised: ind.date,
    approved: ev('approved'),
    ordered: placedPos.length ? placedPos.map((p) => p.orderDate).sort()[0] : null,
    received: stage === 'received' ? receiptDates.at(-1) || null : null,
  };
  const open = OPEN_STAGES.includes(stage);
  const late = open && ind.neededBy && ind.neededBy < today;
  // Expected deliveries that come after the date it is needed by.
  const lateDelivery = open && ind.neededBy ? placedPos.filter((p) => p.status !== 'received' && p.expectedDate > ind.neededBy) : [];
  return { lines, stage, pos, dates, open, late, lateDelivery };
}

/** Days between two ISO dates (b − a), or null. */
export const daysBetween = (a, b) => (a && b ? Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000) : null);
