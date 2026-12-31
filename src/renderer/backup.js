// صفحة النسخ الاحتياطي (للمالك)
async function viewBackup() {
  const i = await api.backupInfo();
  $('content').innerHTML = `<h2>النسخ الاحتياطي</h2>
   <div class="card">
    <p>تُحفظ نسخة تلقائياً كل يوم وعند إغلاق كل وردية.</p>
    <p><b>آخر نسخة ناجحة:</b> ${i.lastAt ? new Date(i.lastAt).toLocaleString('ar-IQ') : 'لا توجد بعد'}</p>
    ${i.error ? `<p class="err">آخر محاولة فشلت: ${esc(i.error)}</p>` : ''}
    <p><b>مجلد الفلاشة:</b> <span dir="ltr">${esc(i.dir || '—')}</span></p>
    ${i.dir ? '' : '<p class="err">النسخ الآن داخل هذا الجهاز فقط، ولا تحمي من تعطله. اختر فلاشة.</p>'}
    <button id="bkDir">اختيار المجلد</button><button id="bkNow">نسخ الآن</button>${i.dir ? '<button class="sec" id="bkClear">إلغاء المجلد</button>' : ''}
   </div>
   <div class="card">
    <p>الاسترجاع يستبدل كل البيانات الحالية بما في النسخة، ثم يعيد تشغيل البرنامج.</p>
    <button class="danger" id="bkRestore">استرجاع نسخة</button>
   </div><div id="bkErr" class="err"></div>`;
  const act = (fn) => async () => { try { await fn(); } catch (e) { $('bkErr').textContent = errMsg(e); } };
  $('bkDir').onclick = act(async () => { if (await api.backupPickDir()) viewBackup(); });
  $('bkNow').onclick = act(async () => { const r = await api.backupNow(); await viewBackup(); if (r.ok) flash('تم النسخ'); });
  if ($('bkClear')) $('bkClear').onclick = act(async () => { await api.backupClearDir(); viewBackup(); });
  $('bkRestore').onclick = act(() => api.backupRestore());
}
