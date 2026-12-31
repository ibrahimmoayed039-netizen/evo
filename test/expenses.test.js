// المصروفات وصافي الربح (منطق خلفي بلا Electron)
const { ok, eq, throws, done } = require('./harness');
const S = '../src/main/';
const db = require(S + 'db'), auth = require(S + 'auth'), menu = require(S + 'menu'), orders = require(S + 'orders'), shifts = require(S + 'shifts'), ex = require(S + 'expenses'), { can } = require(S + 'permissions'), { ymd } = require(S + 'reports');
const inv = require(S + 'inventory'), delivery = require(S + 'delivery');
db.init(); orders.init(':memory:'); inv.init(); if (delivery.init) delivery.init(); shifts.init(); ex.init();
auth.setupOwner('المالك', '1234'); auth.login(db.get().users[0].id, '1234');
menu.saveCategory({ name: 'وجبات' });
menu.saveItem({ categoryId: db.get().categories[0].id, name: 'قوزي', price: 20000 });
shifts.open(0);
const o = orders.save({ type: 'takeaway', lines: [{ itemId: db.get().items[0].id, qty: 3 }] });
orders.pay(o.id, [{ method: 'cash', amount: 60000 }]);
shifts.addMove('out', 5000, 'ثلج');

const today = ymd(new Date()), f = { from: today, to: today };
ex.add({ date: today, category: 'إيجار', amount: 25000 });
ex.add({ date: today, category: 'رواتب', amount: 10000, note: 'يومية' });
ex.add({ date: '2020-01-01', category: 'أخرى', amount: 999 }); // خارج الفترة
let r = ex.summary(f);
eq(r.revenueCents, 6000000, 'الإيراد'); eq(r.generalCents, 3500000, 'العامة'); eq(r.drawerCents, 500000, 'الدرج');
eq(r.netProfitCents, 2000000, 'الصافي مع الدرج'); eq(ex.summary({ ...f, includeDrawer: false }).netProfitCents, 2500000, 'الصافي بلا الدرج');
eq(r.rows.length, 2, 'صفّا الفترة'); eq(r.byCategory.length, 2, 'تصنيفان');
ex.remove(r.rows[0].id); eq(ex.summary(f).generalCents, 2500000, 'المحذوف لا يُحسب');
throws(() => ex.remove(r.rows[0].id), /غير موجود/, 'حذف مكرر');
throws(() => ex.add({ date: today, category: 'x', amount: 5 }), /نوع/, 'نوع مجهول');
throws(() => ex.add({ date: today, category: 'أخرى', amount: -5 }), /مبلغ/, 'مبلغ سالب');
throws(() => ex.add({ date: '2026-02-30', category: 'أخرى', amount: 5 }), /تاريخ/, 'تاريخ غير صالح');
ex.add({ date: today, category: 'مشتريات', amount: 90000 }); ok(ex.summary(f).netProfitCents < 0, 'خسارة');
ok(can('owner', 'expenses') && can('accountant', 'expenses') && !can('cashier', 'expenses'), 'الصلاحيات');
// سحب المالك: ينقص الدرج ولا ينقص الربح
const before = ex.summary(f), cash = shifts.summary(1).expectedCents;
shifts.addMove('draw', 7000, 'للمالك');
let s = ex.summary(f);
eq(s.netProfitCents, before.netProfitCents, 'السحب لا ينقص الربح'); eq(s.ownerDrawCents, 700000, 'مجموع السحب');
eq(shifts.summary(1).expectedCents, cash - 700000, 'السحب ينقص الدرج');
const ice = s.moves.find((m) => m.reason === 'ثلج');
ex.setMoveKind(ice.id, 'owner'); eq(ex.summary(f).netProfitCents, before.netProfitCents + 500000, 'تصحيح مصروف سابق إلى سحب');
ex.setMoveKind(ice.id, 'expense'); eq(ex.summary(f).netProfitCents, before.netProfitCents, 'إرجاعه مصروفاً');
throws(() => ex.setMoveKind(999, 'owner'), /غير موجودة/, 'حركة مجهولة');
// تسديد من الدرج لمبلغ محسوب تلقائياً لا يُعدّ مصروفاً ثانياً
ex.setMoveKind(ice.id, 'settle'); eq(ex.summary(f).drawerCents, 0, 'التسديد خارج مصروفات الدرج');
// استلام المشتريات وأجور السائقين يدخلان تلقائياً
const before2 = ex.summary(f);
const ing = inv.save({ name: 'رز', unit: Object.keys(inv.list().units)[0], unitCost: 1000 });
const po = inv.poSave({ supplier: 'المورد', lines: [{ ingredientId: ing.id, qty: 5 }] });
const poId = po.id;
eq(ex.summary(f).generalCents, before2.generalCents, 'أمر غير مستلَم لا يُحسب');
inv.poReceive(poId);
eq(ex.summary(f).generalCents, before2.generalCents + 500000, 'المستلَم يُحسب مرة');
const drv = delivery.saveDriver({ name: 'حيدر', wageMode: 'fixed', wage: 3000 });
const d = orders.save({ type: 'delivery', customer: { name: 'علي', phone: '07701234567', address: 'الكرادة' }, lines: [{ itemId: db.get().items[0].id, qty: 1 }] });
delivery.assign(d.id, drv.id); delivery.setStatus(d.id, 'on_the_way'); delivery.setStatus(d.id, 'delivered');
const s2 = ex.summary(f);
eq(s2.generalCents, before2.generalCents + 800000, 'أجر السائق يُحسب');
eq(s2.rows.filter((x) => x.auto).length, 2, 'صفّان تلقائيان');
done();
