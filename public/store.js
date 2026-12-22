(async function () {
  /* ---------- constants ---------- */
  var I = {
    fridge: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="12" y="4" width="24" height="40" rx="3"/><path d="M12 20h24M17 10v6M17 25v8"/></svg>',
    ac: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="9" width="40" height="15" rx="3"/><path d="M10 19h28M14 30c0 4-2 4-2 8M24 30c0 4-2 4-2 8M34 30c0 4-2 4-2 8"/></svg>',
    washer: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="5" width="32" height="38" rx="3"/><circle cx="24" cy="27" r="9"/><path d="M8 13h32M14 9h.01M19 9h.01"/></svg>',
    tv: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="8" width="40" height="26" rx="3"/><path d="M16 42h16M24 34v8"/></svg>',
    oven: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="8" width="38" height="32" rx="3"/><rect x="11" y="19" width="26" height="15" rx="2"/><path d="M12 13h.01M18 13h.01M30 13h6"/></svg>',
    freezer: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="14" width="40" height="26" rx="3"/><path d="M4 22h40M8 14l2-6h28l2 6M20 30h8"/></svg>',
    vacuum: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="24" cy="26" r="15"/><circle cx="24" cy="26" r="5"/><path d="M24 11V8"/></svg>',
    small: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5h24l-3 24H15z"/><path d="M16 29v5h16v-5M14 34h20v8H14zM18 14h12"/></svg>'
  };
  var CATS = [
    { id: 'fridge', name: 'الثلاجات' }, { id: 'ac', name: 'المكيفات' }, { id: 'washer', name: 'الغسالات' },
    { id: 'tv', name: 'الشاشات والتلفزيونات' }, { id: 'oven', name: 'الأفران والطباخات' }, { id: 'freezer', name: 'الفريزرات' },
    { id: 'vacuum', name: 'المكانس الكهربائية' }, { id: 'small', name: 'الخلاطات والأجهزة الصغيرة' }
  ];
  var STATUSES = ['جديد', 'قيد التجهيز', 'تم الشحن', 'تم التسليم', 'ملغي'];
  var SHIP = 50, FREE_OVER = 1500;

  /* ---------- state ---------- */
  var S = {
    products: [], settings: {}, loaded: false, loadFailed: false, canWrite: true,
    cart: {}, form: {}, sort: 'new', cond: 'all', q: '', gal: 0, pq: 1, justOrdered: null, dirty: false
  };
  
  try { var sv = JSON.parse(localStorage.getItem('rukn-cart2') || '{}'); if (sv && typeof sv === 'object') S.cart = sv; } catch (e) {}
  try { var sf = JSON.parse(localStorage.getItem('rukn-form2') || '{}'); if (sf && typeof sf === 'object') S.form = sf; } catch (e) {}
  function saveCart() { try { localStorage.setItem('rukn-cart2', JSON.stringify(S.cart)); } catch (e) {} }
  function saveForm() { try { localStorage.setItem('rukn-form2', JSON.stringify(S.form)); } catch (e) {} }

  /* ---------- helpers ---------- */
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var fmt = function (n) { return Math.round(Number(n) || 0).toLocaleString('en-US'); };
  var money = function (n) { return fmt(n) + ' ر.س'; };
  var uid = function () { return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); };
  var pad = function (n) { return n < 10 ? '0' + n : '' + n; };
  var toDay = function (d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  var catName = function (id) { var c = CATS.filter(function (x) { return x.id === id; })[0]; return c ? c.name : ''; };
  var prod = function (id) { return S.products.filter(function (p) { return p.id === id; })[0]; };
  var imgUrl = function (id) { return '/uploads/' + encodeURIComponent(id); };
  var orderNo = function (id) { return 'R-' + String(id).slice(-5).toUpperCase(); };
  var dateAr = function (ts) { try { return new Date(ts).toLocaleString('ar-SA-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' }); } catch (e) { return ''; } };
  var discPct = function (p) { return p.oldPrice && p.oldPrice > p.price ? Math.round((1 - p.price / p.oldPrice) * 100) : 0; };
  var cartCount = function () { return Object.keys(S.cart).reduce(function (a, k) { return a + S.cart[k]; }, 0); };
  function waNumber() {
    var n = String((S.settings && S.settings.whatsapp) || '').replace(/\D/g, '');
    if (/^05\d{8}$/.test(n)) n = '966' + n.slice(1);
    return n.length >= 10 ? n : '';
  }
  function waLink(text) { var n = waNumber(); return n ? 'https://wa.me/' + n + '?text=' + encodeURIComponent(text) : ''; }
  function toast(msg) { var t = $('toast'); t.firstElementChild.textContent = msg; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(function () { t.hidden = true; }, 2200); }
  function phoneOk(p) { return /^(05\d{8}|(\+?966)5\d{8})$/.test(String(p).replace(/\s/g, '')); }

  /* ---------- views: shared pieces ---------- */
  function picture(p, big) {
    var first = p.images && p.images[0];
    return first ? '<img src="' + imgUrl(first) + '" alt="' + esc(p.name) + '" loading="lazy">' : '<div class="ph">' + (I[p.cat] || I.small) + '</div>';
  }
  function card(p) {
    var out = p.qty <= 0, pct = discPct(p);
    return '<article class="card"><a class="thumb" href="#p-' + p.id + '" aria-label="' + esc(p.name) + '">' + picture(p) +
      '<div class="tags"><span class="tag' + (p.cond === 'used' ? ' used' : '') + '">' + (p.cond === 'used' ? 'مستعمل' : 'جديد') + '</span>' +
      (pct ? '<span class="tag sale">خصم ' + pct + '٪</span>' : '') + (out ? '<span class="tag out">نفد</span>' : '') + '</div></a>' +
      '<div class="cbody"><div class="br">' + esc(p.brand) + ' · ' + esc(catName(p.cat)) + (p.cond === 'used' && p.unitNo ? ' · قطعة ' + esc(p.unitNo) : '') + '</div>' +
      '<a class="nm" href="#p-' + p.id + '">' + esc(p.name) + '</a>' +
      '<div class="prow"><span class="price">' + fmt(p.price) + '<small>ر.س</small></span>' + (pct ? '<span class="old">' + fmt(p.oldPrice) + '</span>' : '') + '</div>' +
      '<button class="btn" data-act="add" data-id="' + p.id + '"' + (out ? ' disabled' : '') + '>' + (out ? 'غير متوفر' : 'أضف للسلة') + '</button></div></article>';
  }
  function gridOf(list) { return list.length ? '<div class="grid">' + list.map(card).join('') + '</div>' : ''; }
  function liveProducts() { return S.products.filter(function (p) { return !p.hidden; }); }

  /* ---------- views ---------- */
  function vHome() {
    var all = liveProducts();
    var offers = all.filter(function (p) { return discPct(p) > 0; }).slice(0, 8);
    var best = all.slice().sort(function (a, b) { return (b.sold || 0) - (a.sold || 0); }).filter(function (p) { return (p.sold || 0) > 0; }).slice(0, 8);
    var latest = all.slice().sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); }).slice(0, 8);
    var h = '<h2 class="sec" style="margin-top:6px">تصنيفات الأجهزة</h2><div class="cats">' +
      CATS.map(function (c) { return '<a class="cat" href="#cat-' + c.id + '">' + I[c.id] + '<span>' + c.name + '</span></a>'; }).join('') + '</div>';
    if (!all.length) return h + '<div class="empty" style="margin-top:22px">' + (S.loaded ? 'لا توجد منتجات حالياً، تابعنا قريباً.' : 'جارٍ تحميل المنتجات…') + '</div>';
    if (offers.length) h += '<h2 class="sec">العروض <a href="#all">عرض الكل</a></h2>' + gridOf(offers);
    if (best.length) h += '<h2 class="sec">الأكثر مبيعاً</h2>' + gridOf(best);
    h += '<h2 class="sec">أحدث المنتجات <a href="#all">عرض الكل</a></h2>' + gridOf(latest);
    return h;
  }
  function vList(cat) {
    var list = liveProducts().filter(function (p) {
      return (!cat || p.cat === cat) && (S.cond === 'all' || p.cond === S.cond) && (!S.q || (p.name + ' ' + p.brand + ' ' + catName(p.cat)).indexOf(S.q) !== -1);
    });
    list.sort(function (a, b) {
      if (S.sort === 'low') return a.price - b.price;
      if (S.sort === 'high') return b.price - a.price;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
    var title = cat ? catName(cat) : 'كل المنتجات';
    return '<div class="crumbs"><a href="#">الرئيسية</a> / ' + esc(title) + '</div><h2 class="sec" style="margin-top:0">' + esc(title) + '</h2>' +
      '<div class="chips"><a class="chip' + (!cat ? ' on' : '') + '" href="#all">الكل</a>' + CATS.map(function (c) { return '<a class="chip' + (cat === c.id ? ' on' : '') + '" href="#cat-' + c.id + '">' + c.name + '</a>'; }).join('') + '</div>' +
      '<div class="toolbar"><div class="chips">' + [['all', 'الكل'], ['new', 'جديد'], ['used', 'مستعمل']].map(function (c) { return '<button class="chip' + (S.cond === c[0] ? ' on' : '') + '" data-act="cond" data-v="' + c[0] + '">' + c[1] + '</button>'; }).join('') + '</div>' +
      '<label style="display:flex;gap:8px;align-items:center">ترتيب <select id="sortSel"><option value="new"' + (S.sort === 'new' ? ' selected' : '') + '>الأحدث</option><option value="low"' + (S.sort === 'low' ? ' selected' : '') + '>السعر: الأقل</option><option value="high"' + (S.sort === 'high' ? ' selected' : '') + '>السعر: الأعلى</option></select></label></div>' +
      '<div class="muted" style="margin-bottom:10px">' + list.length + ' منتج</div>' +
      (list.length ? gridOf(list) : '<div class="empty">ما لقينا منتجات بهذه الخيارات.</div>');
  }
  function vProduct(id) {
    var p = prod(id);
    if (!p || p.hidden) return '<div class="empty">' + (S.loaded ? 'هذا المنتج غير موجود.' : 'جارٍ التحميل…') + ' <a href="#all">تصفح المنتجات</a></div>';
    var imgs = p.images || [], pct = discPct(p), out = p.qty <= 0;
    var main = imgs.length ? '<img src="' + imgUrl(imgs[Math.min(S.gal, imgs.length - 1)]) + '" alt="' + esc(p.name) + '">' : (I[p.cat] || I.small);
    var th = imgs.length > 1 ? '<div class="thumbs">' + imgs.map(function (m, i) { return '<button data-act="gal" data-v="' + i + '" class="' + (i === S.gal ? 'on' : '') + '" aria-label="صورة ' + (i + 1) + '"><img src="' + imgUrl(m) + '" alt=""></button>'; }).join('') + '</div>' : '';
    var rows = [['الحالة', p.cond === 'used' ? 'مستعمل' : 'جديد'], ['رقم القطعة', p.cond === 'used' ? p.unitNo : ''], ['حالة الجهاز', p.condNote], ['القسم', catName(p.cat)], ['المقاسات', p.size], ['السعة', p.capacity], ['القدرة الكهربائية', p.power], ['الضمان', p.warranty]];
    String(p.specsText || '').split('\n').forEach(function (l) { var i = l.indexOf(':'); if (i > 0 && l.slice(i + 1).trim()) rows.push([l.slice(0, i).trim(), l.slice(i + 1).trim()]); });
    var table = '<table class="specs"><tbody>' + rows.filter(function (r) { return r[1]; }).map(function (r) { return '<tr><th>' + esc(r[0]) + '</th><td>' + esc(r[1]) + '</td></tr>'; }).join('') + '</tbody></table>';
    var q = Math.min(S.pq || 1, Math.max(p.qty, 1));
    var wa = waLink('السلام عليكم، أرغب بشراء:\n' + p.name + ' (' + (p.cond === 'used' ? 'مستعمل' : 'جديد') + ')\nالسعر: ' + fmt(p.price) + ' ر.س\nرابط المتجر: ' + location.href.split('#')[0]);
    return '<div class="crumbs"><a href="#">الرئيسية</a> / <a href="#cat-' + p.cat + '">' + esc(catName(p.cat)) + '</a> / ' + esc(p.name) + '</div>' +
      '<div class="pdp"><div class="gal"><div class="main">' + main + '</div>' + th + '</div>' +
      '<div class="pinfo"><div class="muted">' + esc(p.brand) + '</div><h1>' + esc(p.name) + '</h1>' +
      '<div><span class="pill' + (p.cond === 'used' ? ' dark' : '') + '">' + (p.cond === 'used' ? 'مستعمل' : 'جديد') + '</span> ' + (out ? '<span class="pill low">غير متوفر حالياً</span>' : '<span class="pill">متوفر · ' + p.qty + ' قطعة</span>') + '</div>' +
      '<div class="prow" style="margin-top:10px"><span class="price">' + fmt(p.price) + '<small>ر.س</small></span>' + (pct ? '<span class="old">' + fmt(p.oldPrice) + ' ر.س</span><span class="tag sale">وفّر ' + pct + '٪</span>' : '') + '</div>' +
      '<div class="muted" style="font-size:.82rem">السعر شامل ضريبة القيمة المضافة</div>' + table +
      (p.desc ? '<p style="margin:10px 0;white-space:pre-line">' + esc(p.desc) + '</p>' : '') +
      '<div class="actions"><span class="qty"><button data-act="pq" data-v="-1" aria-label="تقليل">−</button><output>' + q + '</output><button data-act="pq" data-v="1" aria-label="زيادة">+</button></span>' +
      '<button class="btn" data-act="addq" data-id="' + p.id + '"' + (out ? ' disabled' : '') + '>أضف إلى السلة</button>' +
      (wa ? '<a class="btn wa" href="' + wa + '" target="_blank" rel="noopener">اشترِ عبر واتساب</a>' : '<button class="btn wa" disabled title="رقم واتساب غير مضبوط">اشترِ عبر واتساب</button>') + '</div></div></div>';
  }
  function cartLines() {
    var lines = [];
    Object.keys(S.cart).forEach(function (id) { var p = prod(id); if (p) lines.push({ p: p, n: S.cart[id] }); });
    return lines;
  }
  function cartTotals(lines) {
    var sub = lines.reduce(function (a, l) { return a + l.p.price * l.n; }, 0);
    var ship = sub && sub < FREE_OVER ? SHIP : 0;
    return { sub: sub, ship: ship, total: sub + ship };
  }
  function orderText(lines, t, f, no) {
    return 'طلب جديد من متجر ركن البيت' + (no ? ' (' + no + ')' : '') + '\n\n' +
      lines.map(function (l) { return '• ' + l.p.name + ' × ' + l.n + ' = ' + fmt(l.p.price * l.n) + ' ر.س'; }).join('\n') +
      '\n\nالمجموع: ' + fmt(t.sub) + ' ر.س\nالشحن: ' + (t.ship ? fmt(t.ship) + ' ر.س' : 'مجاني') + '\nالإجمالي: ' + fmt(t.total) + ' ر.س\n\nالاسم: ' + (f.name || '') + '\nالجوال: ' + (f.phone || '') + '\nالمدينة: ' + (f.city || '') + '\nالعنوان: ' + (f.addr || '') + (f.notes ? '\nملاحظات: ' + f.notes : '');
  }
  function vPay(r) {
    if (r.st === 'ok' && S.paidNo !== r.no) { S.paidNo = r.no; S.cart = {}; saveCart(); }
    var t = { ok: ['✓', 'var(--ok)', 'تم الدفع واستلام طلبك', 'شكراً لك. سيتواصل معك المتجر لتأكيد موعد التوصيل.'],
      wait: ['…', 'var(--ink-2)', 'جارٍ التأكد من الدفع', 'لم يصلنا تأكيد الدفع بعد. إذا خُصم المبلغ من حسابك فسيتأكد خلال دقائق، وسيتواصل معك المتجر.'],
      fail: ['!', '#b4531a', 'لم يكتمل الدفع', 'لم يُخصم شيء من طلبك. سلتك ما زالت محفوظة، تقدر تحاول مرة ثانية أو تختار الدفع عند الاستلام.'] }[r.st];
    return '<div class="panel" style="text-align:center;padding:34px 16px"><div style="font-size:2.4rem;color:' + t[1] + '">' + t[0] + '</div><h3 style="font-size:1.5rem">' + t[2] + '</h3><p class="muted">رقم الطلب: <b class="num">' + esc(r.no) + '</b></p><p class="muted">' + t[3] + '</p>' +
      '<div class="actions" style="justify-content:center">' + (r.st === 'fail' ? '<a class="btn" href="#cart">الرجوع للسلة</a>' : '') + '<a class="btn ghost" href="#">متابعة التسوق</a></div></div>';
  }
  function vCart() {
    if (S.justOrdered) {
      var jo = S.justOrdered;
      return '<div class="panel" style="text-align:center;padding:34px 16px"><div style="font-size:2.4rem;color:var(--ok)">✓</div><h3 style="font-size:1.5rem">تم استلام طلبك</h3><p class="muted">رقم الطلب: <b class="num">' + esc(jo.no) + '</b></p><p class="muted">سيتواصل معك المتجر لتأكيد الطلب وموعد التوصيل.</p>' +
        '<div class="actions" style="justify-content:center">' + (jo.wa ? '<a class="btn wa" href="' + jo.wa + '" target="_blank" rel="noopener">أرسل الطلب أيضاً عبر واتساب</a>' : '') + '<a class="btn ghost" href="#">متابعة التسوق</a></div></div>';
    }
    var lines = cartLines(), t = cartTotals(lines), f = S.form;
    if (!lines.length) return '<h2 class="sec" style="margin-top:0">سلة المشتريات</h2><div class="empty">السلة فاضية. <a href="#all">تصفح المنتجات</a></div>';
    var left = FREE_OVER - t.sub;
    var items = lines.map(function (l) {
      return '<div class="cline"><div class="im">' + (l.p.images && l.p.images[0] ? '<img src="' + imgUrl(l.p.images[0]) + '" alt="">' : (I[l.p.cat] || I.small)) + '</div>' +
        '<div style="min-width:0"><a href="#p-' + l.p.id + '" style="font-weight:600;text-decoration:none">' + esc(l.p.name) + '</a><div class="muted" style="font-size:.82rem">' + esc(l.p.brand) + ' · ' + (l.p.cond === 'used' ? 'مستعمل' : 'جديد') + '</div>' +
        '<span class="qty"><button data-act="dec" data-id="' + l.p.id + '" aria-label="تقليل">−</button><output>' + l.n + '</output><button data-act="inc" data-id="' + l.p.id + '" aria-label="زيادة">+</button></span> <button class="rm" data-act="rm" data-id="' + l.p.id + '">حذف</button></div>' +
        '<div class="price num" style="font-size:1rem">' + money(l.p.price * l.n) + '</div></div>';
    }).join('');
    var wa = waLink(orderText(lines, t, f, ''));
    var field = function (k, label, type, ph) { return '<label class="f">' + label + '<input type="' + (type || 'text') + '" data-f="' + k + '" value="' + esc(f[k] || '') + '" placeholder="' + esc(ph || '') + '"' + (k === 'phone' ? ' inputmode="tel"' : '') + '></label>'; };
    return '<h2 class="sec" style="margin-top:0">سلة المشتريات</h2><div class="cartgrid"><div class="panel"><h3>تفاصيل الطلب</h3>' + items +
      '<div style="margin-top:10px"><div class="sumrow"><span>المجموع</span><span class="num">' + money(t.sub) + '</span></div><div class="sumrow"><span>الشحن</span><span class="num">' + (t.ship ? money(t.ship) : 'مجاني') + '</span></div><div class="sumrow tot"><span>الإجمالي</span><span class="num">' + money(t.total) + '</span></div>' +
      (left > 0 ? '<div class="muted" style="font-size:.82rem">أضف ' + money(left) + ' للحصول على شحن مجاني</div>' : '') + '</div></div>' +
      '<div class="panel"><h3>بيانات العميل</h3><div class="fgrid">' + field('name', 'الاسم الكامل') + field('phone', 'رقم الجوال', 'tel', '05xxxxxxxx') + field('city', 'المدينة') + field('addr', 'العنوان (الحي، الشارع)') +
      '<label class="f">ملاحظات<textarea rows="2" data-f="notes">' + esc(f.notes || '') + '</textarea></label>' +
      (S.settings.onlinePay ? '<fieldset class="paych"><legend>طريقة الدفع</legend><label><input type="radio" name="pay" data-f="pay" value="cod"' + (f.pay !== 'online' ? ' checked' : '') + '> الدفع عند الاستلام</label><label><input type="radio" name="pay" data-f="pay" value="online"' + (f.pay === 'online' ? ' checked' : '') + '> ادفع الآن إلكترونياً (مدى، فيزا، Apple Pay)</label></fieldset>' : '') +
      '<div id="cerr" class="notice" hidden></div>' +
      (S.canWrite ? '<button class="btn" data-act="place">' + (S.settings.onlinePay && f.pay === 'online' ? 'متابعة للدفع' : 'إرسال الطلب') + '</button>' : '<div class="notice" style="margin:0">إرسال الطلب من الموقع متاح للحسابات المصرّح لها فقط. أكمل طلبك عبر واتساب.</div>') +
      (wa ? '<a class="btn wa" href="' + wa + '" target="_blank" rel="noopener" data-act="checkwa">إرسال الطلب عبر واتساب</a>' : '<button class="btn wa" disabled>واتساب غير مفعّل بعد</button>') +
      '</div></div></div>';
  }

  function taxed() { return S.settings.vatRate === undefined || Number(S.settings.vatRate) > 0; }

  /* ---------- render ---------- */
  function route() {
    var h = decodeURIComponent(location.hash.slice(1));
    if (!h) return { n: 'home' };
    if (h === 'cart') return { n: 'cart' };
    if (h === 'all') return { n: 'list', cat: '' };
    if (h.indexOf('cat-') === 0) return { n: 'list', cat: h.slice(4) };
    if (h.indexOf('p-') === 0) return { n: 'pdp', id: h.slice(2) };
    var pm = /^pay-(ok|fail|wait)-(R-[A-Z0-9]{1,8})$/.exec(h);
    if (pm) return { n: 'pay', st: pm[1], no: pm[2] };
    return { n: 'home' };
  }
  function render() {
    var r = route(), v = $('view');
    $('cnt').textContent = cartCount();
    $('nav').innerHTML = '<div class="inner" style="display:flex;gap:6px">' + '<a href="#all" class="' + (r.n === 'list' && !r.cat ? 'on' : '') + '">الكل</a>' + CATS.map(function (c) { return '<a href="#cat-' + c.id + '" class="' + (r.n === 'list' && r.cat === c.id ? 'on' : '') + '">' + c.name + '</a>'; }).join('') + '</div>';
    $('hero').innerHTML = r.n === 'home' ? '<section class="hero wrap"><div class="inner"><h1>أجهزة منزلية جديدة ومستعملة بضمان</h1><p>ثلاجات ومكيفات وغسالات وتلفزيونات وأجهزة مطبخ. اختر جهازك واطلبه من الموقع أو عبر واتساب.</p><a class="cta" href="#all">تصفح المنتجات</a><div class="perks"><span>ضمان على الأجهزة</span><span>' + (taxed() ? 'أسعار بالريال شاملة الضريبة' : 'أسعار بالريال السعودي') + '</span><span>توصيل مجاني فوق 1,500 ر.س</span></div></div></section>' : '';
    var wa = waLink('السلام عليكم، عندي استفسار');
    $('foot').innerHTML = '<div class="inner"><b style="color:#fff;font-family:var(--font-display);font-size:1.2rem">ركن البيت</b><div>أجهزة منزلية جديدة ومستعملة · ' + (taxed() ? 'الأسعار شاملة ضريبة القيمة المضافة ' + S.settings.vatRate + '٪' : 'الأسعار بالريال السعودي') + '</div>' + (wa ? '<div><a href="' + wa + '" target="_blank" rel="noopener">تواصل معنا عبر واتساب</a></div>' : '') + '</div>';
    var notice = S.loadFailed ? '<div class="notice">تعذر تحميل المنتجات. تأكد من اتصالك بالإنترنت ثم حدّث الصفحة.</div>' : '';
    var html;
    if (r.n === 'home') html = vHome();
    else if (r.n === 'list') html = vList(r.cat);
    else if (r.n === 'pdp') html = vProduct(r.id);
    else if (r.n === 'cart') html = vCart();
    else if (r.n === 'pay') html = vPay(r);
    else html = vHome();
    v.innerHTML = notice + html;
    S.dirty = false;
  }
  function softRender() {
    var a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && $('view').contains(a) && a.id !== 'sortSel') { S.dirty = true; return; }
    render();
  }
  document.addEventListener('focusout', function () { if (S.dirty) setTimeout(function () { var a = document.activeElement; if (!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) render(); }, 150); });
  window.addEventListener('hashchange', function () { S.gal = 0; S.pq = 1; S.justOrdered = null; render(); window.scrollTo(0, 0); });

  /* ---------- cart actions ---------- */
  function addToCart(id, n) {
    var p = prod(id); if (!p || p.qty <= 0) return;
    S.cart[id] = Math.min((S.cart[id] || 0) + (n || 1), p.qty); saveCart(); render(); toast('أضفنا ' + p.name + ' للسلة');
  }
  function stepCart(id, d) {
    var p = prod(id), n = (S.cart[id] || 0) + d;
    if (n <= 0) delete S.cart[id]; else S.cart[id] = p ? Math.min(n, Math.max(p.qty, 1)) : n;
    saveCart(); render();
  }
  async function placeOrder() {
    var lines = cartLines(), f = S.form, err = $('cerr');
    var bad = function (m) { err.textContent = m; err.hidden = false; };
    if (!lines.length) return;
    if (!(f.name || '').trim()) return bad('اكتب اسمك الكامل.');
    if (!phoneOk(f.phone || '')) return bad('رقم الجوال غير صحيح. مثال: 0512345678');
    if (!(f.city || '').trim() || !(f.addr || '').trim()) return bad('اكتب المدينة والعنوان.');
    var t = cartTotals(lines), r;
    try {
      var online = !!S.settings.onlinePay && f.pay === 'online';
      r = await api('POST', '/api/orders', { customer: { name: f.name.trim(), phone: f.phone.replace(/\s/g, ''), city: f.city.trim(), addr: f.addr.trim(), notes: (f.notes || '').trim() }, items: lines.map(function (l) { return { id: l.p.id, qty: l.n }; }), pay: online ? 'online' : 'cod' });
    } catch (e) { bad(e.message || 'تعذر إرسال الطلب'); if (e.status === 409 || e.status === 400) refresh(); return; }
    if (r.payUrl) { location.href = r.payUrl; return; }
    S.justOrdered = { no: r.no, wa: waLink(orderText(lines, t, f, r.no)) };
    S.cart = {}; saveCart(); render();
  }

  /* ---------- data ---------- */
  async function api(method, url, body) {
    var opt = { method: method, headers: { 'X-Requested-With': 'rukn' }, credentials: 'same-origin' };
    if (body !== undefined) { opt.body = JSON.stringify(body); opt.headers['Content-Type'] = 'application/json'; }
    var res = await fetch(url, opt), j = null;
    try { j = await res.json(); } catch (e) {}
    if (!res.ok) { var er = new Error((j && j.error) || 'تعذر تنفيذ الطلب'); er.status = res.status; throw er; }
    return j;
  }
  async function refresh() {
    try {
      var a = await api('GET', '/api/products'), s2 = await api('GET', '/api/settings');
      S.products = a.products; S.settings = s2; S.loadFailed = false;
    } catch (e) { if (!S.loaded) S.loadFailed = true; }
    S.loaded = true; softRender();
  }

  /* ---------- events ---------- */
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]'); if (!b || b.tagName === 'SELECT') return;
    var a = b.dataset.act, id = b.dataset.id, v = b.dataset.v;
    if (a === 'add') addToCart(id, 1);
    else if (a === 'addq') addToCart(id, S.pq || 1);
    else if (a === 'pq') { var p = prod(route().id); S.pq = Math.max(1, Math.min((S.pq || 1) + Number(v), p ? Math.max(p.qty, 1) : 99)); render(); }
    else if (a === 'gal') { S.gal = Number(v); render(); }
    else if (a === 'cond') { S.cond = v; render(); }
    else if (a === 'inc') stepCart(id, 1);
    else if (a === 'dec') stepCart(id, -1);
    else if (a === 'rm') { delete S.cart[id]; saveCart(); render(); }
    else if (a === 'place') { b.disabled = true; placeOrder().then(function () { b.disabled = false; }); }
  });
  document.addEventListener('change', function (e) { if (e.target.id === 'sortSel') { S.sort = e.target.value; render(); } });
  document.addEventListener('input', function (e) {
    var el = e.target;
    if (el.dataset && el.dataset.f) { S.form[el.dataset.f] = el.value; saveForm(); if (el.dataset.f === 'pay') render(); }
    if (el.id === 'q') { S.q = el.value.trim(); if (route().n !== 'list') location.hash = '#all'; else render(); }
  });

  render();
  refresh();
  setInterval(function () { if (!document.hidden) refresh(); }, 30000);
})();
