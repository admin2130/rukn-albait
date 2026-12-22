(function () {
  'use strict';
  var M = { cash: 'نقداً', transfer: 'تحويل', credit: 'آجل', online: 'إلكتروني', due: 'خصم من المتبقي على العميل' };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function m(n) { return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ر.س'; }
  function dt(ms) { try { return new Date(ms).toLocaleString('ar-SA-u-nu-latn', { timeZone: 'Asia/Riyadh', dateStyle: 'medium', timeStyle: 'short' }); } catch (_) { return ''; } }
  var el = document.getElementById('inv');
  document.getElementById('pr').addEventListener('click', function () { window.print(); });
  var q = new URLSearchParams(location.search), id = q.get('id'), ret = q.get('ret');
  if (!id && !ret) { el.innerHTML = '<p>رقم الفاتورة غير موجود.</p>'; return; }
  var url = ret ? '/api/admin/returns/' + encodeURIComponent(ret) : '/api/admin/sales/' + encodeURIComponent(id) + '/invoice';

  function qrBlock(v) {
    if (!(v.zatca && v.zatca.qr && window.RuknQR)) return '';
    try { return '<div class="qr">' + window.RuknQR.toSvg(v.zatca.qr, 150) + '</div>'; } catch (e) { return ''; }
  }
  function head(st, title, lines) {
    return '<div class="hd"><div><h1>' + esc(st.name) + '</h1><div class="sm">' + esc(st.address) + (st.phone ? '<br>جوال: ' + esc(st.phone) : '') + (st.vatNumber ? '<br>الرقم الضريبي: ' + esc(st.vatNumber) : '') + '</div></div>' +
      '<div class="m"><b>' + title + '</b><br>' + lines + '</div></div>';
  }
  function table(items) {
    return '<table><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>المجموع</th></tr>' + items.map(function (i) { return '<tr><td>' + esc(i.name) + (i.unitNo ? ' <span class="sm">[' + esc(i.unitNo) + ']</span>' : '') + '</td><td>' + i.qty + '</td><td>' + m(i.price) + '</td><td>' + m(i.price * i.qty) + '</td></tr>'; }).join('') + '</table>';
  }
  function taxLines(v, total, label) {
    return v.vatRate > 0 ? '<div><span>الإجمالي قبل الضريبة</span><span>' + m(v.net) + '</span></div><div><span>ضريبة القيمة المضافة ' + v.vatRate + '٪</span><span>' + m(v.vat) + '</span></div><div class="g"><span>' + label + ' شامل الضريبة</span><span>' + m(total) + '</span></div>'
      : '<div class="g"><span>' + label + '</span><span>' + m(total) + '</span></div>';
  }

  function invoice(v) {
    var s = v.sale, st = v.store, c = v.customer, taxed = v.vatRate > 0;
    document.title = 'فاتورة ' + s.invoiceNo;
    return head(st, taxed ? 'فاتورة ضريبية مبسطة' : 'فاتورة بيع', 'رقم: ' + esc(s.invoiceNo) + '<br>' + dt(s.at)) +
      '<div class="meta"><div>العميل: <b>' + esc(c.name) + '</b></div><div>الجوال: ' + esc(c.phone || '—') + '</div><div>طريقة الدفع: ' + (M[s.method] || '') + '</div><div>' + esc((c.city || '') + ' ' + (c.addr || '')) + '</div></div>' +
      table(s.items) +
      '<div class="tl">' + (s.ship ? '<div><span>الشحن</span><span>' + m(s.ship) + '</span></div>' : '') + taxLines(v, s.total, 'الإجمالي') +
      (s.returned > 0.005 ? '<div class="due"><span>المرتجع (إشعارات دائن)</span><span>− ' + m(s.returned) + '</span></div><div class="g"><span>الصافي بعد المرتجع</span><span>' + m(s.net) + '</span></div>' : '') +
      '<div><span>المدفوع</span><span>' + m(s.paid) + '</span></div>' + (s.due > 0.005 ? '<div class="due"><span>المتبقي</span><span>' + m(s.due) + '</span></div>' : '') + '</div>' +
      (s.payments.length ? '<p class="sm">الدفعات: ' + s.payments.map(function (p) { return esc(p.day) + ' — ' + (p.amount < 0 ? 'رُد للعميل ' + m(-p.amount) : m(p.amount)) + ' (' + (M[p.method] || '') + ')'; }).join(' ، ') + '</p>' : '') +
      (s.returns && s.returns.length ? '<p class="sm">المرتجعات: ' + s.returns.map(function (r) { return 'إشعار دائن ' + esc(r.creditNo) + ' بتاريخ ' + esc(r.day) + ' بقيمة ' + m(r.amount); }).join(' ، ') + '</p>' : '') +
      qrBlock(v) + '<div class="ft">' + esc(st.footer) + '</div>';
  }

  function creditNote(v) {
    var r = v.ret, st = v.store, c = v.customer, taxed = v.vatRate > 0;
    document.title = 'إشعار دائن ' + r.creditNo;
    return head(st, taxed ? 'إشعار دائن (مرتجع) لفاتورة ضريبية مبسطة' : 'إشعار دائن (مرتجع)', 'رقم الإشعار: ' + esc(r.creditNo) + '<br>' + dt(r.at) + '<br>عن الفاتورة رقم: <b>' + esc(v.sale.invoiceNo) + '</b> بتاريخ ' + dt(v.sale.at)) +
      '<div class="meta"><div>العميل: <b>' + esc(c.name) + '</b></div><div>الجوال: ' + esc(c.phone || '—') + '</div>' + (r.reason ? '<div>سبب الإرجاع: ' + esc(r.reason) + '</div>' : '') + '<div>' + (r.restock ? 'أُعيدت الأجهزة للمخزون' : 'لم تُعد للمخزون (تالف)') + '</div></div>' +
      table(r.items) +
      '<div class="tl">' + (r.ship ? '<div><span>رسوم الشحن المرتجعة</span><span>' + m(r.ship) + '</span></div>' : '') + taxLines(v, r.amount, 'قيمة المرتجع') +
      (r.fromDue > 0.005 ? '<div><span>خُصم من المتبقي على العميل</span><span>' + m(r.fromDue) + '</span></div>' : '') +
      '<div class="g"><span>رُد للعميل' + (r.refund > 0.005 ? ' (' + (M[r.method] || '') + ')' : '') + '</span><span>' + m(r.refund) + '</span></div></div>' +
      qrBlock(v) + '<div class="ft">' + esc(st.footer) + '</div>';
  }

  fetch(url, { credentials: 'same-origin' }).then(function (r) {
    if (r.status === 401) { location.href = '/admin/'; throw 0; }
    if (!r.ok) throw new Error(ret ? 'إشعار الدائن غير موجود' : 'الفاتورة غير موجودة'); return r.json();
  }).then(function (v) { el.innerHTML = ret ? creditNote(v) : invoice(v); })
    .catch(function (e) { if (e) el.innerHTML = '<p>' + esc(e.message || 'تعذر التحميل') + '</p>'; });
})();
