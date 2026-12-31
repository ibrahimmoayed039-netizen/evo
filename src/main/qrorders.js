// طلبات الزبون من منيو QR: تبقى «بانتظار الموافقة» ولا تصير طلباً إلا بموافقة الكاشير. الأسعار تُحسب دائماً في الخادم.
const crypto = require('crypto');
const db = require('./db');
const auth = require('./auth');
const orders = require('./orders');

const TTL = 30 * 60000; // الطلب غير المعالج يسقط بعد نصف ساعة
let readyFor = null;
function sql() {
  const s = orders.raw();
  if (readyFor !== s) {
    s.exec(`CREATE TABLE IF NOT EXISTS qr_requests(id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL UNIQUE, table_id TEXT NOT NULL,
      lines TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', order_id INTEGER, created_at TEXT NOT NULL, handled_by TEXT)`);
    readyFor = s;
  }
  return s;
}
const expire = () => sql().prepare("UPDATE qr_requests SET status='expired' WHERE status='pending' AND created_at<?").run(new Date(Date.now() - TTL).toISOString());
const table = (id) => db.get().tables.find((t) => t.id === id);
const clean = (v) => String(v ?? '').trim().slice(0, 100);

function create(tableId, body) {
  if (!table(tableId)) throw new Error('الطاولة غير موجودة');
  const raw = body?.lines;
  if (!Array.isArray(raw) || !raw.length || raw.length > 20) throw new Error('الطلب فارغ أو كبير جداً');
  const lines = raw.map((l) => {
    const qty = Number(l?.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 20) throw new Error('كمية غير صالحة');
    const mods = Array.isArray(l.mods) ? l.mods.slice(0, 30).map((m) => ({ g: String(m?.g), o: Number(m?.o) })) : [];
    return { itemId: String(l.itemId), ...(l.variantId ? { variantId: String(l.variantId) } : {}), qty, mods, note: clean(l.note) };
  });
  orders.quote({ type: 'dine_in', tableId, lines }); // يرفض النافد والخيارات الناقصة
  expire();
  const count = (q, ...a) => sql().prepare(q).get(...a).n;
  if (count("SELECT COUNT(*) AS n FROM qr_requests WHERE status='pending' AND table_id=?", tableId) >= 3 || count("SELECT COUNT(*) AS n FROM qr_requests WHERE status='pending'") >= 40)
    throw new Error('توجد طلبات بانتظار الموافقة، انتظر قليلاً');
  const token = crypto.randomBytes(16).toString('hex');
  sql().prepare('INSERT INTO qr_requests(token,table_id,lines,note,created_at) VALUES(?,?,?,?,?)').run(token, tableId, JSON.stringify(lines), clean(body.note), new Date().toISOString());
  return { token };
}
function status(token) {
  expire();
  return { status: sql().prepare('SELECT status FROM qr_requests WHERE token=?').get(String(token))?.status || 'unknown' };
}
function pending() {
  expire();
  return sql().prepare("SELECT * FROM qr_requests WHERE status='pending' ORDER BY id").all().map((r) => {
    const lines = JSON.parse(r.lines), base = { id: r.id, tableId: r.table_id, table: table(r.table_id)?.name || '?', note: r.note, createdAt: r.created_at };
    try { const q = orders.quote({ type: 'dine_in', tableId: r.table_id, lines }); return { ...base, lines: q.lines, totalCents: q.totalCents }; }
    catch (e) { return { ...base, lines: [], totalCents: 0, error: e.message }; }
  });
}
function mine(id) {
  expire();
  const r = sql().prepare("SELECT * FROM qr_requests WHERE id=? AND status='pending'").get(id);
  if (!r) throw new Error('الطلب عولج أو انتهت مدته');
  return r;
}
const close = (id, st, orderId = null) => sql().prepare('UPDATE qr_requests SET status=?, order_id=?, handled_by=? WHERE id=?').run(st, orderId, auth.current()?.name || null, id);
function approve(id) {
  const r = mine(id);
  const o = orders.save(orders.mergeIntoOpen({ type: 'dine_in', tableId: r.table_id, lines: JSON.parse(r.lines), note: r.note }));
  close(r.id, 'approved', o.id);
  auth.audit('qr_order_approve', `#${o.number} — طاولة ${o.table}`);
  return o;
}
function reject(id) {
  const r = mine(id);
  close(r.id, 'rejected');
  auth.audit('qr_order_reject', `طاولة ${table(r.table_id)?.name || '?'}`);
}

module.exports = { create, status, pending, approve, reject };
