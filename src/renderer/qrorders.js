// تنبيه الكاشير بطلبات منيو QR والموافقة عليها (نافذة مستقلة حتى لا تقاطع نوافذ الكاشير)
let qrSeen = new Set(), qrList = [], qrCalls = [];
const CALL_L = { waiter: 'يطلب النادل', bill: 'يطلب الحساب' };
function qrBeep() { try { const a = new AudioContext(), o = a.createOscillator(); o.connect(a.destination); o.frequency.value = 880; o.start(); o.stop(a.currentTime + 0.25); o.onended = () => a.close(); } catch { /* لا صوت */ } }
function qrElements() {
  let b = document.getElementById('qrBell'), d = document.getElementById('qrDlg');
  if (!b) {
    b = document.createElement('button'); b.id = 'qrBell'; b.style.cssText = 'position:fixed;bottom:16px;left:16px;z-index:50;display:none';
    d = document.createElement('dialog'); d.id = 'qrDlg';
    b.onclick = () => { qrDraw(); d.showModal(); };
    document.body.append(b, d);
  }
  return { b, d };
}
function qrDraw(err = '') {
  const { d } = qrElements();
  d.innerHTML = `<h3>طلبات الطاولات</h3>${qrCalls.map((c) => `<div class="card"><b>طاولة ${esc(c.tableLabel)}</b> ${CALL_L[c.kind]} <button class="sm" data-cl="${c.id}">تم</button></div>`).join('')}${qrList.map((r) => `<div class="card"><b>طاولة ${esc(r.table)}</b><ul>${r.lines.map((l) => `<li>${l.qty} × ${esc(l.name)}${l.mods.length ? ' <small>(' + esc(l.mods.map((m) => m.name).join('، ')) + ')</small>' : ''}</li>`).join('')}</ul>${r.error ? `<div class="err">${esc(r.error)}</div>` : `<div>${money(r.totalCents)}</div>`}
    <button data-qa="${r.id}" ${r.error ? 'disabled' : ''}>موافقة</button> <button class="sec" data-qr="${r.id}">رفض</button></div>`).join('') || (qrCalls.length ? '' : '<p class="muted">لا توجد طلبات.</p>')}<div class="err">${esc(err)}</div><button class="sec" id="qrClose">إغلاق</button>`;
  d.querySelector('#qrClose').onclick = () => d.close();
  const act = async (btn, fn) => { btn.disabled = true; try { await fn(); await qrPoll(); qrDraw(); } catch (e) { qrDraw(errMsg(e)); } };
  d.querySelectorAll('[data-cl]').forEach((x) => (x.onclick = () => act(x, () => api.callAck(Number(x.dataset.cl)))));
  d.querySelectorAll('[data-qa]').forEach((x) => (x.onclick = () => {
    const r = qrList.find((y) => y.id === Number(x.dataset.qa));
    // طلب الطاولة نفسها مفتوح على الشاشة: حفظه لاحقاً سيمحو الأصناف المضافة
    if (document.querySelector('.pos') && P?.orderId && P.tableId === r.tableId) return qrDraw('طلب هذه الطاولة مفتوح على شاشة الكاشير. احفظه ثم اضغط «طلب جديد» قبل الموافقة.');
    act(x, () => api.qrApprove(r.id));
  }));
  d.querySelectorAll('[data-qr]').forEach((x) => (x.onclick = () => act(x, () => api.qrReject(Number(x.dataset.qr)))));
}
async function qrPoll() {
  const { b, d } = qrElements();
  if (!me || !can('pos')) { b.style.display = 'none'; if (d.open) d.close(); return; }
  try { qrList = await api.qrOrders(); } catch { qrList = []; }
  try { qrCalls = await api.callList(); } catch { qrCalls = []; }
  const keys = [...qrList.map((r) => 'o' + r.id), ...qrCalls.map((c) => 'c' + c.id)];
  if (keys.some((k) => !qrSeen.has(k))) qrBeep();
  qrSeen = new Set(keys);
  b.textContent = `🔔 طلبات الطاولات (${keys.length})`;
  b.style.display = keys.length ? '' : 'none';
}
setInterval(qrPoll, 6000);
