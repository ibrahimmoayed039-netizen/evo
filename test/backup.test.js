// النسخ الاحتياطي والاسترجاع
const { tmp, ok, eq, throws, done } = require('./harness');
const fs = require('fs'), path = require('path');
const S = '../src/main/';
const db = require(S + 'db'), orders = require(S + 'orders'), backup = require(S + 'backup');
const dbFile = path.join(tmp, 'orders.db');
db.init(); orders.init(dbFile);
const add = (n) => orders.raw().prepare("INSERT INTO orders(number,status,type,lines,vat_rate,subtotal_cents,discount_cents,vat_cents,total_cents,created_at) VALUES(?,'open','takeaway','[]',0,0,0,0,0,'x')").run(n);
const count = () => orders.raw().prepare('SELECT COUNT(*) AS n FROM orders').get().n;
const files = (d, k = 'auto') => fs.readdirSync(d).filter((f) => f.startsWith(k)).map((f) => path.join(d, f));

add(1); db.get().settings.restaurant = 'قبل'; db.save();
const usb = path.join(tmp, 'usb'); fs.mkdirSync(usb); backup.setDir(usb);
ok(backup.run('shift').ok, 'نسخ');
eq(files(usb).length, 1, 'نسخة في الفلاشة'); eq(files(path.join(tmp, 'backups')).length, 1, 'نسخة محلية');
const file = files(usb)[0];
eq(backup.read(file).orders, 1, 'قراءة النسخة');
ok(backup.run('daily').skipped, 'اليومية لا تتكرر');

add(2); db.get().settings.restaurant = 'بعد'; db.save();
backup.restore(file); db.init(); orders.init(dbFile);
eq(count(), 1, 'رجعت الطلبات'); eq(db.get().settings.restaurant, 'قبل', 'رجعت الإعدادات');
eq(backup.info().dir, usb, 'المجلد باقٍ');
eq(files(path.join(tmp, 'backups'), 'before-restore').length, 1, 'نسخة أمان قبل الاسترجاع');

const bad = path.join(tmp, 'bad.posbak'); fs.writeFileSync(bad, fs.readFileSync(file).subarray(0, 50));
throws(() => backup.restore(bad), /تالف/, 'ملف تالف'); eq(count(), 1, 'لم تُمس البيانات');

fs.rmSync(usb, { recursive: true });
const r = backup.run('manual'); ok(!r.ok && r.error.includes(usb), 'فلاشة مفصولة تُبلّغ'); ok(!fs.existsSync(usb), 'لا يُنشأ المجلد');
done();
