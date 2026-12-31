// تبويب «تسوية السائق» (يعتمد على DV و viewDelivery من delivery.js)
async function dvSettle() {
  const drivers = await api.deliveryDrivers();
  if (!drivers.some((d) => d.id === DV.driver)) DV.driver = drivers[0]?.id;
  if (!DV.driver) { $('dvBody').innerHTML = '<div class="card muted">لا يوجد سائقون بعد</div>'; return; }
  const p = await api.deliveryPending(DV.driver);
  $('dvBody').innerHTML = `<div class="card">
    <div class="drow"><label>السائق</label><select id="stDriver">${drivers.map((d) => `<option value="${esc(d.id)}" ${d.id === DV.driver ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></div>
    <table class="dvt"><tr><th></th><th>الطلب</th><th>الزبون</th><th>المبلغ</th></tr>
    ${p.orders.map((o) => `<tr><td><input type="checkbox" class="stOrd" value="${o.id}" checked></td><td>#${o.number}</td><td>${esc(o.customer)}</td><td>${money(o.totalCents)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">لا نقد معلّق بذمته</td></tr>'}</table>
    <label><input type="checkbox" id="stWage" ${p.wageCents ? 'checked' : 'disabled'}> خصم أجره غير المصروف: ${money(p.wageCents)}</label>
    <div class="stat"><small id="stLabel"></small><b id="stNet"></b></div>
    <button id="stGo">تأكيد التسوية</button><div class="err" id="stErr"></div></div>`;
  const chosen = () => [...document.querySelectorAll('.stOrd:checked')].map((c) => Number(c.value));
  const update = () => {
    const ids = chosen();
    const net = p.orders.filter((o) => ids.includes(o.id)).reduce((s, o) => s + o.totalCents, 0) - ($('stWage').checked ? p.wageCents : 0);
    $('stLabel').textContent = net >= 0 ? 'يسلّم السائق للصندوق' : 'يُدفع للسائق من الصندوق';
    $('stNet').textContent = money(Math.abs(net));
    $('stGo').disabled = !ids.length && !$('stWage').checked;
  };
  document.querySelectorAll('.stOrd, #stWage').forEach((c) => (c.onchange = update));
  $('stDriver').onchange = () => { DV.driver = $('stDriver').value; viewDelivery(); };
  $('stGo').onclick = async () => {
    $('stGo').disabled = true; // منع الضغط المزدوج
    try {
      await api.deliverySettle({ driverId: DV.driver, orderIds: chosen(), payWage: $('stWage').checked });
      flash('تمت التسوية'); viewDelivery();
    } catch (e) { $('stErr').textContent = errMsg(e); $('stGo').disabled = false; }
  };
  update();
}
