// المستلم والمرجع: الإيصال + نافذة الدفع
const { ok, eq, done } = require('./harness');
const fs = require('fs');
const { buildReceiptHTML } = require('../src/main/receipt');
const base = { number: 1, date: '', items: [{ name: 'قوزي', qty: 1, price: 20000 }] };
const html = buildReceiptHTML({ ...base, totals: { subtotal: 20000, total: 20000, change: 5000 }, payments: [{ method: 'نقدي', amount: 25000 }] });
ok(/المستلم من العميل<\/td><td class="e">25,000/.test(html), 'المستلم');
ok(/المرجع للعميل<\/td><td class="e">5,000/.test(html), 'المرجع');
const exact = buildReceiptHTML({ ...base, totals: { subtotal: 20000, total: 20000, change: 0 }, payments: [{ method: 'نقدي', amount: 20000 }] });
ok(!exact.includes('المرجع'), 'لا مرجع عند المبلغ المطابق');
const pos = fs.readFileSync(__dirname + '/../src/renderer/pos.js', 'utf8');
ok(!/amount(: | = )money\(/.test(pos), 'حقل المبلغ لا يأخذ رقماً بفاصلة');
done();
