// التحضيرات المسبقة
const { eq, ok, throws, done } = require('./harness');
const S = '../src/main/';
const db = require(S + 'db'), auth = require(S + 'auth'), orders = require(S + 'orders'), shifts = require(S + 'shifts'), inv = require(S + 'inventory');
db.init(); orders.init(':memory:'); shifts.init(); inv.init();
auth.setupOwner('المالك', '1234'); auth.login(db.get().users[0].id, '1234');
const unit = Object.keys(inv.list().units)[0];
const flour = inv.save({ name: 'طحين', unit, qty: 100, unitCost: 2 }), dough = inv.save({ name: 'عجينة', unit });
const get = (id) => inv.list().ingredients.find((i) => i.id === id);
throws(() => inv.prepProduce(dough.id, 1), /وصفة/, 'بلا وصفة');
inv.prepSave(dough.id, 10, [{ ingredientId: flour.id, qty: 6 }]);
throws(() => inv.prepSave(flour.id, 1, [{ ingredientId: dough.id, qty: 1 }]), /نفسه/, 'لا حلقات');
inv.prepProduce(dough.id, 20);
eq(get(flour.id).qty, 88, 'خصم المكوّن'); eq(get(dough.id).qty, 20, 'إضافة التحضير'); eq(get(dough.id).unitCostCents, 120, 'تكلفة الوحدة');
throws(() => inv.remove(flour.id), /مستخدم/, 'لا يُحذف مكوّن داخل تحضير');
ok(get(dough.id).prepYield === 10, 'ناتج الدفعة محفوظ');
done();
