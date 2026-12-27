// Offline queue for site entries. When a change can't reach the server (no signal), entries that
// make sense to record later — site diary, measurements, labour advances, photos, deliveries (GRN), QC entries, indents —
// are kept in this phone's IndexedDB and sent in order when the connection is back.
// Anything else (approvals, settings, deletions…) needs a connection and fails as before.

const QUEUEABLE = [
  [/^\/dailyLogs(\/[\w-]+)?$/, ['POST', 'PATCH'], 'Site diary'],
  [/^\/measurements$/, ['POST'], 'Measurement'],
  [/^\/labourPayments$/, ['POST'], 'Labour advance'],
  [/^\/photos$/, ['POST'], 'Photo'],
  [/^\/purchaseOrders\/[\w-]+\/receive$/, ['POST'], 'Delivery (GRN)'],
  [/^\/tasks\/[\w-]+\/qc$/, ['POST'], 'QC entry'],
  [/^\/indents$/, ['POST'], 'Indent'],
];

/** What kind of site entry this is, if it may be queued offline; else null. */
export function queueLabel(method, path) {
  const hit = QUEUEABLE.find(([re, methods]) => re.test(path) && methods.includes(method));
  return hit ? hit[2] : null;
}

let dbp = null;
function open() {
  dbp ||= new Promise((resolve, reject) => {
    const req = indexedDB.open('pms-offline', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('queue', { keyPath: 'id', autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction('queue', mode);
    const out = fn(t.objectStore('queue'));
    t.oncomplete = () => resolve(out?.result ?? out);
    t.onerror = () => reject(t.error);
  });
}

export const enqueue = (item) => tx('readwrite', (s) => s.add({ ...item, at: new Date().toISOString(), error: null }));
export const queued = async () => {
  try {
    return (await tx('readonly', (s) => s.getAll())) || [];
  } catch {
    return [];
  }
};
export const dequeue = (id) => tx('readwrite', (s) => s.delete(id));
export const markFailed = async (id, error) => {
  const all = await queued();
  const it = all.find((x) => x.id === id);
  if (it) await tx('readwrite', (s) => s.put({ ...it, error }));
};
export const clearQueue = () => tx('readwrite', (s) => s.clear());

/**
 * Send everything waiting, oldest first. Stops at the first network failure (still offline) or when
 * the session has expired. Entries the server rejects (e.g. a diary for a date that now exists) are
 * kept with the server's message so the user can see and discard them.
 * Returns { sent, failed, waiting, signIn, lastDb }.
 */
export async function flush() {
  const out = { sent: 0, failed: 0, waiting: 0, signIn: false, lastDb: null };
  for (const it of await queued()) {
    if (it.error) {
      out.failed++;
      continue;
    }
    let res;
    // Give up on a connection that hangs; the entry stays queued and is resent with the same request id,
    // so the server won't save it twice if the first attempt did arrive.
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 60000);
    try {
      res = await fetch(`/api${it.path}`, { method: it.method, headers: { ...it.headers, 'X-Requested-With': 'pms' }, body: it.body ?? undefined, signal: ctl.signal });
    } catch {
      out.waiting = (await queued()).filter((x) => !x.error).length;
      return out; // still offline
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 401) {
      out.signIn = true;
      out.waiting = (await queued()).filter((x) => !x.error).length;
      return out;
    }
    let data = {};
    try {
      data = await res.json();
    } catch {
      /* ignore */
    }
    if (res.ok) {
      await dequeue(it.id);
      out.sent++;
      if (data.db) out.lastDb = data.db;
    } else {
      await markFailed(it.id, data.error || `Rejected by the server (${res.status}).`);
      out.failed++;
    }
  }
  return out;
}
