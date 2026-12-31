// المصروفات العامة وصافي الربح. المبالغ بالسنت (×100) مثل بقية البرنامج.
// صافي الربح (أساس نقدي) = صافي الإيراد بلا ضريبة − المصروفات العامة − مصروفات الدرج (اختياري).
// تكلفة المكوّنات من الوصفات لا تُطرح هنا، لأن المشتريات تُسجَّل مصروفاً فتجنّباً للحساب مرتين.
const orders = require('./orders');
const auth = require('./auth');
const cur = require('./currency');
const reports = require('./reports');

const CATEGORIES = ['إيجار', 'رواتب', 'مشتريات', 'كهرباء وماء', 'صيانة', 'أخرى'];
const sqlite = () => orders.raw();

function init() {
  // الحذف ناعم (deleted_at) ليبقى أثر كل مبلغ للمراجعة
  sqlite().exec(`
    CREATE TABLE IF NOT EXISTS expenses(
      id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, category TEXT NOT NULL,
      amount_cents INTEGER NOT NULL, note TEXT, created_at TEXT NOT NULL, user_name TEXT, deleted_at TEXT);
    CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(date);
    CREATE TABLE IF NOT EXISTS expense_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  // التسجيل التلقائي يبدأ من أول تشغيل لهذه النسخة، حتى لا يتكرر ما سُجّل يدوياً قبلها
  sqlite().prepare("INSERT OR IGNORE INTO expense_meta(key,value) VALUES('auto_from',?)").run(new Date().toISOString());
  // حركة درج سدّدت مشتريات أو أجوراً محسوبة تلقائياً
  if (!sqlite().prepare('PRAGMA table_info(cash_moves)').all().some((c) => c.name === 'is_settle')) sqlite().exec('ALTER TABLE cash_moves ADD COLUMN is_settle INTEGER NOT NULL DEFAULT 0');
}

function add({ date, category, amount, note } = {}) {
  reports.range(date, date); // يرمي «تاريخ غير صالح»
  if (!CATEGORIES.includes(category)) throw new Error('اختر نوع المصروف');
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0 || n > 1e10) throw new Error('مبلغ غير صالح');
  const c = cur.quant(Math.round(n * 100));
  if (c <= 0) throw new Error('مبلغ غير صالح');
  const text = String(note ?? '').trim().slice(0, 200);
  sqlite().prepare('INSERT INTO expenses(date,category,amount_cents,note,created_at,user_name) VALUES(?,?,?,?,?,?)')
    .run(date, category, c, text, new Date().toISOString(), auth.current()?.name || null);
  auth.audit('expense_add', `${category}: ${cur.plain(c)} (${date}) ${text}`.trim());
}

function remove(id) {
  const r = sqlite().prepare('SELECT * FROM expenses WHERE id=? AND deleted_at IS NULL').get(id);
  if (!r) throw new Error('المصروف غير موجود');
  sqlite().prepare('UPDATE expenses SET deleted_at=? WHERE id=?').run(new Date().toISOString(), id);
  auth.audit('expense_delete', `${r.category}: ${cur.plain(r.amount_cents)} (${r.date})`);
}

// تصنيف حركة خروج سابقة: expense | owner | settle (لا يغيّر المتوقع في الدرج)
const KINDS = { expense: 'مصروف', owner: 'سحب المالك', settle: 'تسديد مشتريات/أجور' };
function setMoveKind(id, kind) {
  if (!Object.hasOwn(KINDS, kind)) throw new Error('تصنيف غير صالح');
  const m = sqlite().prepare("SELECT * FROM cash_moves WHERE id=? AND type='out'").get(id);
  if (!m) throw new Error('الحركة غير موجودة');
  if (sqlite().prepare('SELECT 1 FROM supplier_payments WHERE move_id=?').get(id)) throw new Error('هذه دفعة مورّد؛ عدّلها من المخزون ← المورّدون');
  sqlite().prepare('UPDATE cash_moves SET is_owner=?, is_settle=? WHERE id=?').run(kind === 'owner' ? 1 : 0, kind === 'settle' ? 1 : 0, id);
  auth.audit('drawer_reclassify', `${cur.plain(m.amount_cents)} — ${m.reason}: ${KINDS[kind]}`);
}

// دفعات المورّدين وأجور السائقين: تُحسب من مصدرها مباشرة (بلا نسخ)، فلا تتكرر ولا تتأخر
function autoRows(a, b) {
  const since = sqlite().prepare("SELECT value FROM expense_meta WHERE key='auto_from'").get().value;
  const start = a > since ? a : since;
  const po = sqlite().prepare('SELECT supplier, amount_cents AS amountCents, paid_at AS at, note, user_name AS userName FROM supplier_payments WHERE deleted_at IS NULL AND paid_at>=? AND paid_at<?').all(start, b)
    .map((p) => ({ at: p.at, category: 'مشتريات', amountCents: p.amountCents, note: [p.supplier || 'بدون مورّد', p.note].filter(Boolean).join(' — '), userName: p.userName }));
  const wages = sqlite().prepare(`SELECT number, driver_name AS driver, driver_wage_cents AS cents, delivered_at AS at FROM orders
    WHERE type='delivery' AND status!='void' AND delivery_status='delivered' AND driver_wage_cents>0 AND delivered_at>=? AND delivered_at<?`).all(start, b)
    .map((o) => ({ at: o.at, category: 'رواتب', amountCents: cur.quant(o.cents), note: `أجر ${o.driver || 'سائق'} — طلب #${o.number}`, userName: null }));
  return { since, rows: [...po, ...wages].filter((x) => x.amountCents > 0).map((x) => ({ ...x, id: null, auto: true, date: reports.ymd(new Date(x.at)) })) };
}

function summary({ from, to, includeDrawer = true } = {}) {
  const [a, b] = reports.range(from, to); // a,b: حدود الفترة بصيغة ISO لحركات الدرج
  const manual = sqlite().prepare('SELECT id, date, category, amount_cents AS amountCents, note, user_name AS userName FROM expenses WHERE deleted_at IS NULL AND date>=? AND date<=? ORDER BY date DESC, id DESC').all(from, to);
  const auto = autoRows(a, b);
  const rows = [...manual, ...auto.rows].sort((x, y) => y.date.localeCompare(x.date));
  // كل ما خرج من الدرج؛ سحوبات المالك (is_owner) تُعرض لكنها ليست مصروفاً
  const moves = sqlite().prepare("SELECT id, reason, amount_cents AS amountCents, created_at AS createdAt, user_name AS userName, is_owner AS isOwner, is_settle AS isSettle FROM cash_moves WHERE type='out' AND created_at>=? AND created_at<? ORDER BY id DESC").all(a, b);
  const drawer = moves.filter((m) => !m.isOwner && !m.isSettle);
  const total = (list) => list.reduce((s, x) => s + x.amountCents, 0);
  const generalCents = total(rows), drawerCents = total(drawer);
  const revenueCents = reports.sales({ from, to }).revenueExVatCents;
  return {
    from, to, rows, moves, autoSince: auto.since, revenueCents, generalCents, drawerCents, ownerDrawCents: total(moves.filter((m) => m.isOwner)),
    netProfitCents: revenueCents - generalCents - (includeDrawer ? drawerCents : 0),
    byCategory: CATEGORIES.map((name) => ({ name, totalCents: total(rows.filter((r) => r.category === name)) })).filter((x) => x.totalCents),
  };
}

module.exports = { CATEGORIES, init, add, remove, setMoveKind, summary };
