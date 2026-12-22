/* ركن البيت — لوحة الإدارة (منفصلة عن المتجر). لا نصوص مضمنة في الصفحة بسبب CSP. */
(function () {
  'use strict';
  var CATS = { fridge: 'الثلاجات', ac: 'المكيفات', washer: 'الغسالات', tv: 'الشاشات والتلفزيونات', oven: 'الأفران والطباخات', freezer: 'الفريزرات', vacuum: 'المكانس الكهربائية', small: 'الخلاطات والأجهزة الصغيرة' };
  var STATUSES = ['جديد', 'قيد التجهيز', 'تم الشحن', 'تم التسليم', 'ملغي'];
  var METHODS = { cash: 'نقداً', transfer: 'تحويل', credit: 'آجل', online: 'إلكتروني' };
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var view = $('#view'), nav = $('#nav');
  var S = { me: null, d: null, tab: 'dash', rep: null, repGroup: 'month', repFrom: '', repTo: '', cart: [], pq: '', pf: 'all', oq: 'all', modal: null };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(n) { n = Number(n) || 0; return n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + ' ر.س'; }
  function dt(ms) { try { return new Date(ms).toLocaleString('ar-SA-u-nu-latn', { timeZone: 'Asia/Riyadh', dateStyle: 'short', timeStyle: 'short' }); } catch (_) { return ''; } }
  function todayStr() { return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Riyadh' }); }
  var isMgr = function () { return S.me && S.me.role === 'manager'; };

  var tt;
  function toast(m, bad) { var t = $('#toast'); t.firstChild.textContent = m; t.style.background = bad ? '#8a2a14' : ''; t.hidden = false; clearTimeout(tt); tt = setTimeout(function () { t.hidden = true; }, 3200); }

  function api(method, url, body, raw) {
    var o = { method: method, headers: { 'X-Requested-With': 'rukn' }, credentials: 'same-origin' };
    if (raw) { o.body = raw; o.headers['Content-Type'] = 'application/octet-stream'; }
    else if (body !== undefined) { o.body = JSON.stringify(body); o.headers['Content-Type'] = 'application/json'; }
    return fetch(url, o).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 401 && S.me) { S.me = null; render(); }
        if (!r.ok) { var e = new Error(j.error || 'تعذر تنفيذ الطلب'); e.status = r.status; throw e; }
        return j;
      });
    });
  }
  function act(p) { return p.then(function (x) { return x; }, function (e) { toast(e.message, true); throw e; }); }
  function load() { return api('GET', '/api/admin/data').then(function (d) { S.d = d; }); }

  /* ---------- modal ---------- */
  function openModal(title, html, onSave, saveLabel) {
    closeModal();
    var m = document.createElement('div'); m.className = 'mscrim'; m.id = 'modal';
    m.innerHTML = '<form class="mbox" id="mform" autocomplete="off"><h3>' + esc(title) + '</h3>' + html + '<div class="mact"><button type="button" class="btn ghost" data-act="close">إلغاء</button>' + (onSave ? '<button class="btn" type="submit">' + esc(saveLabel || 'حفظ') + '</button>' : '') + '</div></form>';
    document.body.appendChild(m);
    S.modal = onSave;
    var f = $('input,select,textarea', m); if (f) f.focus();
  }
  function closeModal() { var m = $('#modal'); if (m) m.remove(); S.modal = null; }
  function formVals() { var o = {}; new FormData($('#mform')).forEach(function (v, k) { o[k] = v; }); return o; }

  /* ---------- login ---------- */
  function renderLogin() {
    nav.hidden = true; $('#who').hidden = true; $('#logout').hidden = true;
    view.innerHTML = '<form class="panel login" id="lf"><h3>تسجيل الدخول</h3><p class="info">هذه الصفحة للمدير والموظفين فقط.</p>' +
      '<label class="f">اسم المستخدم<input name="username" id="lu" autocomplete="username" autocapitalize="off" required></label>' +
      '<label class="f">كلمة المرور<input name="password" id="lp" type="password" autocomplete="current-password" required></label>' +
      '<div id="lerr" class="notice" hidden></div><button class="btn" style="width:100%;margin-top:10px">دخول</button></form>';
  }

  /* ---------- tabs ---------- */
  function tabs() {
    var t = [['dash', 'الرئيسية'], ['pos', 'بيع مباشر'], ['orders', 'الطلبات'], ['sales', 'المبيعات'], ['products', 'المنتجات'], ['customers', 'العملاء']];
    if (isMgr()) t.push(['expenses', 'المصروفات'], ['reports', 'التقارير'], ['partners', 'الشركاء'], ['users', 'المستخدمون'], ['backups', 'النسخ الاحتياطي']);
    t.push(['settings', 'الإعدادات']);
    return t;
  }
  function renderNav() {
    nav.hidden = false;
    nav.innerHTML = tabs().map(function (t) { return '<a href="#' + t[0] + '" class="' + (S.tab === t[0] ? 'on' : '') + '" data-tab="' + t[0] + '">' + t[1] + '</a>'; }).join('');
    var w = $('#who'); w.hidden = false; w.innerHTML = '<b>' + esc(S.me.name) + '</b> · ' + (isMgr() ? 'مدير' : 'موظف'); $('#logout').hidden = false;
  }
  function render() {
    if (!S.me) return renderLogin();
    if (!S.d) { view.innerHTML = '<div class="empty">جارٍ تحميل البيانات…</div>'; return; }
    if (!tabs().some(function (t) { return t[0] === S.tab; })) S.tab = 'dash';
    renderNav();
    var fn = { dash: vDash, pos: vPos, orders: vOrders, sales: vSales, products: vProducts, customers: vCustomers, expenses: vExpenses, reports: vReports, partners: vPartners, users: vUsers, backups: vBackups, settings: vSettings }[S.tab];
    view.innerHTML = fn();
    if (S.tab === 'reports' && !S.rep) loadReport();
  }
  function go(t) { S.tab = t; try { history.replaceState(null, '', '#' + t); } catch (_) {} render(); window.scrollTo(0, 0); }

  /* ---------- dashboard ---------- */
  function vDash() {
    var d = S.d, td = todayStr(), mo = td.slice(0, 7);
    var sToday = d.sales.filter(function (s) { return s.day === td; }), sMonth = d.sales.filter(function (s) { return s.day.slice(0, 7) === mo; });
    var sum = function (a, k) { return a.reduce(function (x, s) { return x + (s[k] || 0); }, 0); };
    var rets = d.returns || [], rToday = rets.filter(function (x) { return x.day === td; }), rMonth = rets.filter(function (x) { return x.day.slice(0, 7) === mo; });
    var newOrders = d.orders.filter(function (o) { return o.status === 'جديد'; }).length;
    var low = d.products.filter(function (p) { return p.cond === 'new' && p.qty <= p.minQty; });
    var due = d.sales.reduce(function (x, s) { return x + Math.max(0, s.due); }, 0);
    var h = '<div class="stats">' +
      stat('مبيعات اليوم', money(sum(sToday, 'total') - sum(rToday, 'amount')), sToday.length + ' فاتورة' + (rToday.length ? ' · ' + rToday.length + ' مرتجع' : '')) + stat('مبيعات الشهر', money(sum(sMonth, 'total') - sum(rMonth, 'amount')), sMonth.length + ' فاتورة' + (rMonth.length ? ' · ' + rMonth.length + ' مرتجع' : ''));
    if (isMgr()) h += stat('ربح اليوم', money(sum(sToday, 'profit') - sum(rToday, 'profit')), '', 'hl') + stat('ربح الشهر', money(sum(sMonth, 'profit') - sum(rMonth, 'profit')), '', 'hl');
    h += stat('طلبات جديدة', newOrders, '') + stat('ديون العملاء (آجل)', money(due), '') + '</div>';
    if (low.length) h += '<div class="notice"><b>تنبيه المخزون:</b> ' + low.map(function (p) { return esc(p.name) + ' (' + p.qty + ')'; }).join('، ') + '</div>';
    h += '<h2 class="sec2">آخر الطلبات</h2>' + ordersList(d.orders.slice(0, 5));
    return h;
  }
  function stat(l, v, s, c) { return '<div class="stat ' + (c || '') + '"><span>' + esc(l) + '</span><b>' + esc(v) + '</b>' + (s ? '<span>' + esc(s) + '</span>' : '') + '</div>'; }

  /* ---------- products ---------- */
  function vProducts() {
    var d = S.d, q = S.pq.trim().toLowerCase();
    var list = d.products.filter(function (p) {
      if (S.pf === 'new' && p.cond !== 'new') return false;
      if (S.pf === 'used' && p.cond !== 'used') return false;
      if (S.pf === 'low' && !(p.cond === 'new' && p.qty <= p.minQty)) return false;
      return !q || (p.name + ' ' + (p.brand || '') + ' ' + (p.unitNo || '')).toLowerCase().indexOf(q) >= 0;
    });
    var h = '<div class="row between"><h2 class="sec2" style="margin:0">المنتجات (' + d.products.length + ')</h2>' + (isMgr() ? '<div class="row"><button class="btn" data-act="padd">+ جهاز جديد</button><button class="btn ghost" data-act="padd-used">+ جهاز مستعمل</button></div>' : '') + '</div>' +
      '<div class="toolbar"><input id="pq" placeholder="بحث بالاسم أو رقم القطعة" value="' + esc(S.pq) + '"><select id="pf">' + [['all', 'الكل'], ['new', 'جديد'], ['used', 'مستعمل (قطع فردية)'], ['low', 'مخزون منخفض']].map(function (o) { return '<option value="' + o[0] + '"' + (S.pf === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div>';
    if (isMgr() && d.products.some(function (p) { return p.demo; })) h += '<div class="notice">فيه منتجات تجريبية. <button class="btn sm danger" data-act="demo-del">احذف كل المنتجات التجريبية</button></div>';
    h += list.map(function (p) {
      var img = p.images && p.images[0] ? '<img src="/uploads/' + esc(p.images[0]) + '" alt="">' : '';
      return '<div class="arow"><div class="im">' + img + '</div><div class="meta"><b>' + esc(p.name) + '</b>' +
        '<div class="muted">' + esc(CATS[p.cat] || '') + (p.brand ? ' · ' + esc(p.brand) : '') + '</div>' +
        '<div>' + (p.cond === 'used' ? '<span class="pill dark">مستعمل ' + esc(p.unitNo || '') + '</span> ' : '<span class="pill ok">جديد</span> ') +
        (p.hidden ? '<span class="pill gray">مخفي</span> ' : '') + (p.cond === 'new' && p.qty <= p.minQty ? '<span class="pill low">مخزون منخفض</span> ' : '') +
        (p.cond === 'used' && p.qty === 0 ? '<span class="pill gray">مباع</span> ' : '') + '<span class="pill">الكمية ' + p.qty + '</span></div>' +
        '<div>بيع <b class="num">' + money(p.price) + '</b>' + (isMgr() ? ' · شراء <span class="num">' + money(p.cost) + '</span> · ربح <span class="num">' + money(p.price - p.cost) + '</span>' : '') + '</div></div>' +
        (isMgr() ? '<div class="acts">' + (p.cond === 'new' ? '<button class="btn sm ghost" data-act="restock" data-id="' + p.id + '">توريد</button>' : '') + '<button class="btn sm ghost" data-act="pedit" data-id="' + p.id + '">تعديل</button><button class="btn sm danger" data-act="pdel" data-id="' + p.id + '">حذف</button></div>' : '') + '</div>';
    }).join('') || '<div class="empty">لا توجد منتجات مطابقة</div>';
    return h;
  }
  var tmpImgs = [];
  function productForm(p, used) {
    p = p || {}; var u = used || p.cond === 'used'; tmpImgs = (p.images || []).slice();
    return '<input type="hidden" name="cond" value="' + (u ? 'used' : 'new') + '">' +
      '<label class="f">اسم الجهاز<input name="name" value="' + esc(p.name) + '" required maxlength="120"></label>' +
      '<div class="fgrid"><label class="f">القسم<select name="cat">' + Object.keys(CATS).map(function (k) { return '<option value="' + k + '"' + (p.cat === k ? ' selected' : '') + '>' + CATS[k] + '</option>'; }).join('') + '</select></label>' +
      '<label class="f">الماركة<input name="brand" value="' + esc(p.brand) + '"></label>' +
      '<label class="f">سعر الشراء (تكلفة)<input name="cost" type="number" step="0.01" min="0" inputmode="decimal" value="' + (p.cost != null ? p.cost : '') + '" required></label>' +
      '<label class="f">سعر البيع<input name="price" type="number" step="0.01" min="0" inputmode="decimal" value="' + (p.price != null ? p.price : '') + '" required></label>' +
      (u ? '<label class="f">رقم القطعة (يتولد تلقائياً)<input name="unitNo" value="' + esc(p.unitNo) + '" placeholder="U-0001"></label><label class="f">حالة الجهاز<input name="condNote" value="' + esc(p.condNote) + '" placeholder="مثال: ممتاز، خدوش خفيفة"></label><label class="f">متوفر؟<select name="qty"><option value="1"' + (p.qty !== 0 ? ' selected' : '') + '>نعم</option><option value="0"' + (p.qty === 0 ? ' selected' : '') + '>مباع / غير متوفر</option></select></label>'
        : '<label class="f">الكمية<input name="qty" type="number" min="0" step="1" value="' + (p.qty != null ? p.qty : 1) + '" required></label><label class="f">حد التنبيه<input name="minQty" type="number" min="0" step="1" value="' + (p.minQty != null ? p.minQty : 2) + '"></label><label class="f">السعر قبل الخصم (اختياري)<input name="oldPrice" type="number" step="0.01" min="0" value="' + (p.oldPrice || '') + '"></label>') +
      '<label class="f">الضمان<input name="warranty" value="' + esc(p.warranty) + '"></label><label class="f">الأبعاد<input name="size" value="' + esc(p.size) + '"></label>' +
      '<label class="f">السعة<input name="capacity" value="' + esc(p.capacity) + '"></label><label class="f">القدرة<input name="power" value="' + esc(p.power) + '"></label></div>' +
      '<label class="f">مواصفات (سطر لكل مواصفة، بصيغة: الاسم: القيمة)<textarea name="specsText" rows="3">' + esc(p.specsText) + '</textarea></label>' +
      '<label class="f">الوصف<textarea name="desc" rows="3">' + esc(p.desc) + '</textarea></label>' +
      '<div class="f">الصور (حتى 8)<div class="upl" id="upl"></div><input type="file" id="pfile" accept="image/*" multiple hidden><button type="button" class="addimg" data-act="pick">+ إضافة صور</button></div>' +
      '<label class="f"><span><input type="checkbox" name="hidden" value="1"' + (p.hidden ? ' checked' : '') + '> إخفاء عن المتجر</span></label>';
  }
  function drawImgs() { var u = $('#upl'); if (!u) return; u.innerHTML = tmpImgs.map(function (id, i) { return '<div class="u"><img src="/uploads/' + esc(id) + '" alt=""><button type="button" data-act="imgdel" data-i="' + i + '">×</button></div>'; }).join(''); }
  function saveProduct(id) {
    var v = formVals();
    var body = { name: v.name, cat: v.cat, brand: v.brand, cond: v.cond, cost: v.cost, price: v.price, qty: v.qty, minQty: v.minQty, oldPrice: v.oldPrice, unitNo: v.unitNo, condNote: v.condNote, warranty: v.warranty, size: v.size, capacity: v.capacity, power: v.power, specsText: v.specsText, desc: v.desc, hidden: v.hidden === '1', images: tmpImgs };
    return act(id ? api('PUT', '/api/admin/products/' + id, body) : api('POST', '/api/admin/products', body)).then(function () { closeModal(); toast('تم الحفظ'); return load().then(render); });
  }
  function shrink(file) {
    return new Promise(function (res, rej) {
      var img = new Image(), url = URL.createObjectURL(file);
      img.onload = function () {
        var m = 1280, w = img.width, h = img.height, k = Math.min(1, m / Math.max(w, h)), c = document.createElement('canvas');
        c.width = Math.round(w * k); c.height = Math.round(h * k); var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url); c.toBlob(function (b) { b ? res(b) : rej(new Error('تعذر معالجة الصورة')); }, 'image/jpeg', 0.82);
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('ملف الصورة غير صالح')); };
      img.src = url;
    });
  }
  function uploadFiles(files) {
    var arr = Array.prototype.slice.call(files).slice(0, 8 - tmpImgs.length);
    return arr.reduce(function (p, f) {
      return p.then(function () { return shrink(f).then(function (b) { return b.arrayBuffer(); }).then(function (buf) { return api('POST', '/api/admin/upload', undefined, buf); }).then(function (r) { tmpImgs.push(r.id); drawImgs(); }); });
    }, Promise.resolve()).catch(function (e) { toast(e.message, true); });
  }

  /* ---------- POS ---------- */
  function vPos() {
    var c = S.cart, avail = S.d.products.filter(function (p) { return !p.hidden && p.qty > 0; });
    var tot = c.reduce(function (x, l) { return x + l.price * l.qty; }, 0);
    var h = '<h2 class="sec2" style="margin-top:0">بيع مباشر (من المحل)</h2><div class="panel"><label class="f">أضف جهازاً<select id="pos-add"><option value="">اختر جهازاً…</option>' +
      avail.map(function (p) { return '<option value="' + p.id + '">' + esc(p.name) + (p.unitNo ? ' [' + esc(p.unitNo) + ']' : '') + ' — ' + p.price + ' (متوفر ' + p.qty + ')</option>'; }).join('') + '</select></label>';
    if (c.length) {
      h += '<div class="scrollx"><table class="poslines"><tr><th>الجهاز</th><th>الكمية</th><th>السعر</th><th></th></tr>' + c.map(function (l, i) {
        return '<tr><td>' + esc(l.name) + '</td><td><input type="number" min="1" max="' + l.max + '" value="' + l.qty + '" data-pl="qty" data-i="' + i + '" ' + (l.max === 1 ? 'disabled' : '') + '></td><td><input type="number" min="0" step="0.01" value="' + l.price + '" data-pl="price" data-i="' + i + '"></td><td><button class="btn sm danger" data-act="pos-rm" data-i="' + i + '">×</button></td></tr>';
      }).join('') + '</table></div>';
      h += '<div class="tot-line big"><span>الإجمالي (شامل الضريبة)</span><span class="num">' + money(tot) + '</span></div>';
      h += '<div class="fgrid"><label class="f">اسم العميل<input id="pos-name" placeholder="عميل نقدي" maxlength="80"></label><label class="f">جوال العميل ' + '(مطلوب للآجل)' + '<input id="pos-phone" inputmode="tel" placeholder="05xxxxxxxx"></label>' +
        '<label class="f">طريقة الدفع<select id="pos-method"><option value="cash">نقداً</option><option value="transfer">تحويل</option><option value="credit">آجل (دفعة جزئية أو بدون)</option></select></label>' +
        '<label class="f" id="pos-paidw" hidden>المدفوع الآن<input id="pos-paid" type="number" min="0" step="0.01" value="0"></label>' +
        '<label class="f" id="pos-viaw" hidden>الدفعة بـ<select id="pos-via"><option value="cash">نقداً</option><option value="transfer">تحويل</option></select></label></div>' +
        '<button class="btn" data-act="pos-go" style="width:100%">إتمام البيع وإصدار فاتورة</button>';
    } else h += '<div class="empty">السلة فارغة</div>';
    return h + '</div>';
  }
  function posSubmit() {
    var m = $('#pos-method').value, name = $('#pos-name').value.trim(), phone = $('#pos-phone').value.trim();
    var body = { name: name || 'عميل نقدي', phone: phone, method: m, items: S.cart.map(function (l) { return { id: l.id, qty: l.qty, price: l.price }; }) };
    if (m === 'credit') { body.paid = Number($('#pos-paid').value) || 0; body.payVia = $('#pos-via').value; }
    return act(api('POST', '/api/admin/sales', body)).then(function (r) { S.cart = []; toast('تم البيع'); return load().then(function () { render(); window.open('/admin/invoice.html?id=' + encodeURIComponent(r.id), '_blank'); }); });
  }

  /* ---------- orders ---------- */
  function payPill(o) {
    if (o.payMethod !== 'online') return '';
    if (o.payStatus === 'paid') return o.status === 'ملغي' ? ' <span class="pill warn">مدفوع إلكترونياً وملغي: أرجع المبلغ للعميل من لوحة ميسر</span>' : ' <span class="pill ok">مدفوع إلكترونياً</span>';
    if (o.payStatus === 'failed') return ' <span class="pill gray">الدفع الإلكتروني لم يكتمل</span>';
    if (o.payStatus === 'mismatch') return ' <span class="pill warn">مبلغ الدفع لا يطابق الطلب، راجع لوحة ميسر</span>';
    return ' <span class="pill warn">بانتظار الدفع الإلكتروني</span>';
  }
  function ordersList(list) {
    if (!list.length) return '<div class="empty">لا توجد طلبات</div>';
    return list.map(function (o) {
      var cls = o.status === 'جديد' ? 'low' : o.status === 'تم التسليم' ? 'ok' : o.status === 'ملغي' ? 'gray' : 'dark';
      var h = '<div class="oc"><header><div><b>طلب #' + esc(o.no || o.id) + '</b> <span class="pill ' + cls + '">' + esc(o.status) + '</span>' + (o.source === 'whatsapp' ? '' : '') + payPill(o) + '<div class="muted">' + dt(o.createdAt) + '</div></div><b class="num">' + money(o.total) + '</b></header>' +
        '<div class="items">' + o.items.map(function (i) { return '<div>' + esc(i.name) + (i.unitNo ? ' [' + esc(i.unitNo) + ']' : '') + ' × ' + i.qty + '</div>'; }).join('') + '</div>' +
        '<div class="ohead">' + esc(o.customer.name) + ' · <a href="tel:' + esc(o.customer.phone) + '">' + esc(o.customer.phone) + '</a>' + (o.customer.city ? ' · ' + esc(o.customer.city) : '') + (o.customer.addr ? '<br>' + esc(o.customer.addr) : '') + (o.customer.notes ? '<br>ملاحظات: ' + esc(o.customer.notes) : '') + '</div>';
      if (o.status !== 'تم التسليم' && o.status !== 'ملغي') {
        h += '<div class="row noprint" style="margin-top:8px"><select data-ost="' + o.id + '">' + STATUSES.filter(function (s) { return s !== 'تم التسليم'; }).map(function (s) { return '<option' + (s === o.status ? ' selected' : '') + '>' + s + '</option>'; }).join('') + '</select><button class="btn sm" data-act="deliver" data-id="' + o.id + '">تسليم وتسجيل البيع</button>' + (o.payMethod === 'online' && o.payStatus !== 'paid' ? ' <button class="btn sm ghost" data-act="paycheck" data-id="' + o.id + '">تحقق من الدفع</button>' : '') + '</div>';
      } else if (o.saleId) h += '<a class="btn sm ghost" target="_blank" href="/admin/invoice.html?id=' + encodeURIComponent(o.saleId) + '">عرض الفاتورة</a>';
      return h + '</div>';
    }).join('');
  }
  function vOrders() {
    var list = S.d.orders.filter(function (o) { return S.oq === 'all' || o.status === S.oq; });
    return '<h2 class="sec2" style="margin-top:0">الطلبات</h2><div class="chips"><button class="chip ' + (S.oq === 'all' ? 'on' : '') + '" data-oq="all">الكل</button>' + STATUSES.map(function (s) { return '<button class="chip ' + (S.oq === s ? 'on' : '') + '" data-oq="' + s + '">' + s + '</button>'; }).join('') + '</div>' + ordersList(list);
  }

  /* ---------- sales ---------- */
  function vSales() {
    var h = '<h2 class="sec2" style="margin-top:0">المبيعات والفواتير</h2><div class="scrollx"><table class="t"><tr><th>الفاتورة</th><th>التاريخ</th><th>العميل</th><th>الدفع</th><th>الإجمالي</th><th>المتبقي</th>' + (isMgr() ? '<th>الربح</th>' : '') + '<th></th></tr>';
    h += S.d.sales.map(function (s) {
      var canRet = isMgr() && (s.items.some(function (i) { return i.returnedQty < i.qty; }));
      return '<tr><td>' + esc(s.invoiceNo) + '</td><td>' + esc(s.day) + '</td><td>' + esc(s.customerName) + '</td><td>' + (METHODS[s.method] || '') + '</td><td class="num">' + money(s.total) + (s.returned > 0.005 ? '<div class="muted">مرتجع ' + money(s.returned) + '</div>' : '') + '</td><td class="num">' + (s.due > 0.005 ? '<b style="color:var(--warn)">' + money(s.due) + '</b>' : '—') + '</td>' + (isMgr() ? '<td class="num">' + money(s.profit) + '</td>' : '') +
        '<td><a class="btn sm ghost" target="_blank" href="/admin/invoice.html?id=' + encodeURIComponent(s.id) + '">فاتورة</a> ' + (s.due > 0.005 ? '<button class="btn sm" data-act="pay" data-id="' + s.id + '">سداد</button> ' : '') +
        (canRet ? '<button class="btn sm ghost" data-act="ret" data-id="' + s.id + '">مرتجع</button> ' : '') +
        s.returns.map(function (r) { return '<a class="btn sm ghost" target="_blank" href="/admin/invoice.html?ret=' + encodeURIComponent(r.id) + '">إشعار دائن ' + esc(r.creditNo) + '</a>'; }).join(' ') + '</td></tr>';
    }).join('') + '</table></div>';
    return S.d.sales.length ? h : '<div class="empty">لا توجد مبيعات بعد</div>';
  }

  /* ---------- customers ---------- */
  function vCustomers() {
    var h = '<h2 class="sec2" style="margin-top:0">العملاء</h2><div class="scrollx"><table class="t"><tr><th>الاسم</th><th>الجوال</th><th>المدينة</th><th>عدد الفواتير</th><th>إجمالي الشراء</th><th>المتبقي عليه</th><th></th></tr>';
    h += S.d.customers.map(function (c) { return '<tr><td>' + esc(c.name) + '</td><td>' + esc(c.phone) + '</td><td>' + esc(c.city) + '</td><td>' + c.sales + '</td><td class="num">' + money(c.total) + '</td><td class="num">' + (c.total - c.paid > 0.005 ? money(c.total - c.paid) : '—') + '</td><td><button class="btn sm ghost" data-act="cedit" data-id="' + esc(c.phone) + '">فتح</button></td></tr>'; }).join('') + '</table></div>';
    return S.d.customers.length ? h : '<div class="empty">لا يوجد عملاء بعد</div>';
  }

  /* ---------- expenses ---------- */
  function vExpenses() {
    var d = S.d, h = '<div class="row between"><h2 class="sec2" style="margin:0">المصروفات</h2><button class="btn" data-act="eadd">+ مصروف</button></div>';
    ['partnership', 'personal'].forEach(function (acc) {
      var list = d.expenses.filter(function (e) { return e.account === acc; });
      h += '<h3 class="sec2">' + (acc === 'partnership' ? 'حساب الشراكة (المحل)' : 'الحساب الشخصي (منفصل عن الأرباح)') + ' — ' + money(list.reduce(function (x, e) { return x + e.amount; }, 0)) + '</h3><div class="scrollx"><table class="t"><tr><th>التاريخ</th><th>البند</th><th>التصنيف</th><th>المبلغ</th><th></th></tr>' +
        list.map(function (e) { return '<tr><td>' + esc(e.day) + '</td><td>' + esc(e.title) + '</td><td>' + esc(e.category) + '</td><td class="num">' + money(e.amount) + '</td><td><button class="btn sm danger" data-act="edel" data-id="' + e.id + '">حذف</button></td></tr>'; }).join('') + '</table></div>' + (list.length ? '' : '<div class="empty">لا توجد مصروفات</div>');
    });
    return h;
  }
  function expForm() {
    return '<label class="f">البند<input name="title" required maxlength="100" placeholder="مثال: إيجار المحل"></label><div class="fgrid"><label class="f">المبلغ<input name="amount" type="number" step="0.01" min="0.01" required inputmode="decimal"></label>' +
      '<label class="f">التاريخ<input name="day" type="date" value="' + todayStr() + '"></label><label class="f">الحساب<select name="account"><option value="partnership">الشراكة (المحل)</option><option value="personal">شخصي</option></select></label>' +
      '<label class="f">التصنيف<select name="category" id="ecat">' + (S.d.expCats || []).map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('') + '</select></label>' +
      '<label class="f" id="epw" hidden>الشريك<select name="partnerId">' + (S.d.partners || []).map(function (p) { return '<option value="' + p.id + '">' + esc(p.name) + '</option>'; }).join('') + '</select></label></div>' +
      '<p class="info">«مسحوبات شريك» لا تدخل في حساب صافي الربح، وتُخصم من نصيب الشريك.</p>';
  }

  /* ---------- reports ---------- */
  function loadReport() {
    var q = '?group=' + S.repGroup + (S.repFrom ? '&from=' + S.repFrom : '') + (S.repTo ? '&to=' + S.repTo : '');
    api('GET', '/api/admin/reports' + q).then(function (r) { S.rep = r; if (S.tab === 'reports') view.innerHTML = vReports(); }).catch(function (e) { toast(e.message, true); });
  }
  function vReports() {
    var r = S.rep, h = '<h2 class="sec2" style="margin-top:0">التقارير</h2><div class="panel"><div class="fgrid"><label class="f">التجميع<select id="rg"><option value="day"' + (S.repGroup === 'day' ? ' selected' : '') + '>يومي</option><option value="month"' + (S.repGroup === 'month' ? ' selected' : '') + '>شهري</option><option value="year"' + (S.repGroup === 'year' ? ' selected' : '') + '>سنوي</option></select></label>' +
      '<label class="f">من<input type="date" id="rf" value="' + esc(S.repFrom || (r ? r.from : '')) + '"></label><label class="f">إلى<input type="date" id="rt" value="' + esc(S.repTo || (r ? r.to : '')) + '"></label></div><button class="btn sm" data-act="rep-go">عرض</button></div>';
    if (!r) return h + '<div class="empty">جارٍ التحميل…</div>';
    var t = r.totals;
    h += '<div class="stats">' + stat('المبيعات (بعد المرتجعات)', money(t.total), t.sales + ' فاتورة') + (t.returnsN ? stat('المرتجعات', money(t.returns), t.returnsN + ' إشعار دائن') : '') + stat('التكلفة', money(t.cost), '') + stat('إجمالي الربح', money(t.profit), '') + stat('مصروفات الشراكة', money(t.expenses), '') + stat('صافي الربح', money(t.net), '', 'hl') + stat('ديون عملاء', money(r.receivables.due), r.receivables.invoices + ' فاتورة') + '</div>';
    h += '<h3 class="sec2">حسب الفترة</h3><div class="scrollx"><table class="t"><tr><th>الفترة</th><th>فواتير</th><th>المبيعات</th><th>الربح</th><th>المصروفات</th><th>الصافي</th></tr>' + r.series.map(function (s) { return '<tr><td>' + esc(s.key) + '</td><td>' + s.sales + '</td><td class="num">' + money(s.total) + '</td><td class="num">' + money(s.profit) + '</td><td class="num">' + money(s.expenses) + '</td><td class="num"><b>' + money(s.net) + '</b></td></tr>'; }).join('') + '</table></div>';
    h += '<div class="two"><div class="panel"><h3>طريقة البيع</h3>' + (r.byMethod.map(function (m) { return '<div class="tot-line"><span>' + (METHODS[m.method] || m.method) + ' (' + m.n + ')</span><span class="num">' + money(m.total) + '</span></div>'; }).join('') || '<div class="muted">—</div>') + '</div>' +
      '<div class="panel"><h3>المحصّل فعلياً</h3>' + (r.collected.map(function (m) { return '<div class="tot-line"><span>' + (METHODS[m.method] || m.method) + '</span><span class="num">' + money(m.amt) + '</span></div>'; }).join('') || '<div class="muted">—</div>') + '</div>' +
      '<div class="panel"><h3>مصروفات الشراكة</h3>' + (r.expByCat.map(function (m) { return '<div class="tot-line"><span>' + esc(m.category) + '</span><span class="num">' + money(m.amt) + '</span></div>'; }).join('') || '<div class="muted">—</div>') + '</div>' +
      '<div class="panel"><h3>الحساب الشخصي (منفصل)</h3>' + (r.personal.map(function (m) { return '<div class="tot-line"><span>' + esc(m.category) + '</span><span class="num">' + money(m.amt) + '</span></div>'; }).join('') || '<div class="muted">—</div>') + '<div class="tot-line big"><span>الإجمالي</span><span class="num">' + money(r.personalTotal) + '</span></div></div></div>';
    if (r.partners.length) h += '<h3 class="sec2">نصيب الشركاء من صافي الربح</h3><div class="scrollx"><table class="t"><tr><th>الشريك</th><th>النسبة</th><th>النصيب</th><th>المسحوب</th><th>المتبقي</th></tr>' + r.partners.map(function (p) { return '<tr><td>' + esc(p.name) + '</td><td>' + p.pct + '٪</td><td class="num">' + money(p.share) + '</td><td class="num">' + money(p.drawings) + '</td><td class="num">' + money(p.remaining) + '</td></tr>'; }).join('') + '</table></div>';
    return h;
  }

  /* ---------- partners, users, backups, settings ---------- */
  function vPartners() {
    var list = S.d.partners || [];
    return '<div class="row between"><h2 class="sec2" style="margin:0">الشركاء</h2><button class="btn" data-act="padd2">+ شريك</button></div><p class="info">نسب الشركاء تُحسب من صافي الربح في التقارير. مجموع النسب لا يتجاوز 100٪.</p>' +
      list.map(function (p) { return '<div class="arow"><div class="meta"><b>' + esc(p.name) + '</b><div class="muted">النسبة ' + p.share + '٪</div></div><div class="acts"><button class="btn sm danger" data-act="ptdel" data-id="' + p.id + '">حذف</button></div></div>'; }).join('') || '<div class="empty">لم تضف شركاء</div>';
  }
  function vUsers() {
    return '<div class="row between"><h2 class="sec2" style="margin:0">المستخدمون</h2><button class="btn" data-act="uadd">+ موظف</button></div><p class="info">الموظف يرى الطلبات والبيع والعملاء فقط، ولا يرى التكلفة أو الأرباح أو التقارير.</p>' +
      S.d.users.map(function (u) { return '<div class="arow"><div class="meta"><b>' + esc(u.name) + '</b> <span class="muted">(' + esc(u.username) + ')</span><div><span class="pill ' + (u.role === 'manager' ? 'dark' : '') + '">' + (u.role === 'manager' ? 'مدير' : 'موظف') + '</span> ' + (u.active ? '' : '<span class="pill gray">موقوف</span>') + '</div></div><div class="acts"><button class="btn sm ghost" data-act="uedit" data-id="' + u.id + '">تعديل</button></div></div>'; }).join('');
  }
  function vBackups() {
    return '<div class="row between"><h2 class="sec2" style="margin:0">النسخ الاحتياطي</h2><div class="row"><button class="btn" data-act="bk">نسخة الآن</button><a class="btn ghost" href="/api/admin/backup-full">تنزيل نسخة كاملة مع الصور</a></div></div><p class="info">يُنشأ نسخ تلقائي يومياً ويُحتفظ بآخر 30 نسخة على الخادم. النسخ الموجودة هنا بدون الصور، ومحفوظة على نفس القرص. <b>نزّل «نسخة كاملة مع الصور» على جهازك كل أسبوع</b> واحفظها في مكان آمن.</p>' +
      '<div class="scrollx"><table class="t"><tr><th>الملف</th><th>الوقت</th><th>الحجم</th><th></th></tr>' + (S.d.backups || []).map(function (b) { return '<tr><td>' + esc(b.name) + '</td><td>' + dt(b.at) + '</td><td>' + Math.round(b.size / 1024) + ' ك.ب</td><td><a class="btn sm ghost" href="/api/admin/backups/' + encodeURIComponent(b.name) + '">تنزيل</a></td></tr>'; }).join('') + '</table></div>';
  }
  function vSettings() {
    var s = S.d.settings || {}, h = '';
    if (isMgr()) h += '<h2 class="sec2" style="margin-top:0">إعدادات المتجر</h2><form class="panel" id="sf"><div class="fgrid"><label class="f">اسم المتجر<input name="storeName" value="' + esc(s.storeName) + '"></label><label class="f">واتساب (بصيغة 9665xxxxxxxx)<input name="whatsapp" value="' + esc(s.whatsapp) + '" inputmode="tel"></label>' +
      '<label class="f">الرقم الضريبي<input name="vatNumber" value="' + esc(s.vatNumber) + '"></label><label class="f">جوال المحل<input name="phone" value="' + esc(s.phone) + '"></label><label class="f">نسبة الضريبة ٪<input name="vatRate" type="number" step="0.01" min="0" max="30" value="' + (s.vatRate != null ? s.vatRate : 15) + '"></label></div>' +
      '<label class="f">العنوان<input name="address" value="' + esc(s.address) + '"></label><label class="f">تذييل الفاتورة<input name="invoiceFooter" value="' + esc(s.invoiceFooter) + '"></label>' +
      '<h3>الفاتورة والدفع</h3>' +
      '<label class="chk"><input type="checkbox" name="zatcaQr"' + (s.zatcaQr ? ' checked' : '') + '> إظهار رمز QR الخاص بهيئة الزكاة في الفاتورة (المرحلة الأولى)</label>' +
      '<p class="info">يحتاج رقماً ضريبياً صحيحاً (15 رقماً يبدأ وينتهي بـ 3) ونسبة ضريبة أكبر من صفر. إذا لم تكن منشأتك مسجلة في ضريبة القيمة المضافة اجعل النسبة 0 فتصير الفاتورة «فاتورة بيع» بدون ضريبة. الربط الكامل مع منصة فاتورة (المرحلة الثانية) غير موجود في البرنامج، استشر محاسباً.</p>' +
      '<label class="chk' + (s.payReady ? '' : ' off') + '"><input type="checkbox" name="onlinePay"' + (s.onlinePay ? ' checked' : '') + (s.payReady ? '' : ' disabled') + '> تفعيل الدفع الإلكتروني في المتجر (ميسر: مدى، فيزا، ماستركارد، Apple Pay)</label>' +
      '<p class="info">' + (s.payReady ? 'الخادم جاهز' + (s.payMode === 'test' ? ' <b>بمفتاح تجربة</b> (لا تُخصم مبالغ حقيقية).' : ' <b>بمفتاح حقيقي</b>.') : 'غير جاهز: أضف <b>MOYASAR_SECRET_KEY</b> و<b>PUBLIC_URL</b> في إعدادات الاستضافة (Render > Environment) ثم أعد التشغيل.') + '</p>' +
      '<button class="btn">حفظ الإعدادات</button></form>';
    h += '<h2 class="sec2">تغيير كلمة المرور</h2><form class="panel" id="pf2"><div class="fgrid"><label class="f">الحالية<input type="password" name="current" autocomplete="current-password" required></label><label class="f">الجديدة (8 أحرف فأكثر)<input type="password" name="next" autocomplete="new-password" minlength="8" required></label></div><button class="btn">تغيير</button></form>';
    return h;
  }

  /* ---------- events ---------- */
  function simple(p, msg) { return act(p).then(function () { if (msg) toast(msg); return load().then(render); }); }
  function prod(id) { return S.d.products.filter(function (p) { return p.id === id; })[0]; }

  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-tab],[data-act],[data-oq]'); if (!t) return;
    if (t.dataset.tab) { e.preventDefault(); return go(t.dataset.tab); }
    if (t.dataset.oq) { S.oq = t.dataset.oq; return render(); }
    var a = t.dataset.act, id = t.dataset.id, i = Number(t.dataset.i);
    switch (a) {
      case 'close': return closeModal();
      case 'pick': return $('#pfile').click();
      case 'imgdel': tmpImgs.splice(i, 1); return drawImgs();
      case 'padd': case 'padd-used': openModal(a === 'padd' ? 'جهاز جديد' : 'جهاز مستعمل (قطعة فردية)', productForm(null, a === 'padd-used'), function () { return saveProduct(null); }); return drawImgs();
      case 'pedit': openModal('تعديل المنتج', productForm(prod(id)), function () { return saveProduct(id); }); return drawImgs();
      case 'pdel': if (t.dataset.sure !== '1') { t.dataset.sure = '1'; t.textContent = 'تأكيد الحذف؟'; return; } return simple(api('DELETE', '/api/admin/products/' + id), 'تم الحذف');
      case 'demo-del': if (t.dataset.sure !== '1') { t.dataset.sure = '1'; t.textContent = 'تأكيد؟'; return; } return simple(api('DELETE', '/api/admin/demo'), 'تم حذف المنتجات التجريبية');
      case 'restock': openModal('توريد: ' + prod(id).name, '<div class="fgrid"><label class="f">الكمية الواردة<input name="qty" type="number" min="1" step="1" required></label><label class="f">سعر الشراء للقطعة<input name="unit" type="number" min="0" step="0.01" value="' + prod(id).cost + '" required></label></div>', function () { var v = formVals(); return simple(api('POST', '/api/admin/products/' + id + '/restock', { qty: v.qty, unit: v.unit }), 'تم التوريد').then(closeModal); }); return;
      case 'pos-rm': S.cart.splice(i, 1); return render();
      case 'pos-go': return posSubmit();
      case 'deliver': {
        var o = S.d.orders.filter(function (x) { return x.id === id; })[0];
        if (o.payMethod === 'online' && o.payStatus === 'paid') {
          openModal('تسليم الطلب #' + (o.no || o.id), '<p>الإجمالي: <b>' + money(o.total) + '</b></p><p class="info">هذا الطلب <b>مدفوع إلكترونياً</b> بالكامل، وسيُسجل البيع بطريقة «إلكتروني».</p>',
            function () { return act(api('POST', '/api/admin/orders/' + id + '/deliver', { method: 'online' })).then(function (r) { closeModal(); toast('تم التسليم وتسجيل البيع'); return load().then(function () { render(); if (r && r.id) window.open('/admin/invoice.html?id=' + encodeURIComponent(r.id), '_blank'); }); }); }, 'تأكيد التسليم');
          return;
        }
        openModal('تسليم الطلب #' + (o.no || o.id), '<p>الإجمالي: <b>' + money(o.total) + '</b></p><label class="f">طريقة الدفع<select name="method" id="dm"><option value="cash">نقداً</option><option value="transfer">تحويل</option><option value="credit">آجل</option></select></label><div id="dpw" hidden><label class="f">المدفوع الآن<input name="paid" type="number" min="0" step="0.01" value="0"></label><label class="f">الدفعة بـ<select name="payVia"><option value="cash">نقداً</option><option value="transfer">تحويل</option></select></label></div>',
          function () { var v = formVals(), b = { method: v.method }; if (v.method === 'credit') { b.paid = Number(v.paid) || 0; b.payVia = v.payVia; } return act(api('POST', '/api/admin/orders/' + id + '/deliver', b)).then(function (r) { closeModal(); toast('تم التسليم وتسجيل البيع'); return load().then(function () { render(); if (r && r.id) window.open('/admin/invoice.html?id=' + encodeURIComponent(r.id), '_blank'); }); }); }, 'تأكيد التسليم');
        return;
      }
      case 'ret': {
        var rs = S.d.sales.filter(function (x) { return x.id === id; })[0];
        var shipOk = rs.ship > 0 && !rs.shipReturned;
        var methods = '<option value="cash">نقداً</option><option value="transfer">تحويل</option>' + (rs.method === 'online' ? '<option value="online">إلكتروني (ارجعه من لوحة ميسر)</option>' : '');
        openModal('مرتجع على فاتورة ' + rs.invoiceNo,
          '<p class="info">اختر الكمية المرتجعة من كل جهاز. قيمة المرتجع تُخصم أولاً من المتبقي على العميل (إن وجد)، والباقي يُرد له.</p>' +
          rs.items.map(function (i, n) { var left = i.qty - i.returnedQty; return '<div class="arow"><div class="meta"><b>' + esc(i.name) + '</b>' + (i.unitNo ? ' <span class="muted">[' + esc(i.unitNo) + ']</span>' : '') + '<div class="muted">' + money(i.price) + ' · المباع ' + i.qty + (i.returnedQty ? ' · رجع سابقاً ' + i.returnedQty : '') + '</div></div><div class="acts">' + (left > 0 ? '<input class="rq" name="q' + n + '" data-line="' + n + '" data-price="' + i.price + '" type="number" min="0" max="' + left + '" step="1" value="0" style="width:80px">' : '<span class="pill gray">رجع كاملاً</span>') + '</div></div>'; }).join('') +
          (shipOk ? '<label class="chk"><input type="checkbox" name="refundShip" id="rship" data-ship="' + rs.ship + '"> إرجاع رسوم الشحن (' + money(rs.ship) + ') — فقط عند إرجاع كل الأجهزة</label>' : '') +
          '<label class="chk"><input type="checkbox" name="restock" checked> إرجاع الأجهزة للمخزون (ألغِ الاختيار إذا كان الجهاز تالفاً)</label>' +
          '<div class="fgrid"><label class="f">طريقة رد المبلغ<select name="method">' + methods + '</select></label><label class="f">سبب الإرجاع<input name="reason" maxlength="200"></label></div>' +
          '<div class="panel" id="rsum" data-due="' + Math.max(0, rs.due) + '"></div>',
          function () {
            var v = formVals(), items = [];
            Array.prototype.forEach.call(document.querySelectorAll('#mform .rq'), function (el) { var q = Math.floor(Number(el.value) || 0); if (q > 0) items.push({ line: Number(el.dataset.line), qty: q }); });
            if (!items.length) { toast('اختر كمية للإرجاع', true); return Promise.reject(new Error('')); }
            var body = { items: items, method: v.method, reason: v.reason || '', restock: !!v.restock, refundShip: !!v.refundShip };
            return act(api('POST', '/api/admin/sales/' + id + '/returns', body)).then(function (r) {
              closeModal(); toast('تم تسجيل المرتجع' + (r.refund > 0 ? '، رد للعميل ' + money(r.refund) : ''));
              return load().then(function () { render(); window.open('/admin/invoice.html?ret=' + encodeURIComponent(r.id), '_blank'); });
            });
          }, 'تسجيل المرتجع');
        retSum();
        return;
      }
      case 'pay': {
        var s = S.d.sales.filter(function (x) { return x.id === id; })[0];
        openModal('سداد على فاتورة ' + s.invoiceNo, '<p>المتبقي: <b>' + money(s.due) + '</b></p><div class="fgrid"><label class="f">المبلغ<input name="amount" type="number" min="0.01" step="0.01" max="' + s.due + '" value="' + s.due + '" required></label><label class="f">طريقة السداد<select name="method"><option value="cash">نقداً</option><option value="transfer">تحويل</option></select></label></div>',
          function () { var v = formVals(); return simple(api('POST', '/api/admin/sales/' + id + '/payments', { amount: Number(v.amount), method: v.method }), 'تم تسجيل السداد').then(closeModal); }, 'تسجيل');
        return;
      }
      case 'cedit': {
        var c = S.d.customers.filter(function (x) { return x.phone === id; })[0];
        var hist = S.d.sales.filter(function (x) { return x.customerPhone === c.phone; });
        openModal('العميل: ' + c.name, '<div class="fgrid"><label class="f">الاسم<input name="name" value="' + esc(c.name) + '"></label><label class="f">المدينة<input name="city" value="' + esc(c.city) + '"></label></div><label class="f">العنوان<input name="addr" value="' + esc(c.addr) + '"></label><label class="f">ملاحظات<textarea name="notes" rows="2">' + esc(c.notes) + '</textarea></label><div class="muted">فواتير العميل: ' + (hist.map(function (x) { return '<a target="_blank" href="/admin/invoice.html?id=' + encodeURIComponent(x.id) + '">' + esc(x.invoiceNo) + '</a>'; }).join('، ') || 'لا يوجد') + '</div>',
          function () { var v = formVals(); return simple(api('PUT', '/api/admin/customers/' + encodeURIComponent(c.phone), v), 'تم الحفظ').then(closeModal); });
        return;
      }
      case 'eadd': openModal('مصروف جديد', expForm(), function () { var v = formVals(); return simple(api('POST', '/api/admin/expenses', { title: v.title, amount: Number(v.amount), day: v.day, account: v.account, category: v.category, partnerId: v.partnerId }), 'تم تسجيل المصروف').then(closeModal); }); return;
      case 'edel': return simple(api('DELETE', '/api/admin/expenses/' + id), 'تم الحذف');
      case 'rep-go': S.repGroup = $('#rg').value; S.repFrom = $('#rf').value; S.repTo = $('#rt').value; S.rep = null; render(); return;
      case 'padd2': openModal('شريك جديد', '<div class="fgrid"><label class="f">الاسم<input name="name" required></label><label class="f">النسبة ٪<input name="share" type="number" min="0" max="100" step="0.01" required></label></div>', function () { var v = formVals(); return simple(api('POST', '/api/admin/partners', { name: v.name, share: Number(v.share) }), 'تمت الإضافة').then(closeModal); }); return;
      case 'ptdel': return simple(api('DELETE', '/api/admin/partners/' + id), 'تم الحذف');
      case 'uadd': openModal('موظف جديد', '<div class="fgrid"><label class="f">الاسم<input name="name" required></label><label class="f">اسم المستخدم (إنجليزي)<input name="username" required pattern="[A-Za-z0-9_.\\-]{3,40}" autocapitalize="off"></label><label class="f">كلمة المرور (8+)<input name="password" type="password" minlength="8" required autocomplete="new-password"></label><label class="f">الصلاحية<select name="role"><option value="staff">موظف</option><option value="manager">مدير</option></select></label></div>', function () { return simple(api('POST', '/api/admin/users', formVals()), 'تمت الإضافة').then(closeModal); }); return;
      case 'uedit': {
        var u = S.d.users.filter(function (x) { return x.id === id; })[0];
        openModal('تعديل: ' + u.name, '<div class="fgrid"><label class="f">الاسم<input name="name" value="' + esc(u.name) + '"></label><label class="f">الصلاحية<select name="role"><option value="staff"' + (u.role === 'staff' ? ' selected' : '') + '>موظف</option><option value="manager"' + (u.role === 'manager' ? ' selected' : '') + '>مدير</option></select></label><label class="f">الحالة<select name="active"><option value="1"' + (u.active ? ' selected' : '') + '>فعّال</option><option value="0"' + (!u.active ? ' selected' : '') + '>موقوف</option></select></label><label class="f">كلمة مرور جديدة (اختياري)<input name="password" type="password" autocomplete="new-password"></label></div>',
          function () { var v = formVals(), b = { name: v.name, role: v.role, active: v.active === '1' }; if (v.password) b.password = v.password; return simple(api('PUT', '/api/admin/users/' + id, b), 'تم الحفظ').then(closeModal); });
        return;
      }
      case 'bk': return simple(api('POST', '/api/admin/backups'), 'تم إنشاء النسخة');
      case 'paycheck': return act(api('POST', '/api/admin/orders/' + id + '/check-payment')).then(function (r) {
        toast(r.status === 'paid' ? 'تم التأكد: الطلب مدفوع' : r.status === 'failed' ? 'الدفع لم يكتمل' : r.status === 'mismatch' ? 'المبلغ لا يطابق، راجع لوحة ميسر' : 'لم يُدفع بعد', r.status !== 'paid');
        return load().then(render);
      });
    }
  });

  document.addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target;
    if (f.id === 'lf') {
      var er = $('#lerr'); er.hidden = true;
      return api('POST', '/api/login', { username: $('#lu').value, password: $('#lp').value }).then(function (r) { S.me = r.user; return load(); }).then(render).catch(function (x) { er.textContent = x.message; er.hidden = false; });
    }
    if (f.id === 'mform' && S.modal) { var b = f.querySelector('button[type=submit]'); b.disabled = true; return Promise.resolve(S.modal()).catch(function () {}).then(function () { b.disabled = false; }); }
    if (f.id === 'sf') { var v = {}; new FormData(f).forEach(function (x, k) { v[k] = x; }); v.vatRate = Number(v.vatRate); v.zatcaQr = !!f.elements.zatcaQr.checked; if (!f.elements.onlinePay.disabled) v.onlinePay = !!f.elements.onlinePay.checked; else delete v.onlinePay; return simple(api('PUT', '/api/admin/settings', v), 'تم حفظ الإعدادات'); }
    if (f.id === 'pf2') { var p = {}; new FormData(f).forEach(function (x, k) { p[k] = x; }); return act(api('POST', '/api/admin/password', p)).then(function () { f.reset(); toast('تم تغيير كلمة المرور'); }); }
  });

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.id === 'pf') { S.pf = t.value; return render(); }
    if (t.id === 'pos-add' && t.value) { var p = prod(t.value); var ex = S.cart.filter(function (l) { return l.id === p.id; })[0]; if (ex) ex.qty = Math.min(ex.max, ex.qty + 1); else S.cart.push({ id: p.id, name: p.name + (p.unitNo ? ' [' + p.unitNo + ']' : ''), price: p.price, qty: 1, max: p.cond === 'used' ? 1 : p.qty }); return render(); }
    if (t.id === 'pos-method') { var cr = t.value === 'credit'; $('#pos-paidw').hidden = !cr; $('#pos-viaw').hidden = !cr; return; }
    if (t.id === 'dm') { $('#dpw').hidden = t.value !== 'credit'; return; }
    if (t.id === 'pfile') { uploadFiles(t.files).then(function () { t.value = ''; }); return; }
    if (t.dataset.ost) { return simple(api('PATCH', '/api/admin/orders/' + t.dataset.ost, { status: t.value }), 'تم تحديث الحالة'); }
    if (t.id === 'ecat') { var w = $('#epw'); if (w) w.hidden = t.value !== 'مسحوبات شريك'; return; }
    if (t.dataset.pl) { var l = S.cart[Number(t.dataset.i)]; var n = Number(t.value); if (t.dataset.pl === 'qty') l.qty = Math.max(1, Math.min(l.max, Math.floor(n) || 1)); else l.price = n >= 0 ? n : l.price; return render(); }
  });
  function retSum() {
    var box = $('#rsum'); if (!box) return;
    var v = 0; Array.prototype.forEach.call(document.querySelectorAll('#mform .rq'), function (el) { v += (Math.floor(Number(el.value) || 0)) * Number(el.dataset.price); });
    var sh = $('#rship'); if (sh && sh.checked) v += Number(sh.dataset.ship);
    var due = Number(box.dataset.due) || 0, fromDue = Math.min(v, due), back = v - fromDue;
    box.innerHTML = '<div class="tot-line"><span>قيمة المرتجع</span><span class="num">' + money(v) + '</span></div>' + (fromDue > 0 ? '<div class="tot-line"><span>يُخصم من المتبقي على العميل</span><span class="num">' + money(fromDue) + '</span></div>' : '') + '<div class="tot-line big"><span>يُرد للعميل</span><span class="num">' + money(back) + '</span></div>';
  }
  document.addEventListener('input', function (e) { if (e.target.classList && e.target.classList.contains('rq')) return retSum(); });
  document.addEventListener('change', function (e) { if (e.target.id === 'rship') retSum(); });
  document.addEventListener('input', function (e) { if (e.target.id === 'pq') { S.pq = e.target.value; var pos = e.target.selectionStart; view.innerHTML = vProducts(); var n = $('#pq'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (_) {} } });
  $('#logout').addEventListener('click', function () { api('POST', '/api/logout').catch(function () {}).then(function () { S.me = null; S.d = null; S.rep = null; render(); }); });

  /* ---------- boot ---------- */
  var h0 = (location.hash || '').slice(1); if (h0) S.tab = h0;
  api('GET', '/api/admin/me').then(function (r) { S.me = r.user; if (!S.me) return render(); return load().then(render); }).catch(function () { view.innerHTML = '<div class="empty">تعذر الاتصال بالخادم</div>'; });
  setInterval(function () { if (S.me && !$('#modal') && document.visibilityState === 'visible' && !/INPUT|SELECT|TEXTAREA/.test((document.activeElement || {}).tagName || '')) load().then(function () { if (!$('#modal')) { var y = window.scrollY; render(); window.scrollTo(0, y); } }).catch(function () {}); }, 45000);
})();
