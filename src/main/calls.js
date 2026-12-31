// نداءات الزبائن من منيو QR («أحتاج النادل» / «الحساب»). مؤقتة في الذاكرة وتسقط بعد 15 دقيقة.
const db = require('./db');
const TTL = 15 * 60000, KINDS = ['waiter', 'bill'];
let calls = [], seq = Date.now() % 1000000;
const live = () => (calls = calls.filter((c) => Date.now() - c.at < TTL));
function create(tableId, kind) {
  const t = db.get().tables.find((x) => x.id === tableId);
  if (!t) throw new Error('الطاولة غير موجودة');
  if (!KINDS.includes(kind)) throw new Error('نداء غير صالح');
  if (!live().some((c) => c.tableId === tableId && c.kind === kind)) calls.push({ id: ++seq, tableId, kind, at: Date.now() });
  return { ok: true };
}
const list = () => live().map((c) => ({ id: c.id, kind: c.kind, tableLabel: db.get().tables.find((t) => t.id === c.tableId)?.name || '?' }));
const ack = (id) => { calls = calls.filter((c) => c.id !== Number(id)); };
module.exports = { create, list, ack };
