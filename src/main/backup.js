// النسخ الاحتياطي: ملف واحد مضغوط (.posbak) فيه data.json ولقطة متسقة من orders.db.
// تُكتب نسخة داخل الجهاز دائماً، ونسخة في المجلد المختار (فلاشة) إن وُجد.
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { app } = require('electron');
const db = require('./db');
const orders = require('./orders');
const auth = require('./auth');
const { ymd } = require('./reports');

const APP = 'restaurant-pos', EXT = '.posbak', KEEP = { auto: 60, 'before-restore': 5 };
const userDir = () => app.getPath('userData');
const localDir = () => path.join(userDir(), 'backups');
const stateFile = () => path.join(userDir(), 'backup.json'); // خارج data.json حتى لا يغيّره الاسترجاع
const hash = (b) => crypto.createHash('sha256').update(b).digest('hex');
const state = () => { try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return {}; } };
function writeSafe(file, buf) {
  const tmp = file + '.tmp', fd = fs.openSync(tmp, 'w');
  try { fs.writeFileSync(fd, buf); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } // حتى لا تبقى في ذاكرة الفلاشة فقط
  fs.renameSync(tmp, file);
}
const saveState = (patch) => writeSafe(stateFile(), JSON.stringify({ ...state(), ...patch }));
function withTemp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'posbak-'));
  try { return fn(path.join(dir, 'orders.db')); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function pack() {
  const sqlite = withTemp((f) => { orders.raw().exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`); return fs.readFileSync(f); });
  const data = Buffer.from(JSON.stringify(db.get()));
  return zlib.gzipSync(JSON.stringify({
    app: APP, format: 1, createdAt: new Date().toISOString(),
    data: data.toString('base64'), dataHash: hash(data), db: sqlite.toString('base64'), dbHash: hash(sqlite),
  }));
}

function put(dir, kind, buf) {
  const file = path.join(dir, `${kind}-${new Date().toISOString().replace(/[:.]/g, '-')}${EXT}`);
  writeSafe(file, buf);
  // حذف الأقدم من نفس النوع فقط
  const same = fs.readdirSync(dir).filter((f) => f.startsWith(kind + '-20') && f.endsWith(EXT)).sort();
  for (const f of same.slice(0, -KEEP[kind])) { try { fs.unlinkSync(path.join(dir, f)); } catch {} }
  return file;
}

// reason: daily | shift | manual. اليومية لا تعيد كتابة وجهة نجحت اليوم (تعيد المحاولة للفلاشة الغائبة فقط)
function run(reason) {
  const s = state(), today = ymd(new Date()), days = { ...s.days }, errors = [];
  const targets = [['local', localDir()], ['external', s.dir]].filter(([k, dir]) => dir && !(reason === 'daily' && days[k] === today));
  if (!targets.length) return { ok: true, skipped: true };
  try {
    const buf = pack();
    for (const [k, dir] of targets) {
      try {
        if (k === 'local') fs.mkdirSync(dir, { recursive: true }); // المجلد المختار لا يُنشأ: غيابه يعني أن الفلاشة مفصولة
        put(dir, 'auto', buf); days[k] = today;
      } catch (e) { errors.push(`${k === 'local' ? 'داخل الجهاز' : dir}: ${e.message}`); }
    }
  } catch (e) { errors.push(e.message); }
  const error = errors.join(' | ');
  if (error && error !== s.error) auth.audit('backup_error', error);
  saveState({ days, error, ...(error ? {} : { lastAt: new Date().toISOString() }) });
  return { ok: !error, error, external: !!s.dir };
}

function read(file) {
  let b, data, sqlite;
  try {
    b = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)));
    data = Buffer.from(b.data, 'base64'); sqlite = Buffer.from(b.db, 'base64');
    if (b.app !== APP || b.format !== 1 || hash(data) !== b.dataHash || hash(sqlite) !== b.dbHash) throw new Error();
    JSON.parse(data);
    const count = withTemp((f) => {
      fs.writeFileSync(f, sqlite);
      const Database = require('better-sqlite3'), sql = new Database(f);
      try {
        if (sql.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error();
        return sql.prepare('SELECT COUNT(*) AS n FROM orders').get().n;
      } finally { sql.close(); }
    });
    return { data, sqlite, createdAt: b.createdAt, orders: count };
  } catch { throw new Error('الملف تالف أو ليس نسخة احتياطية لهذا البرنامج'); }
}

// يستبدل البيانات الحالية. يجب إعادة تشغيل البرنامج بعده مباشرة.
function restore(file) {
  const b = read(file), dbFile = path.join(userDir(), 'orders.db'), dataFile = path.join(userDir(), 'data.json');
  fs.mkdirSync(localDir(), { recursive: true });
  put(localDir(), 'before-restore', pack()); // إن فشلت لا نلمس البيانات
  writeSafe(dataFile + '.new', b.data); writeSafe(dbFile + '.new', b.sqlite);
  orders.close();
  for (const x of ['-wal', '-shm']) fs.rmSync(dbFile + x, { force: true });
  fs.renameSync(dbFile + '.new', dbFile); fs.renameSync(dataFile + '.new', dataFile);
}

function setDir(dir) {
  if (dir) { const probe = path.join(dir, '.pos-write-test'); fs.writeFileSync(probe, ''); fs.unlinkSync(probe); }
  const days = { ...state().days }; delete days.external;
  saveState({ dir: dir || null, days, error: '' });
  auth.audit('settings', `مجلد النسخ الاحتياطي: ${dir || 'بلا'}`);
}
const info = () => { const s = state(); return { dir: s.dir || '', lastAt: s.lastAt || null, error: s.error || '', localDir: localDir() }; };

module.exports = { run, read, restore, setDir, info, EXT };
