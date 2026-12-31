// صفحة المصروفات وصافي الربح (تعتمد على $ و esc و errMsg من renderer.js، و money/flash من pos.js، و dayOff/ymdLocal من reports.js)
// كل الحساب والتحقق في العملية الرئيسية (main/expenses.js) عبر window.api — الواجهة للعرض والإدخال فقط.
const EX_CATS = ['إيجار', 'رواتب', 'مشتريات', 'كهرباء وماء', 'صيانة', 'أخرى']; // تطابق CATEGORIES في الخلفية
const monthStart = () => { const n = new Date(); return ymdLocal(new Date(n.getFullYear(), n.getMonth(), 1)); };
let EX = { from: monthStart(), to: dayOff(0), drawer: true };

async function viewExpenses() {
  $('content').classList.add('wide');
  let r = null, err = '';
  try { r = await api.expenseSummary({ from: EX.from, to: EX.to, includeDrawer: EX.drawer }); } catch (e) { err = errMsg(e); }
  const card = (t, v, c = '') => `<div class="stat ${c}"><small>${t}</small><b>${v}</b></div>`;
  $('content').innerHTML = `<h2>المصروفات وصافي الربح</h2>
   <div class="card"><div class="drow"><label>من</label><input type="date" id="exFrom" value="${esc(EX.from)}"><label>إلى</label><input type="date" id="exTo" value="${esc(EX.to)}">
     <button id="exGo" class="sm">عرض</button></div>
     <label class="chk"><input type="checkbox" id="exDrawer" ${EX.drawer ? 'checked' : ''}> احتساب مصروفات الدرج (من الوردية)</label>
     <div id="exErr" class="err">${esc(err)}</div></div>
   ${r ? `<div class="stats">${card('صافي المبيعات', money(r.revenueCents))}${card('المصروفات العامة', money(r.generalCents))}${card('مصروفات الدرج' + (EX.drawer ? '' : ' (غير محتسبة)'), money(r.drawerCents))}${card('سحب المالك (ليس مصروفاً)', money(r.ownerDrawCents))}${card(r.netProfitCents < 0 ? 'صافي الخسارة' : 'صافي الربح', money(Math.abs(r.netProfitCents)), r.netProfitCents < 0 ? 'bad' : 'good')}</div>` : ''}
   <div class="card"><b>إضافة مصروف</b>
     <div class="drow"><label>التاريخ</label><input type="date" id="exDate" value="${dayOff(0)}">
     <label>النوع</label><select id="exCat">${EX_CATS.map((c) => `<option>${c}</option>`).join('')}</select>
     <label>المبلغ</label><input id="exAmount" type="number" min="0" step="1" inputmode="numeric">
     <label>ملاحظة</label><input id="exNote" maxlength="200"></div>
     <p class="muted">دفعات المورّدين وأجور السائقين تُسجَّل تلقائياً، فلا تُضفها يدوياً. وإن دُفعت من الدرج فصنّف الحركة أدناه «تسديد مشتريات/أجور» حتى لا تُحسب مرتين. ولا تكرّر هنا أي مصروف آخر خرج من الدرج.</p>
     <button id="exAdd">إضافة</button></div>
   ${r && r.byCategory.length ? `<div class="card"><b>حسب النوع</b><table>${r.byCategory.map((x) => `<tr><td>${esc(x.name)}</td><td>${money(x.totalCents)}</td></tr>`).join('')}</table></div>` : ''}
   <table><tr><th>التاريخ</th><th>النوع</th><th>المبلغ</th><th>ملاحظة</th><th>المستخدم</th><th></th></tr>
   ${r?.rows.map((x) => `<tr><td>${esc(x.date)}</td><td>${esc(x.category)}</td><td>${money(x.amountCents)}</td><td>${esc(x.note)}</td><td>${esc(x.userName)}</td><td>${x.auto ? '<span class="muted">تلقائي</span>' : `<button class="sm danger" data-del="${x.id}">حذف</button>`}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">لا توجد مصروفات في هذه الفترة</td></tr>'}</table>
   ${r?.moves.length ? `<div class="card"><b>ما خرج من الدرج</b><table><tr><th>الوقت</th><th>السبب</th><th>المبلغ</th><th>التصنيف</th><th></th></tr>${r.moves.map((m) => `<tr><td>${esc(new Date(m.createdAt).toLocaleString('ar-IQ'))}</td><td>${esc(m.reason)}</td><td>${money(m.amountCents)}</td><td colspan="2"><select data-kind="${m.id}">${[['expense', 'مصروف'], ['owner', 'سحب المالك'], ['settle', 'تسديد مشتريات/أجور']].map(([k, l]) => `<option value="${k}" ${k === (m.isOwner ? 'owner' : m.isSettle ? 'settle' : 'expense') ? 'selected' : ''}>${l}</option>`).join('')}</select></td></tr>`).join('')}</table></div>` : ''}`;

  const run = async (fn) => { try { await fn(); await viewExpenses(); } catch (e) { $('exErr').textContent = errMsg(e); flash(errMsg(e)); } };
  $('exGo').onclick = () => { EX = { ...EX, from: $('exFrom').value, to: $('exTo').value }; viewExpenses(); };
  $('exDrawer').onchange = () => { EX.drawer = $('exDrawer').checked; viewExpenses(); };
  $('exAdd').onclick = () => run(() => api.expenseAdd({ date: $('exDate').value, category: $('exCat').value, amount: $('exAmount').value, note: $('exNote').value }));
  document.querySelectorAll('[data-kind]').forEach((s) => (s.onchange = () => run(() => api.expenseMoveKind(Number(s.dataset.kind), s.value))));
  // تأكيد بضغطة ثانية قبل الحذف
  document.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => {
    if (b.dataset.sure) return run(() => api.expenseRemove(Number(b.dataset.del)));
    b.dataset.sure = '1'; b.textContent = 'تأكيد الحذف';
  }));
}
