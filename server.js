'use strict';
/**
 * ركن البيت - المتجر ولوحة الإدارة
 * بدون أي حزم خارجية: Node.js 22.13 أو أحدث + SQLite المدمج.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const STORE_TZ = process.env.STORE_TZ || 'Asia/Riyadh';
const TRUST_PROXY = process.env.TRUST_PROXY !== '0';
const BACKUP_KEEP = Number(process.env.BACKUP_KEEP) || 30;
const SESSION_MS = 7 * 24 * 3600 * 1000;

const CATS = ['fridge', 'ac', 'washer', 'tv', 'oven', 'freezer', 'vacuum', 'small'];
const STATUSES = ['جديد', 'قيد التجهيز', 'تم الشحن', 'تم التسليم', 'ملغي'];
const EXP_CATS = ['إيجار', 'نقل', 'صيانة', 'رواتب', 'كهرباء ومياه', 'تسويق', 'مسحوبات شريك', 'أخرى'];
const DRAW = 'مسحوبات شريك';
const SHIP = 50;
const FREE_OVER = 1500;

for (const d of [DATA_DIR, UPLOAD_DIR, BACKUP_DIR]) fs.mkdirSync(d, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'store.db'));
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, hash TEXT NOT NULL, active INTEGER DEFAULT 1, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, brand TEXT DEFAULT '', cat TEXT NOT NULL, cond TEXT NOT NULL DEFAULT 'new',
  unit_no TEXT, cond_note TEXT DEFAULT '', price REAL NOT NULL, old_price REAL, cost REAL NOT NULL DEFAULT 0,
  qty INTEGER NOT NULL DEFAULT 0, min_qty INTEGER NOT NULL DEFAULT 2, warranty TEXT DEFAULT '', size TEXT DEFAULT '',
  capacity TEXT DEFAULT '', power TEXT DEFAULT '', specs_text TEXT DEFAULT '', descr TEXT DEFAULT '', images TEXT DEFAULT '[]',
  hidden INTEGER DEFAULT 0, sold INTEGER DEFAULT 0, created_at INTEGER NOT NULL, demo INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS products_unit_no ON products(unit_no) WHERE unit_no IS NOT NULL;
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, name TEXT, phone TEXT, city TEXT, addr TEXT, notes TEXT, items TEXT NOT NULL,
  sub REAL, ship REAL, total REAL, status TEXT NOT NULL, source TEXT NOT NULL, created_at INTEGER NOT NULL, sale_id TEXT, delivered_at INTEGER
);
CREATE TABLE IF NOT EXISTS sales (
  id TEXT PRIMARY KEY, invoice_no INTEGER UNIQUE NOT NULL, order_id TEXT, customer_name TEXT, customer_phone TEXT, items TEXT NOT NULL,
  revenue REAL, cost REAL, profit REAL, ship REAL DEFAULT 0, total REAL, paid REAL DEFAULT 0, method TEXT, day TEXT, at INTEGER, by_user TEXT
);
CREATE TABLE IF NOT EXISTS payments (id TEXT PRIMARY KEY, sale_id TEXT NOT NULL, amount REAL, method TEXT, day TEXT, at INTEGER, by_user TEXT);
CREATE TABLE IF NOT EXISTS expenses (id TEXT PRIMARY KEY, title TEXT, category TEXT, amount REAL, day TEXT, at INTEGER, account TEXT NOT NULL DEFAULT 'partnership', partner_id TEXT, by_user TEXT);
CREATE TABLE IF NOT EXISTS purchases (id TEXT PRIMARY KEY, product_id TEXT, name TEXT, qty INTEGER, unit REAL, total REAL, day TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS customers (phone TEXT PRIMARY KEY, name TEXT, city TEXT, addr TEXT, notes TEXT DEFAULT '', created_at INTEGER);
CREATE TABLE IF NOT EXISTS partners (id TEXT PRIMARY KEY, name TEXT NOT NULL, share REAL NOT NULL DEFAULT 0, active INTEGER DEFAULT 1);
`);
/* ترقية قاعدة البيانات القديمة: أعمدة الدفع الإلكتروني في الطلبات (تُضاف مرة واحدة ولا تمس البيانات الموجودة) */
(function migrate() {
  const cols = db.prepare('PRAGMA table_info(orders)').all().map((c) => c.name);
  const add = { pay_method: "TEXT NOT NULL DEFAULT 'cod'", pay_status: "TEXT NOT NULL DEFAULT ''", pay_ref: 'TEXT', paid_online: 'REAL NOT NULL DEFAULT 0' };
  for (const k of Object.keys(add)) if (!cols.includes(k)) db.exec('ALTER TABLE orders ADD COLUMN ' + k + ' ' + add[k]);
  db.exec('CREATE INDEX IF NOT EXISTS orders_pay_ref ON orders(pay_ref) WHERE pay_ref IS NOT NULL');
  // المرتجعات: إجمالي المرتجع على كل فاتورة + جدول إشعارات الدائن
  if (!db.prepare('PRAGMA table_info(sales)').all().some((c) => c.name === 'returned')) db.exec('ALTER TABLE sales ADD COLUMN returned REAL NOT NULL DEFAULT 0');
  db.exec(`CREATE TABLE IF NOT EXISTS returns (
    id TEXT PRIMARY KEY, credit_no INTEGER UNIQUE NOT NULL, sale_id TEXT NOT NULL, items TEXT NOT NULL,
    amount REAL NOT NULL, cost REAL NOT NULL DEFAULT 0, profit REAL NOT NULL DEFAULT 0, ship REAL NOT NULL DEFAULT 0,
    refund REAL NOT NULL DEFAULT 0, from_due REAL NOT NULL DEFAULT 0, method TEXT, reason TEXT DEFAULT '', restock INTEGER DEFAULT 1,
    day TEXT, at INTEGER, by_user TEXT
  ); CREATE INDEX IF NOT EXISTS returns_sale ON returns(sale_id);`);
})();

/* ---------- الدفع الإلكتروني (ميسر) — مطفأ افتراضياً ---------- */
const MOYASAR_KEY = String(process.env.MOYASAR_SECRET_KEY || '').trim();
const MOYASAR_API = String(process.env.MOYASAR_API || 'https://api.moyasar.com/v1').replace(/\/+$/, '');
const PUBLIC_URL = (function () {
  const u = String(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (!u) return '';
  try {
    const x = new URL(u);
    const local = x.hostname === 'localhost' || x.hostname === '127.0.0.1';
    if (x.protocol === 'https:' || (local && x.protocol === 'http:')) return x.origin;
  } catch (_) {}
  console.error('PUBLIC_URL غير صحيح (يجب أن يبدأ بـ https://). الدفع الإلكتروني لن يعمل.');
  return '';
})();
const PAY_READY = /^sk_(test|live)_\S+$/.test(MOYASAR_KEY) && !!PUBLIC_URL;
if (MOYASAR_KEY && !PAY_READY) console.error('الدفع الإلكتروني غير جاهز: تأكد من MOYASAR_SECRET_KEY و PUBLIC_URL.');
const VAT_NO_RE = /^3\d{13}3$/;

/* ---------- helpers ---------- */
const all = (sql, ...p) => db.prepare(sql).all(...p);
const one = (sql, ...p) => db.prepare(sql).get(...p);
const run = (sql, ...p) => db.prepare(sql).run(...p);
let txDepth = 0;
function tx(fn) {
  if (txDepth > 0) return fn();
  db.exec('BEGIN IMMEDIATE'); txDepth++;
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch (_) {} throw e; } finally { txDepth--; }
}
const getSetting = (k, d) => { const r = one('SELECT value FROM settings WHERE key = ?', k); return r ? r.value : (d === undefined ? null : d); };
const setSetting = (k, v) => run('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, String(v));
function nextSeq(k) { const n = Number(getSetting(k, '0')) + 1; setSetting(k, n); return n; }
const rid = (n = 8) => crypto.randomBytes(n).toString('hex');
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: STORE_TZ });
const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : NaN; };
const round2 = (n) => Math.round(n * 100) / 100;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const bad = (m) => new HttpError(400, m);
function normPhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (/^05\d{8}$/.test(d)) d = '966' + d.slice(1);
  else if (/^5\d{8}$/.test(d)) d = '966' + d;
  return d;
}

/* ---------- passwords, users, sessions ---------- */
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return salt.toString('hex') + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}
function checkPassword(pw, stored) {
  if (!stored) return false;
  const [s, h] = stored.split(':');
  const a = crypto.scryptSync(String(pw), Buffer.from(s, 'hex'), 64), b = Buffer.from(h, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
(function initAdmin() {
  const username = String(process.env.ADMIN_USERNAME || 'admin').toLowerCase(), envPw = process.env.ADMIN_PASSWORD;
  if (!one('SELECT id FROM users LIMIT 1')) {
    let pw = envPw && envPw.length >= 8 ? envPw : null, generated = false;
    if (!pw) { pw = crypto.randomBytes(9).toString('base64url'); generated = true; }
    run('INSERT INTO users(id, username, name, role, hash, active, created_at) VALUES(?,?,?,?,?,1,?)', 'u' + rid(4), username, 'المدير', 'manager', hashPassword(pw), Date.now());
    if (generated) {
      console.log('==========================================================');
      console.log(' لم تُحدد ADMIN_PASSWORD. بيانات دخول المدير المؤقتة:');
      console.log('   اسم المستخدم: ' + username + '   كلمة المرور: ' + pw);
      console.log(' غيّر كلمة المرور من لوحة الإدارة بعد أول دخول.');
      console.log('==========================================================');
    } else console.log('تم إنشاء حساب المدير: ' + username);
  } else if (envPw && envPw.length >= 8 && process.env.RESET_ADMIN_PASSWORD === '1') {
    const u = one('SELECT id FROM users WHERE username = ?', username);
    if (u) { run('UPDATE users SET hash = ?, active = 1 WHERE id = ?', hashPassword(envPw), u.id); run('DELETE FROM sessions WHERE user_id = ?', u.id); console.log('تمت إعادة ضبط كلمة مرور ' + username); }
  }
})();
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
function newSession(userId) {
  const t = crypto.randomBytes(32).toString('hex');
  run('INSERT INTO sessions(token_hash, user_id, expires) VALUES(?,?,?)', sha(t), userId, Date.now() + SESSION_MS);
  return t;
}
function parseCookies(req) {
  const o = {};
  String(req.headers.cookie || '').split(';').forEach((p) => { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return o;
}
function userOf(req) {
  const t = parseCookies(req).rukn_sid;
  if (!t) return null;
  const r = one('SELECT u.id, u.username, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires > ? AND u.active = 1', sha(t), Date.now());
  return r || null;
}
setInterval(() => { try { run('DELETE FROM sessions WHERE expires < ?', Date.now()); } catch (_) {} }, 3600 * 1000).unref();

/* ---------- rate limit ---------- */
const buckets = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset < now) { b = { n: 0, reset: now + windowMs }; buckets.set(key, b); }
  return ++b.n > max;
}
setInterval(() => { const n = Date.now(); for (const [k, b] of buckets) if (b.reset < n) buckets.delete(k); }, 600 * 1000).unref();
function ipOf(req) {
  if (TRUST_PROXY) { const x = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim(); if (x) return x; }
  return req.socket.remoteAddress || 'unknown';
}

/* ---------- http helpers ---------- */
const SEC = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};
function send(res, code, body, headers) { res.writeHead(code, Object.assign({}, SEC, headers || {})); res.end(body); }
function json(res, code, obj, headers) {
  send(res, code, JSON.stringify(obj), Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers || {}));
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(new HttpError(413, 'الحجم كبير')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req) {
  const b = await readBody(req, 200 * 1024);
  if (!b.length) return {};
  try { const o = JSON.parse(b.toString('utf8')); if (o && typeof o === 'object') return o; } catch (_) {}
  throw bad('بيانات غير صالحة');
}

/* ---------- mappers ---------- */
function mapProduct(r, withCost) {
  const o = {
    id: r.id, name: r.name, brand: r.brand, cat: r.cat, cond: r.cond, unitNo: r.unit_no || '', condNote: r.cond_note, price: r.price, oldPrice: r.old_price || undefined,
    qty: r.qty, minQty: r.min_qty, warranty: r.warranty, size: r.size, capacity: r.capacity, power: r.power,
    specsText: r.specs_text, desc: r.descr, images: JSON.parse(r.images || '[]'), hidden: !!r.hidden, sold: r.sold, createdAt: r.created_at
  };
  if (withCost) { o.cost = r.cost; o.demo = !!r.demo; }
  return o;
}
function mapOrder(r) {
  return { id: r.id, no: 'R-' + r.id.slice(-5).toUpperCase(), customer: { name: r.name, phone: r.phone, city: r.city, addr: r.addr, notes: r.notes }, items: JSON.parse(r.items),
    sub: r.sub, ship: r.ship, total: r.total, status: r.status, source: r.source, createdAt: r.created_at, saleId: r.sale_id, deliveredAt: r.delivered_at,
    payMethod: r.pay_method || 'cod', payStatus: r.pay_status || '' };
}
function mapSale(r, pays, withProfit, rets) {
  const items = JSON.parse(r.items), returned = r.returned || 0;
  const o = { id: r.id, invoiceNo: r.invoice_no, orderId: r.order_id, customerName: r.customer_name, customerPhone: r.customer_phone, ship: r.ship, total: r.total, paid: r.paid,
    returned, net: round2(r.total - returned), due: round2(r.total - returned - r.paid),
    method: r.method, day: r.day, at: r.at, payments: pays || [] };
  rets = rets || [];
  const back = returnedQty(rets);
  o.items = items.map((i, n) => { const x = { id: i.id, name: i.name, unitNo: i.unitNo, price: i.price, qty: i.qty, returnedQty: back[n] || 0 }; if (withProfit) x.cost = i.cost; return x; });
  o.shipReturned = rets.some((x) => x.ship > 0);
  o.returns = rets.map((x) => ({ id: x.id, creditNo: x.credit_no, amount: x.amount, refund: x.refund, method: x.method, day: x.day, at: x.at }));
  if (withProfit) { o.revenue = r.revenue; o.cost = r.cost; o.profit = r.profit; }
  return o;
}
/** كم رجع من كل سطر في الفاتورة (حسب ترتيب السطر) */
function returnedQty(rets) { const m = {}; rets.forEach((x) => JSON.parse(x.items).forEach((l) => { m[l.line] = (m[l.line] || 0) + l.qty; })); return m; }
const retsBySale = () => { const m = {}; all('SELECT * FROM returns ORDER BY at').forEach((x) => { (m[x.sale_id] = m[x.sale_id] || []).push(x); }); return m; };
const paysBySale = () => { const m = {}; all('SELECT * FROM payments ORDER BY at').forEach((p) => { (m[p.sale_id] = m[p.sale_id] || []).push({ id: p.id, amount: p.amount, method: p.method, day: p.day, at: p.at }); }); return m; };

/* ---------- validation ---------- */
const IMG_RE = /^[a-f0-9]{16}\.(jpg|png|webp)$/;
function cleanProduct(b, existing) {
  const name = str(b.name, 120);
  const price = num(b.price), cost = num(b.cost == null || b.cost === '' ? 0 : b.cost);
  let qty = Math.floor(num(b.qty)); const minQty = Math.floor(num(b.minQty == null ? 2 : b.minQty));
  if (!name) throw bad('اسم الجهاز مطلوب');
  if (!(price > 0) || price > 10000000) throw bad('سعر البيع غير صحيح');
  if (!(cost >= 0)) throw bad('سعر الشراء غير صحيح');
  if (!(qty >= 0) || qty > 100000) throw bad('الكمية غير صحيحة');
  if (!CATS.includes(b.cat)) throw bad('القسم غير صحيح');
  const cond = b.cond === 'used' ? 'used' : 'new';
  if (cond === 'used') qty = qty > 0 ? 1 : 0;
  const old = num(b.oldPrice);
  const images = Array.isArray(b.images) ? b.images.filter((x) => typeof x === 'string' && IMG_RE.test(x)).slice(0, 8) : [];
  let unit = cond === 'used' ? str(b.unitNo, 30) : '';
  if (cond === 'used' && !unit) unit = (existing && existing.unit_no) || 'U-' + String(nextSeq('unit_seq')).padStart(4, '0');
  return {
    name, brand: str(b.brand, 60), cat: b.cat, cond, unit_no: unit || null, cond_note: str(b.condNote, 80), price, old_price: old > price ? old : null, cost, qty,
    min_qty: minQty >= 0 ? minQty : 2, warranty: str(b.warranty, 80), size: str(b.size, 80), capacity: str(b.capacity, 80), power: str(b.power, 80),
    specs_text: str(b.specsText, 1500), descr: str(b.desc, 3000), images: JSON.stringify(images), hidden: b.hidden ? 1 : 0
  };
}
const PHONE_RE = /^(05\d{8}|\+?9665\d{8})$/;
function cleanCustomer(c) {
  c = c || {};
  const phone = str(c.phone, 20).replace(/\s/g, '');
  if (str(c.name, 80).length < 2) throw bad('اكتب اسمك الكامل');
  if (!PHONE_RE.test(phone)) throw bad('رقم الجوال غير صحيح. مثال: 0512345678');
  return { name: str(c.name, 80), phone, city: str(c.city, 60), addr: str(c.addr, 200), notes: str(c.notes, 500) };
}
function upsertCustomer(c) {
  const key = normPhone(c.phone); if (!key) return '';
  run('INSERT INTO customers(phone, name, city, addr, notes, created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(phone) DO UPDATE SET name = excluded.name, city = CASE WHEN excluded.city != \'\' THEN excluded.city ELSE city END, addr = CASE WHEN excluded.addr != \'\' THEN excluded.addr ELSE addr END',
    key, c.name || '', c.city || '', c.addr || '', '', Date.now());
  return key;
}

/* ---------- business logic ---------- */
function createOrder(customer, lines, source) {
  return tx(() => {
    const items = [];
    for (const l of lines) {
      const p = one('SELECT * FROM products WHERE id = ?', String(l.id));
      const q = Math.floor(num(l.qty));
      if (!p || (source === 'site' && (p.hidden || (p.cond === 'used' && p.qty <= 0)))) throw bad('أحد المنتجات غير متوفر');
      if (!(q >= 1) || q > 99) throw bad('كمية غير صحيحة');
      if (p.cond === 'used' && q > 1) throw bad('الجهاز المستعمل قطعة واحدة فقط');
      if (source === 'site' && q > p.qty) throw new HttpError(409, 'الكمية المطلوبة من «' + p.name + '» غير متوفرة');
      const price = source === 'admin' && num(l.price) >= 0 ? num(l.price) : p.price;
      items.push({ id: p.id, name: p.name, unitNo: p.unit_no || '', price, qty: q });
    }
    if (!items.length) throw bad('السلة فارغة');
    const sub = round2(items.reduce((a, i) => a + i.price * i.qty, 0));
    const ship = source === 'site' && sub < FREE_OVER ? SHIP : 0;
    const id = rid(4);
    run('INSERT INTO orders(id, name, phone, city, addr, notes, items, sub, ship, total, status, source, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, customer.name, customer.phone, customer.city, customer.addr, customer.notes, JSON.stringify(items), sub, ship, sub + ship, 'جديد', source, Date.now());
    return { id, no: 'R-' + id.slice(-5).toUpperCase(), total: sub + ship };
  });
}
/** إنشاء عملية بيع (يجب استدعاؤها داخل tx) */
function makeSale({ name, phone, items, ship, method, paid, payVia, orderId, by, allowOnline }) {
  if (!['cash', 'transfer', 'credit'].includes(method) && !(method === 'online' && allowOnline)) throw bad('طريقة الدفع غير صحيحة');
  const lines = []; let revenue = 0, cost = 0;
  for (const it of items) {
    const p = one('SELECT * FROM products WHERE id = ?', it.id);
    if (!p) throw bad('منتج غير موجود في عملية البيع');
    if (p.qty < it.qty) throw new HttpError(409, 'المخزون غير كافٍ لـ «' + p.name + '»' + (p.cond === 'used' ? ' (الجهاز المستعمل بيع أو غير متوفر)' : '. المتوفر: ' + p.qty));
    lines.push({ id: p.id, name: p.name, unitNo: p.unit_no || '', price: it.price, cost: p.cost, qty: it.qty });
    revenue += it.price * it.qty; cost += p.cost * it.qty;
    run('UPDATE products SET qty = qty - ?, sold = sold + ? WHERE id = ?', it.qty, it.qty, p.id);
  }
  revenue = round2(revenue); cost = round2(cost);
  ship = round2(ship || 0);
  const total = round2(revenue + ship);
  let pd = method === 'credit' ? round2(num(paid) >= 0 ? num(paid) : 0) : total;
  if (pd > total) throw bad('المبلغ المدفوع أكبر من إجمالي الفاتورة');
  const cust = { name: str(name, 80), phone: str(phone, 20) };
  if (method === 'credit' && (!normPhone(cust.phone) || !cust.name)) throw bad('البيع الآجل يتطلب اسم العميل ورقم جواله');
  if (cust.phone) upsertCustomer(cust);
  const id = 's' + rid(5), invoiceNo = nextSeq('invoice_seq'), day = today();
  run('INSERT INTO sales(id, invoice_no, order_id, customer_name, customer_phone, items, revenue, cost, profit, ship, total, paid, method, day, at, by_user) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id, invoiceNo, orderId || null, cust.name || 'عميل نقدي', normPhone(cust.phone), JSON.stringify(lines), revenue, cost, round2(revenue - cost), ship, total, pd, method, day, Date.now(), by || null);
  if (pd > 0) run('INSERT INTO payments(id, sale_id, amount, method, day, at, by_user) VALUES(?,?,?,?,?,?,?)', 'y' + rid(5), id, pd, method === 'credit' ? (payVia === 'transfer' ? 'transfer' : 'cash') : method, day, Date.now(), by || null);
  return { id, invoiceNo, total, paid: pd };
}
function addPayment(saleId, amount, method, by) {
  return tx(() => {
    const s = one('SELECT * FROM sales WHERE id = ?', saleId);
    if (!s) throw new HttpError(404, 'الفاتورة غير موجودة');
    const a = round2(num(amount));
    if (!(a > 0)) throw bad('المبلغ غير صحيح');
    if (a > round2(s.total - (s.returned || 0) - s.paid) + 0.001) throw bad('المبلغ أكبر من المتبقي على الفاتورة');
    if (!['cash', 'transfer'].includes(method)) throw bad('طريقة الدفع غير صحيحة');
    run('INSERT INTO payments(id, sale_id, amount, method, day, at, by_user) VALUES(?,?,?,?,?,?,?)', 'y' + rid(5), saleId, a, method, today(), Date.now(), by);
    run('UPDATE sales SET paid = paid + ? WHERE id = ?', a, saleId);
  });
}
function setStatus(id, status) {
  if (!STATUSES.includes(status) || status === 'تم التسليم') throw bad('حالة غير صحيحة');
  return tx(() => {
    const o = one('SELECT * FROM orders WHERE id = ?', id);
    if (!o) throw new HttpError(404, 'الطلب غير موجود');
    if (o.status === 'تم التسليم') throw new HttpError(409, 'تم تسليم الطلب وتسجيل فاتورته، لا يمكن تغيير حالته');
    run('UPDATE orders SET status = ? WHERE id = ?', status, id);
  });
}
function deliverOrder(id, b, by) {
  return tx(() => {
    const o = one('SELECT * FROM orders WHERE id = ?', id);
    if (!o) throw new HttpError(404, 'الطلب غير موجود');
    if (o.status === 'تم التسليم') throw new HttpError(409, 'تم تسليم هذا الطلب مسبقاً');
    if (o.status === 'ملغي') throw new HttpError(409, 'الطلب ملغي');
    // طلب مدفوع إلكترونياً: يُسجل البيع "إلكتروني" ومدفوعاً بالكامل مهما كان الاختيار في الشاشة
    const paidOnline = o.pay_method === 'online' && o.pay_status === 'paid';
    const s = makeSale({ name: o.name, phone: o.phone, items: JSON.parse(o.items), ship: o.ship, method: paidOnline ? 'online' : (b.method || 'cash'), paid: b.paid, payVia: b.payVia, orderId: o.id, by, allowOnline: paidOnline });
    run('UPDATE orders SET status = ?, sale_id = ?, delivered_at = ? WHERE id = ?', 'تم التسليم', s.id, Date.now(), id);
    return s;
  });
}

/* ---------- المرتجعات (إشعار دائن) ----------
 * قيمة المرتجع تُخصم أولاً من المتبقي على العميل (في البيع الآجل)، والباقي يُرد له نقداً أو تحويلاً أو إلكترونياً.
 * المرتجع يُسجل في يوم الإرجاع، فينقص من مبيعات وأرباح ذلك اليوم في التقارير دون تعديل الفاتورة الأصلية. */
function makeReturn(saleId, b, by) {
  return tx(() => {
    const s = one('SELECT * FROM sales WHERE id = ?', saleId);
    if (!s) throw new HttpError(404, 'الفاتورة غير موجودة');
    const lines = JSON.parse(s.items), prev = all('SELECT * FROM returns WHERE sale_id = ?', s.id), back = returnedQty(prev);
    const want = Array.isArray(b.items) ? b.items : [];
    const picked = []; let value = 0, cost = 0;
    const seen = new Set();
    for (const w of want) {
      const n = Math.floor(num(w.line)), q = Math.floor(num(w.qty));
      if (!(n >= 0 && n < lines.length) || seen.has(n)) throw bad('سطر غير صحيح في المرتجع');
      seen.add(n);
      if (!(q >= 0)) throw bad('كمية المرتجع غير صحيحة');
      if (q === 0) continue;
      const l = lines[n], left = l.qty - (back[n] || 0);
      if (q > left) throw bad('كمية المرتجع من «' + l.name + '» أكبر من المتبقي (' + left + ')');
      picked.push({ line: n, id: l.id, name: l.name, unitNo: l.unitNo || '', price: l.price, cost: l.cost, qty: q });
      value += l.price * q; cost += (l.cost || 0) * q;
    }
    if (!picked.length) throw bad('اختر جهازاً واحداً على الأقل للإرجاع');
    value = round2(value); cost = round2(cost);
    let ship = 0;
    if (b.refundShip) {
      const allBack = lines.every((l, n) => (back[n] || 0) + (picked.find((p) => p.line === n) || { qty: 0 }).qty >= l.qty);
      if (!(s.ship > 0)) throw bad('لا يوجد شحن في هذه الفاتورة');
      if (prev.some((x) => x.ship > 0)) throw bad('تم إرجاع الشحن مسبقاً');
      if (!allBack) throw bad('إرجاع الشحن فقط عند إرجاع كل الأجهزة');
      ship = round2(s.ship);
    }
    const amount = round2(value + ship);
    const due = Math.max(0, round2(s.total - (s.returned || 0) - s.paid));
    const fromDue = round2(Math.min(amount, due)), refund = round2(amount - fromDue);
    let method = 'due';
    if (refund > 0) {
      method = String(b.method || '');
      const okMethods = ['cash', 'transfer'].concat(s.method === 'online' ? ['online'] : []);
      if (!okMethods.includes(method)) throw bad('اختر طريقة رد المبلغ للعميل');
    }
    const restock = b.restock === false || b.restock === 0 || b.restock === '0' ? 0 : 1;
    if (restock) for (const p of picked) {
      const pr = one('SELECT id, cond FROM products WHERE id = ?', p.id);
      if (!pr) continue; // المنتج محذوف: لا يمكن إرجاعه للمخزون
      if (pr.cond === 'used') run('UPDATE products SET qty = 1, sold = MAX(sold - 1, 0) WHERE id = ?', pr.id);
      else run('UPDATE products SET qty = qty + ?, sold = MAX(sold - ?, 0) WHERE id = ?', p.qty, p.qty, pr.id);
    }
    const id = 'r' + rid(5), creditNo = nextSeq('credit_seq'), day = today(), at = Date.now();
    run('INSERT INTO returns(id, credit_no, sale_id, items, amount, cost, profit, ship, refund, from_due, method, reason, restock, day, at, by_user) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, creditNo, s.id, JSON.stringify(picked), amount, cost, round2(value - cost), ship, refund, fromDue, method, str(b.reason, 200), restock, day, at, by || null);
    run('UPDATE sales SET returned = returned + ?, paid = paid - ? WHERE id = ?', amount, refund, s.id);
    if (refund > 0) run('INSERT INTO payments(id, sale_id, amount, method, day, at, by_user) VALUES(?,?,?,?,?,?,?)', 'y' + rid(5), s.id, -refund, method, day, at, by || null);
    return { id, creditNo, amount, refund, fromDue, method };
  });
}

/* ---------- الدفع الإلكتروني: إنشاء فاتورة ميسر والتحقق منها ---------- */
const onlinePayOn = () => PAY_READY && getSetting('online_pay', '0') === '1';
async function moyasar(method, p, body) {
  const r = await fetch(MOYASAR_API + p, {
    method,
    headers: { Authorization: 'Basic ' + Buffer.from(MOYASAR_KEY + ':').toString('base64'), 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000)
  });
  let j = null; try { j = await r.json(); } catch (_) {}
  if (!r.ok || !j) { const e = new Error('ميسر: ' + r.status + ' ' + (j && (j.message || j.type) || '')); e.status = r.status; throw e; }
  return j;
}
async function startOnlinePayment(order) {
  const halalas = Math.round(order.total * 100);
  const back = PUBLIC_URL + '/pay/return?o=' + encodeURIComponent(order.id);
  const inv = await moyasar('POST', '/invoices', {
    amount: halalas, currency: 'SAR', description: 'طلب ' + order.no + ' - ' + getSetting('store_name', 'ركن البيت'),
    success_url: back, back_url: back, callback_url: PUBLIC_URL + '/pay/webhook',
    expired_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString()
  });
  if (!inv.id || !/^https:\/\//.test(String(inv.url || '')) && !MOYASAR_API.startsWith('http://localhost')) throw new Error('رد غير متوقع من ميسر');
  run('UPDATE orders SET pay_ref = ? WHERE id = ?', String(inv.id), order.id);
  return String(inv.url);
}
/** يسأل ميسر عن حالة الفاتورة ولا يثق بأي بيانات قادمة من المتصفح. يرجع: paid | failed | pending */
async function verifyOrderPayment(orderId) {
  const o = one('SELECT * FROM orders WHERE id = ?', orderId);
  if (!o || o.pay_method !== 'online' || !o.pay_ref) return { status: '', order: o };
  if (o.pay_status === 'paid') return { status: 'paid', order: o };
  if (!PAY_READY) return { status: o.pay_status || 'pending', order: o };
  const inv = await moyasar('GET', '/invoices/' + encodeURIComponent(o.pay_ref));
  let st = 'pending';
  if (inv.status === 'paid') {
    if (inv.currency === 'SAR' && Number(inv.amount) === Math.round(o.total * 100)) st = 'paid';
    else { console.error('مبلغ الدفع لا يطابق الطلب ' + o.id + ': ' + inv.amount + ' ' + inv.currency); st = 'mismatch'; }
  } else if (['failed', 'canceled', 'expired', 'voided'].includes(inv.status)) st = 'failed';
  if (st === 'paid') run("UPDATE orders SET pay_status = 'paid', paid_online = ? WHERE id = ? AND pay_status != 'paid'", o.total, o.id);
  else if (st !== o.pay_status) run('UPDATE orders SET pay_status = ? WHERE id = ? AND pay_status != \'paid\'', st, o.id);
  return { status: st, order: o };
}

/* ---------- فاتورة هيئة الزكاة (المرحلة الأولى): رمز QR بصيغة TLV ---------- */
function zatcaTlv(fields) {
  const parts = [];
  fields.forEach((v, i) => {
    const b = Buffer.from(String(v), 'utf8');
    if (b.length > 255) throw new Error('حقل طويل في رمز الفاتورة');
    parts.push(Buffer.from([i + 1, b.length]), b);
  });
  return Buffer.concat(parts).toString('base64');
}

/* ---------- reports ---------- */
function report(group, from, to) {
  const key = { day: 'day', month: 'substr(day,1,7)', year: 'substr(day,1,4)' }[group];
  if (!key) throw bad('نوع التقرير غير صحيح');
  if (!DAY_RE.test(from) || !DAY_RE.test(to)) throw bad('التاريخ غير صحيح');
  const sales = all(`SELECT ${key} AS k, COUNT(*) AS n, SUM(total) AS total, SUM(revenue) AS revenue, SUM(cost) AS cost, SUM(profit) AS profit FROM sales WHERE day BETWEEN ? AND ? GROUP BY k`, from, to);
  const exps = all(`SELECT ${key} AS k, SUM(amount) AS amt FROM expenses WHERE account = 'partnership' AND category != ? AND day BETWEEN ? AND ? GROUP BY k`, DRAW, from, to);
  const rets = all(`SELECT ${key} AS k, COUNT(*) AS n, SUM(amount) AS total, SUM(amount - ship) AS revenue, SUM(cost) AS cost, SUM(profit) AS profit FROM returns WHERE day BETWEEN ? AND ? GROUP BY k`, from, to);
  const rows = {};
  const blank = (k) => ({ key: k, sales: 0, total: 0, revenue: 0, cost: 0, profit: 0, expenses: 0, returns: 0, returnsN: 0 });
  sales.forEach((r) => { rows[r.k] = Object.assign(blank(r.k), { sales: r.n, total: r.total, revenue: r.revenue, cost: r.cost, profit: r.profit }); });
  exps.forEach((r) => { (rows[r.k] = rows[r.k] || blank(r.k)).expenses = r.amt; });
  // المرتجعات تنقص من مبيعات وأرباح يوم الإرجاع
  rets.forEach((r) => { const x = (rows[r.k] = rows[r.k] || blank(r.k)); x.total = round2(x.total - r.total); x.revenue = round2(x.revenue - r.revenue); x.cost = round2(x.cost - r.cost); x.profit = round2(x.profit - r.profit); x.returns = r.total; x.returnsN = r.n; });
  const series = Object.values(rows).sort((a, b) => (a.key < b.key ? 1 : -1));
  series.forEach((r) => { r.net = round2(r.profit - r.expenses); });
  const t = series.reduce((a, r) => { a.sales += r.sales; a.total += r.total; a.revenue += r.revenue; a.cost += r.cost; a.profit += r.profit; a.expenses += r.expenses; a.returns += r.returns; a.returnsN += r.returnsN; return a; }, { sales: 0, total: 0, revenue: 0, cost: 0, profit: 0, expenses: 0, returns: 0, returnsN: 0 });
  ['total', 'revenue', 'cost', 'profit', 'expenses', 'returns'].forEach((k) => { t[k] = round2(t[k]); });
  t.net = round2(t.profit - t.expenses);
  const collected = all('SELECT method, SUM(amount) AS amt FROM payments WHERE day BETWEEN ? AND ? GROUP BY method', from, to);
  const byMethod = all('SELECT method, COUNT(*) AS n, SUM(total) AS total FROM sales WHERE day BETWEEN ? AND ? GROUP BY method', from, to);
  const expByCat = all('SELECT category, SUM(amount) AS amt FROM expenses WHERE account = \'partnership\' AND category != ? AND day BETWEEN ? AND ? GROUP BY category ORDER BY amt DESC', DRAW, from, to);
  const personal = all('SELECT category, SUM(amount) AS amt FROM expenses WHERE account = \'personal\' AND day BETWEEN ? AND ? GROUP BY category ORDER BY amt DESC', from, to);
  const draws = all('SELECT partner_id, SUM(amount) AS amt FROM expenses WHERE category = ? AND day BETWEEN ? AND ? GROUP BY partner_id', DRAW, from, to);
  const partners = all('SELECT * FROM partners WHERE active = 1').map((p) => {
    const d = (draws.filter((x) => x.partner_id === p.id)[0] || {}).amt || 0, share = round2(t.net * p.share / 100);
    return { id: p.id, name: p.name, pct: p.share, share, drawings: d, remaining: round2(share - d) };
  });
  const rec = one('SELECT COALESCE(SUM(total - returned - paid), 0) AS due, COUNT(*) AS n FROM sales WHERE total - returned - paid > 0.001');
  return { group, from, to, series, totals: t, collected, byMethod, expByCat, personal, personalTotal: personal.reduce((a, r) => a + r.amt, 0), partners, receivables: { due: round2(rec.due), invoices: rec.n } };
}

/* ---------- backups ---------- */
const BK_RE = /^store-\d{8}-\d{6}(-manual)?\.db$/;
function stamp() { return new Date().toLocaleString('sv-SE', { timeZone: STORE_TZ }).replace(/[-: ]/g, '').replace(/^(\d{8})(\d{6})$/, '$1-$2'); }
function listBackups() {
  return fs.readdirSync(BACKUP_DIR).filter((f) => BK_RE.test(f)).map((f) => { const st = fs.statSync(path.join(BACKUP_DIR, f)); return { name: f, size: st.size, at: st.mtimeMs }; }).sort((a, b) => b.at - a.at);
}
function makeBackup(manual) {
  const name = 'store-' + stamp() + (manual ? '-manual' : '') + '.db', file = path.join(BACKUP_DIR, name);
  if (fs.existsSync(file)) return name;
  db.exec("VACUUM INTO '" + file.replace(/'/g, "''") + "'");
  const list = listBackups();
  list.slice(BACKUP_KEEP).forEach((b) => { try { fs.unlinkSync(path.join(BACKUP_DIR, b.name)); } catch (_) {} });
  return name;
}
function autoBackup() {
  try { const l = listBackups(); if (!l.length || Date.now() - l[0].at > 23 * 3600 * 1000) { const n = makeBackup(false); console.log('نسخة احتياطية تلقائية: ' + n); } } catch (e) { console.error('فشل النسخ الاحتياطي', e.message); }
}
autoBackup();
setInterval(autoBackup, 3600 * 1000).unref();

/* ---------- demo seed ---------- */
function seedDemo() {
  if (process.env.SEED_DEMO === '0' || one('SELECT COUNT(*) AS n FROM products').n > 0) return;
  const D = [
    ['ثلاجة بابين 18 قدم', 'نوفا', 'fridge', 'new', 2399, 2799, 1900, 6, 2, 'سنتان', '70 × 68 × 172 سم', '18 قدم مكعب', '150 واط', 'التبريد: بدون ثلج\nكفاءة الطاقة: A+', 'ثلاجة بابين بسعة كبيرة وتبريد موزع يحافظ على نضارة الطعام.', 14],
    ['ثلاجة جنب إلى جنب 26 قدم', 'نوفا', 'fridge', 'new', 4290, 4790, 3600, 3, 2, 'سنتان', '91 × 74 × 178 سم', '26 قدم مكعب', '210 واط', 'موزع ماء وثلج: نعم', 'ثلاجة جنب إلى جنب بموزع ماء وثلج وشاشة تحكم رقمية.', 5],
    ['مكيف سبليت 24 ألف وحدة', 'كولكس', 'ac', 'new', 2199, 2499, 1750, 10, 3, '5 سنوات على الكمبروسر', 'الداخلية 100 × 31 سم', '24,000 وحدة حرارية', '2,300 واط', 'النوع: بارد فقط\nالتقنية: إنفرتر', 'مكيف سبليت موفر للطاقة يبرد الغرف الكبيرة بهدوء.', 22],
    ['غسالة أمامية 9 كجم', 'أكوا', 'washer', 'new', 1849, null, 1450, 5, 2, 'سنتان', '60 × 58 × 85 سم', '9 كجم', '2,000 واط', 'سرعة العصر: 1400 دورة', 'غسالة أمامية أوتوماتيك بعدة برامج غسيل وتوفير في الماء والكهرباء.', 11],
    ['تلفزيون ذكي 55 بوصة 4K', 'فيو', 'tv', 'new', 1650, 1950, 1250, 7, 2, 'سنتان', '123 × 71 × 8 سم', '55 بوصة', '110 واط', 'الدقة: 4K UHD', 'شاشة ذكية بدقة 4K ودعم التطبيقات والبث، مع ريموت صوتي.', 17],
    ['طباخ غاز 5 عيون مع فرن', 'هوم شيف', 'oven', 'new', 1390, null, 1000, 4, 2, 'سنتان', '90 × 60 × 85 سم', 'فرن 90 لتر', 'غاز', 'عدد العيون: 5', 'طباخ غاز ستانلس ستيل بفرن واسع وشواية.', 6],
    ['فريزر أفقي 300 لتر', 'ثلجة', 'freezer', 'new', 1590, null, 1200, 3, 2, 'سنتان', '112 × 66 × 85 سم', '300 لتر', '140 واط', 'النوع: أفقي بغطاء', 'فريزر أفقي بسعة كبيرة لحفظ اللحوم والمجمدات.', 4],
    ['مكنسة روبوت ذكية', 'كلين مايند', 'vacuum', 'new', 1190, null, 850, 5, 2, 'سنة', '33 × 8 سم', 'خزان 450 مل', '60 واط', 'التحكم: تطبيق الجوال', 'مكنسة روبوت بتخطيط ذكي للغرف وشفط قوي.', 8],
    ['قلاية هوائية 6 لتر', 'هوم شيف', 'small', 'new', 329, 399, 210, 15, 4, 'سنة', '36 × 30 × 32 سم', '6 لتر', '1,700 واط', 'البرامج: 8 برامج جاهزة', 'قلاية هوائية بشاشة لمس لقلي صحي بدون زيت تقريباً.', 31]
  ];
  tx(() => {
    D.forEach((d, i) => run('INSERT INTO products(id, name, brand, cat, cond, price, old_price, cost, qty, min_qty, warranty, size, capacity, power, specs_text, descr, images, hidden, sold, created_at, demo) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)',
      'pdemo' + (i + 1), d[0], d[1], d[2], d[3], d[4], d[5], d[6], d[7], d[8], d[9], d[10], d[11], d[12], d[13], d[14], '[]', 0, d[15], Date.now() - i * 60000));
    const U = [['ثلاجة بابين 14 قدم', 'أكوا', 'fridge', 950, 600, 'ممتاز', '3 أشهر', '60 × 65 × 150 سم', '14 قدم مكعب', '130 واط', 'نظيفة وتعمل بكفاءة بعد الصيانة.'], ['غسالة أمامية 7 كجم', 'نوفا', 'washer', 700, 420, 'جيد جداً', '3 أشهر', '60 × 55 × 85 سم', '7 كجم', '1,800 واط', 'غسالة مستعملة فُحصت قبل البيع.']];
    U.forEach((u, i) => run('INSERT INTO products(id, name, brand, cat, cond, unit_no, cond_note, price, cost, qty, min_qty, warranty, size, capacity, power, descr, images, hidden, sold, created_at, demo) VALUES(?,?,?,?,\'used\',?,?,?,?,1,0,?,?,?,?,?,\'[]\',0,0,?,1)',
      'pdemou' + (i + 1), u[0], u[1], u[2], 'U-' + String(nextSeq('unit_seq')).padStart(4, '0'), u[5], u[3], u[4], u[6], u[7], u[8], u[9], u[10], Date.now() - (20 + i) * 60000));
  });
  console.log('تمت إضافة منتجات تجريبية. احذفها من الإدارة عند الجاهزية (أو شغّل بـ SEED_DEMO=0).');
}
seedDemo();

/* ---------- router ---------- */
const routes = [];
function R(method, pattern, auth, handler) {
  const keys = []; const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, auth, handler });
}
const need = (c, role) => { if (!c.user) throw new HttpError(401, 'يلزم تسجيل الدخول'); if (role === 'manager' && c.user.role !== 'manager') throw new HttpError(403, 'ليست لديك صلاحية لهذا الإجراء'); };
const isMgr = (c) => c.user && c.user.role === 'manager';
const ID_RE = /^[A-Za-z0-9]+$/;

/* public */
R('GET', '/api/products', 'public', () => ({
  products: all("SELECT * FROM products WHERE hidden = 0 AND NOT (cond = 'used' AND qty <= 0) ORDER BY created_at DESC").map((r) => mapProduct(r, false))
}));
R('GET', '/api/settings', 'public', () => ({ whatsapp: getSetting('whatsapp', ''), storeName: getSetting('store_name', 'ركن البيت'), shipping: SHIP, freeOver: FREE_OVER,
  vatRate: Number(getSetting('vat_rate', '15')), onlinePay: onlinePayOn() }));
R('POST', '/api/orders', 'public', async (c) => {
  if (limited('order:' + ipOf(c.req), 12, 3600 * 1000)) throw new HttpError(429, 'طلبات كثيرة، حاول لاحقاً');
  const b = await readJson(c.req);
  if (!Array.isArray(b.items) || b.items.length > 30) throw bad('السلة غير صحيحة');
  const cu = cleanCustomer(b.customer);
  const online = b.pay === 'online';
  if (online && !onlinePayOn()) throw bad('الدفع الإلكتروني غير متاح حالياً');
  const r = tx(() => { upsertCustomer(cu); return createOrder(cu, b.items, 'site'); });
  if (!online) return { status: 201, body: { no: r.no, total: r.total } };
  run("UPDATE orders SET pay_method = 'online', pay_status = 'pending' WHERE id = ?", r.id);
  let payUrl;
  try { payUrl = await startOnlinePayment(r); } catch (e) {
    console.error('تعذر إنشاء فاتورة الدفع للطلب ' + r.id + ': ' + e.message);
    run('DELETE FROM orders WHERE id = ?', r.id);
    throw new HttpError(502, 'تعذر بدء الدفع الإلكتروني الآن. جرّب مرة ثانية أو اختر الدفع عند الاستلام');
  }
  return { status: 201, body: { no: r.no, total: r.total, payUrl } };
});
R('POST', '/api/login', 'public', async (c) => {
  if (limited('login:' + ipOf(c.req), 8, 10 * 60 * 1000)) throw new HttpError(429, 'محاولات كثيرة، حاول بعد 10 دقائق');
  const b = await readJson(c.req);
  const u = one('SELECT * FROM users WHERE username = ? AND active = 1', str(b.username, 40).toLowerCase());
  const ok = checkPassword(String(b.password || ''), u ? u.hash : '0:0');
  if (!u || !ok) { await new Promise((r) => setTimeout(r, 500)); throw new HttpError(401, 'اسم المستخدم أو كلمة المرور غير صحيحة'); }
  const t = newSession(u.id);
  const secure = c.req.headers['x-forwarded-proto'] === 'https' || process.env.COOKIE_SECURE === '1';
  return { headers: { 'Set-Cookie': 'rukn_sid=' + t + '; HttpOnly; Path=/; SameSite=Lax; Max-Age=' + SESSION_MS / 1000 + (secure ? '; Secure' : '') }, body: { ok: true, user: { name: u.name, role: u.role } } };
});
R('POST', '/api/logout', 'public', (c) => {
  const t = parseCookies(c.req).rukn_sid; if (t) run('DELETE FROM sessions WHERE token_hash = ?', sha(t));
  return { headers: { 'Set-Cookie': 'rukn_sid=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0' }, body: { ok: true } };
});
R('GET', '/api/admin/me', 'public', (c) => ({ user: c.user ? { id: c.user.id, name: c.user.name, username: c.user.username, role: c.user.role } : null }));

/* admin: data */
R('GET', '/api/admin/data', 'staff', (c) => {
  const m = isMgr(c), pays = paysBySale(), rets = retsBySale();
  const d = {
    role: c.user.role,
    products: all('SELECT * FROM products ORDER BY created_at DESC').map((r) => mapProduct(r, m)),
    orders: all('SELECT * FROM orders ORDER BY created_at DESC').map(mapOrder),
    sales: all('SELECT * FROM sales ORDER BY at DESC').map((r) => mapSale(r, pays[r.id], m, rets[r.id])),
    returns: all('SELECT * FROM returns ORDER BY at DESC').map((x) => { const o = { id: x.id, creditNo: x.credit_no, saleId: x.sale_id, amount: x.amount, refund: x.refund, method: x.method, day: x.day, at: x.at }; if (m) o.profit = x.profit; return o; }),
    customers: all('SELECT c.phone AS id, c.phone, c.name, c.city, c.addr, c.notes, COALESCE(s.n, 0) AS sales, COALESCE(s.total, 0) AS total, COALESCE(s.paid, 0) AS paid FROM customers c LEFT JOIN (SELECT customer_phone AS p, COUNT(*) AS n, SUM(total - returned) AS total, SUM(paid) AS paid FROM sales GROUP BY p) s ON s.p = c.phone ORDER BY c.created_at DESC'),
    settings: { whatsapp: getSetting('whatsapp', ''), storeName: getSetting('store_name', 'ركن البيت') }
  };
  if (m) {
    Object.assign(d, {
      expenses: all('SELECT id, title, category, amount, day, at, account, partner_id AS partnerId FROM expenses ORDER BY at DESC'),
      purchases: all('SELECT * FROM purchases ORDER BY at DESC'),
      partners: all('SELECT id, name, share, active FROM partners'),
      users: all('SELECT id, username, name, role, active FROM users ORDER BY created_at'),
      backups: listBackups(), expCats: EXP_CATS
    });
    Object.assign(d.settings, { vatNumber: getSetting('vat_number', ''), address: getSetting('address', ''), phone: getSetting('phone', ''), invoiceFooter: getSetting('invoice_footer', ''), vatRate: Number(getSetting('vat_rate', '15')),
      zatcaQr: getSetting('zatca_qr', '0') === '1', onlinePay: getSetting('online_pay', '0') === '1', payReady: PAY_READY, payMode: PAY_READY ? (MOYASAR_KEY.startsWith('sk_live_') ? 'live' : 'test') : '' });
  }
  return d;
});

/* admin: products (manager) */
R('POST', '/api/admin/upload', 'manager', async (c) => {
  const buf = await readBody(c.req, 6 * 1024 * 1024);
  let ext = '';
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ext = 'jpg';
  else if (buf.length > 12 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ext = 'png';
  else if (buf.length > 12 && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') ext = 'webp';
  else throw new HttpError(415, 'صيغة الصورة غير مدعومة (JPG أو PNG أو WEBP)');
  const name = rid(8) + '.' + ext;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  return { status: 201, body: { id: name } };
});
function dupUnit(unit, exceptId) {
  if (unit && one('SELECT id FROM products WHERE unit_no = ? AND id != ?', unit, exceptId || '')) throw new HttpError(409, 'رقم الجهاز مستخدم لقطعة أخرى');
}
R('POST', '/api/admin/products', 'manager', async (c) => {
  const k = cleanProduct(await readJson(c.req)), id = 'p' + rid(4);
  tx(() => {
    dupUnit(k.unit_no);
    run('INSERT INTO products(id, name, brand, cat, cond, unit_no, cond_note, price, old_price, cost, qty, min_qty, warranty, size, capacity, power, specs_text, descr, images, hidden, sold, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?)',
      id, k.name, k.brand, k.cat, k.cond, k.unit_no, k.cond_note, k.price, k.old_price, k.cost, k.qty, k.min_qty, k.warranty, k.size, k.capacity, k.power, k.specs_text, k.descr, k.images, k.hidden, Date.now());
    if (k.qty > 0 && k.cost > 0) run('INSERT INTO purchases(id, product_id, name, qty, unit, total, day, at) VALUES(?,?,?,?,?,?,?,?)', rid(6), id, k.name + (k.unit_no ? ' (' + k.unit_no + ')' : ''), k.qty, k.cost, round2(k.qty * k.cost), today(), Date.now());
  });
  return { status: 201, body: { id, unitNo: k.unit_no } };
});
R('PUT', '/api/admin/products/:id', 'manager', async (c) => {
  const ex = one('SELECT * FROM products WHERE id = ?', c.params.id);
  if (!ex) throw new HttpError(404, 'المنتج غير موجود');
  const k = cleanProduct(await readJson(c.req), ex);
  dupUnit(k.unit_no, ex.id);
  run('UPDATE products SET name=?, brand=?, cat=?, cond=?, unit_no=?, cond_note=?, price=?, old_price=?, cost=?, qty=?, min_qty=?, warranty=?, size=?, capacity=?, power=?, specs_text=?, descr=?, images=?, hidden=? WHERE id=?',
    k.name, k.brand, k.cat, k.cond, k.unit_no, k.cond_note, k.price, k.old_price, k.cost, k.qty, k.min_qty, k.warranty, k.size, k.capacity, k.power, k.specs_text, k.descr, k.images, k.hidden, ex.id);
  return { ok: true };
});
R('DELETE', '/api/admin/products/:id', 'manager', (c) => { run('DELETE FROM products WHERE id = ?', c.params.id); return { ok: true }; });
R('POST', '/api/admin/products/:id/restock', 'manager', async (c) => {
  const b = await readJson(c.req), q = Math.floor(num(b.qty)), unit = num(b.unit);
  const p = one('SELECT * FROM products WHERE id = ?', c.params.id);
  if (!p) throw new HttpError(404, 'المنتج غير موجود');
  if (p.cond === 'used') throw bad('الأجهزة المستعملة قطع فردية. أضف قطعة جديدة بدل التوريد');
  if (!(q > 0) || !(unit >= 0)) throw bad('تأكد من الكمية وسعر الشراء');
  tx(() => {
    run('UPDATE products SET qty = qty + ?, cost = ? WHERE id = ?', q, unit, p.id);
    run('INSERT INTO purchases(id, product_id, name, qty, unit, total, day, at) VALUES(?,?,?,?,?,?,?,?)', rid(6), p.id, p.name, q, unit, round2(q * unit), today(), Date.now());
  });
  return { ok: true };
});
R('DELETE', '/api/admin/demo', 'manager', () => { run('DELETE FROM products WHERE demo = 1'); return { ok: true }; });

/* admin: orders and sales (staff + manager) */
R('POST', '/api/admin/orders', 'staff', async (c) => {
  const b = await readJson(c.req), cu = b.customer || {};
  const customer = { name: str(cu.name, 80), phone: str(cu.phone, 20), city: str(cu.city, 60), addr: str(cu.addr, 200), notes: str(cu.notes, 300) };
  if (!customer.name) throw bad('اسم العميل مطلوب');
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > 30) throw bad('أضف جهازاً واحداً على الأقل');
  const r = tx(() => { if (customer.phone) upsertCustomer(customer); return createOrder(customer, b.items, 'admin'); });
  return { status: 201, body: r };
});
R('PATCH', '/api/admin/orders/:id', 'staff', async (c) => { setStatus(c.params.id, (await readJson(c.req)).status); return { ok: true }; });
R('POST', '/api/admin/orders/:id/check-payment', 'staff', async (c) => {
  const o = one('SELECT pay_method, pay_ref FROM orders WHERE id = ?', c.params.id);
  if (!o) throw new HttpError(404, 'الطلب غير موجود');
  if (o.pay_method !== 'online' || !o.pay_ref) throw bad('هذا الطلب ليس دفعاً إلكترونياً');
  if (!PAY_READY) throw bad('الدفع الإلكتروني غير مضبوط على الخادم');
  try { return { status: (await verifyOrderPayment(c.params.id)).status }; } catch (e) { throw new HttpError(502, 'تعذر الاتصال بميسر، حاول لاحقاً'); }
});
R('POST', '/api/admin/orders/:id/deliver', 'staff', async (c) => ({ status: 200, body: deliverOrder(c.params.id, await readJson(c.req), c.user.id) }));
R('POST', '/api/admin/sales', 'staff', async (c) => {
  const b = await readJson(c.req);
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > 30) throw bad('أضف جهازاً واحداً على الأقل');
  const items = b.items.map((i) => ({ id: String(i.id), qty: Math.floor(num(i.qty)), price: num(i.price) }));
  items.forEach((i) => { if (!(i.qty >= 1) || !(i.price >= 0)) throw bad('تأكد من الكمية والسعر'); const p = one('SELECT cond FROM products WHERE id = ?', i.id); if (p && p.cond === 'used' && i.qty > 1) throw bad('الجهاز المستعمل قطعة واحدة'); });
  const r = tx(() => makeSale({ name: b.name, phone: b.phone, items, ship: 0, method: b.method, paid: b.paid, payVia: b.payVia, by: c.user.id }));
  return { status: 201, body: r };
});
R('POST', '/api/admin/sales/:id/payments', 'staff', async (c) => { const b = await readJson(c.req); addPayment(c.params.id, b.amount, b.method, c.user.id); return { ok: true }; });
R('GET', '/api/admin/sales/:id/invoice', 'staff', (c) => {
  const s = one('SELECT * FROM sales WHERE id = ?', c.params.id);
  if (!s) throw new HttpError(404, 'الفاتورة غير موجودة');
  const cust = s.customer_phone ? one('SELECT * FROM customers WHERE phone = ?', s.customer_phone) : null;
  const rate = Number(getSetting('vat_rate', '15'));
  const sale = mapSale(s, paysBySale()[s.id], false, retsBySale()[s.id]);
  const vat = round2(s.total * rate / (100 + rate));
  const vatNo = getSetting('vat_number', ''), sname = getSetting('store_name', 'ركن البيت');
  let zatca = null;
  if (getSetting('zatca_qr', '0') === '1' && rate > 0 && VAT_NO_RE.test(vatNo)) {
    zatca = { qr: zatcaTlv([sname, vatNo, new Date(s.at).toISOString().replace(/\.\d{3}Z$/, 'Z'), s.total.toFixed(2), vat.toFixed(2)]) };
  }
  return { sale, vat, vatRate: rate, net: round2(s.total - vat), zatca, customer: cust ? { name: cust.name, phone: cust.phone, city: cust.city, addr: cust.addr } : { name: s.customer_name, phone: s.customer_phone || '' },
    store: { name: getSetting('store_name', 'ركن البيت'), vatNumber: getSetting('vat_number', ''), address: getSetting('address', ''), phone: getSetting('phone', ''), footer: getSetting('invoice_footer', 'شكراً لتسوقكم من ركن البيت') } };
});
R('POST', '/api/admin/sales/:id/returns', 'manager', async (c) => ({ status: 201, body: makeReturn(c.params.id, await readJson(c.req), c.user.id) }));
R('GET', '/api/admin/returns/:id', 'staff', (c) => {
  const x = one('SELECT * FROM returns WHERE id = ?', c.params.id);
  if (!x) throw new HttpError(404, 'إشعار الدائن غير موجود');
  const s = one('SELECT * FROM sales WHERE id = ?', x.sale_id);
  const cust = s.customer_phone ? one('SELECT * FROM customers WHERE phone = ?', s.customer_phone) : null;
  const rate = Number(getSetting('vat_rate', '15')), vat = round2(x.amount * rate / (100 + rate));
  const vatNo = getSetting('vat_number', ''), sname = getSetting('store_name', 'ركن البيت');
  let zatca = null;
  if (getSetting('zatca_qr', '0') === '1' && rate > 0 && VAT_NO_RE.test(vatNo)) zatca = { qr: zatcaTlv([sname, vatNo, new Date(x.at).toISOString().replace(/\.\d{3}Z$/, 'Z'), x.amount.toFixed(2), vat.toFixed(2)]) };
  return {
    ret: { id: x.id, creditNo: x.credit_no, at: x.at, day: x.day, amount: x.amount, ship: x.ship, refund: x.refund, fromDue: x.from_due, method: x.method, reason: x.reason, restock: !!x.restock,
      items: JSON.parse(x.items).map((l) => ({ name: l.name, unitNo: l.unitNo, price: l.price, qty: l.qty })) },
    sale: { id: s.id, invoiceNo: s.invoice_no, at: s.at }, vat, vatRate: rate, net: round2(x.amount - vat), zatca,
    customer: cust ? { name: cust.name, phone: cust.phone, city: cust.city, addr: cust.addr } : { name: s.customer_name, phone: s.customer_phone || '' },
    store: { name: sname, vatNumber: vatNo, address: getSetting('address', ''), phone: getSetting('phone', ''), footer: getSetting('invoice_footer', 'شكراً لتسوقكم من ركن البيت') }
  };
});
R('PUT', '/api/admin/customers/:phone', 'staff', async (c) => {
  const b = await readJson(c.req);
  run('UPDATE customers SET name = ?, city = ?, addr = ?, notes = ? WHERE phone = ?', str(b.name, 80), str(b.city, 60), str(b.addr, 200), str(b.notes, 500), c.params.phone);
  return { ok: true };
});

/* admin: accounting (manager) */
R('POST', '/api/admin/expenses', 'manager', async (c) => {
  const b = await readJson(c.req), amount = num(b.amount), title = str(b.title, 100), category = EXP_CATS.includes(b.category) ? b.category : 'أخرى';
  const account = b.account === 'personal' ? 'personal' : 'partnership';
  if (!title || !(amount > 0)) throw bad('تأكد من البند والمبلغ');
  let partner = null;
  if (category === DRAW) {
    if (account !== 'partnership') throw bad('مسحوبات الشريك تُسجل في حساب الشراكة');
    partner = String(b.partnerId || ''); if (!one('SELECT id FROM partners WHERE id = ?', partner)) throw bad('اختر الشريك');
  }
  const id = 'e' + rid(5);
  run('INSERT INTO expenses(id, title, category, amount, day, at, account, partner_id, by_user) VALUES(?,?,?,?,?,?,?,?,?)', id, title, category, round2(amount), DAY_RE.test(String(b.day)) ? String(b.day) : today(), Date.now(), account, partner, c.user.id);
  return { status: 201, body: { id } };
});
R('DELETE', '/api/admin/expenses/:id', 'manager', (c) => { run('DELETE FROM expenses WHERE id = ?', c.params.id); return { ok: true }; });
R('GET', '/api/admin/reports', 'manager', (c) => {
  const q = c.url.searchParams, y = today().slice(0, 4);
  return report(q.get('group') || 'day', q.get('from') || y + '-01-01', q.get('to') || today());
});
R('POST', '/api/admin/partners', 'manager', async (c) => {
  const b = await readJson(c.req), name = str(b.name, 60), share = num(b.share);
  if (!name || !(share >= 0 && share <= 100)) throw bad('تأكد من الاسم والنسبة (0 إلى 100)');
  const sum = one('SELECT COALESCE(SUM(share), 0) AS s FROM partners WHERE active = 1').s;
  if (sum + share > 100.0001) throw bad('مجموع نسب الشركاء يتجاوز 100٪');
  const id = 'pt' + rid(4); run('INSERT INTO partners(id, name, share) VALUES(?,?,?)', id, name, share);
  return { status: 201, body: { id } };
});
R('DELETE', '/api/admin/partners/:id', 'manager', (c) => { run('UPDATE partners SET active = 0 WHERE id = ?', c.params.id); return { ok: true }; });

/* admin: users, settings, backups */
R('POST', '/api/admin/users', 'manager', async (c) => {
  const b = await readJson(c.req), username = str(b.username, 40).toLowerCase(), name = str(b.name, 60);
  if (!/^[a-z0-9_.-]{3,40}$/.test(username)) throw bad('اسم المستخدم: 3 إلى 40 حرفاً إنجليزياً أو أرقاماً');
  if (!name) throw bad('اسم الموظف مطلوب');
  if (String(b.password || '').length < 8) throw bad('كلمة المرور 8 أحرف على الأقل');
  if (!['manager', 'staff'].includes(b.role)) throw bad('الدور غير صحيح');
  if (one('SELECT id FROM users WHERE username = ?', username)) throw new HttpError(409, 'اسم المستخدم مستخدم');
  const id = 'u' + rid(4); run('INSERT INTO users(id, username, name, role, hash, active, created_at) VALUES(?,?,?,?,?,1,?)', id, username, name, b.role, hashPassword(String(b.password)), Date.now());
  return { status: 201, body: { id } };
});
R('PUT', '/api/admin/users/:id', 'manager', async (c) => {
  const b = await readJson(c.req), u = one('SELECT * FROM users WHERE id = ?', c.params.id);
  if (!u) throw new HttpError(404, 'المستخدم غير موجود');
  const role = ['manager', 'staff'].includes(b.role) ? b.role : u.role, active = b.active === false || b.active === 0 ? 0 : 1;
  const mgrs = one("SELECT COUNT(*) AS n FROM users WHERE role = 'manager' AND active = 1 AND id != ?", u.id).n;
  if ((role !== 'manager' || !active) && u.role === 'manager' && mgrs === 0) throw bad('يجب أن يبقى مدير واحد فعّال على الأقل');
  run('UPDATE users SET name = ?, role = ?, active = ? WHERE id = ?', str(b.name, 60) || u.name, role, active, u.id);
  if (b.password) { if (String(b.password).length < 8) throw bad('كلمة المرور 8 أحرف على الأقل'); run('UPDATE users SET hash = ? WHERE id = ?', hashPassword(String(b.password)), u.id); }
  if (b.password || !active || role !== u.role) run('DELETE FROM sessions WHERE user_id = ?', u.id);
  return { ok: true };
});
R('PUT', '/api/admin/settings', 'manager', async (c) => {
  const b = await readJson(c.req);
  return tx(() => saveSettings(b));
});
function saveSettings(b) {
  setSetting('whatsapp', str(b.whatsapp, 20)); setSetting('store_name', str(b.storeName, 60) || 'ركن البيت'); setSetting('vat_number', str(b.vatNumber, 30));
  setSetting('address', str(b.address, 200)); setSetting('phone', str(b.phone, 30)); setSetting('invoice_footer', str(b.invoiceFooter, 200));
  const vr = num(b.vatRate); if (vr >= 0 && vr <= 30) setSetting('vat_rate', vr);
  // الخياران الجديدان: لا يتغيران إلا إذا أُرسلا صراحة
  if (b.zatcaQr !== undefined) {
    const on = b.zatcaQr === true || b.zatcaQr === 1 || b.zatcaQr === '1';
    if (on && !VAT_NO_RE.test(getSetting('vat_number', ''))) throw bad('لتفعيل رمز الزكاة اكتب الرقم الضريبي الصحيح (15 رقماً يبدأ وينتهي بـ 3) واحفظ');
    if (on && !(Number(getSetting('vat_rate', '15')) > 0)) throw bad('رمز الزكاة يحتاج نسبة ضريبة أكبر من صفر');
    setSetting('zatca_qr', on ? '1' : '0');
  }
  if (b.onlinePay !== undefined) {
    const on = b.onlinePay === true || b.onlinePay === 1 || b.onlinePay === '1';
    if (on && !PAY_READY) throw bad('لا يمكن تفعيل الدفع الإلكتروني قبل إضافة MOYASAR_SECRET_KEY و PUBLIC_URL في إعدادات الاستضافة');
    setSetting('online_pay', on ? '1' : '0');
  }
  return { ok: true };
}
R('POST', '/api/admin/password', 'staff', async (c) => {
  const b = await readJson(c.req), u = one('SELECT * FROM users WHERE id = ?', c.user.id);
  if (!checkPassword(String(b.current || ''), u.hash)) throw new HttpError(403, 'كلمة المرور الحالية غير صحيحة');
  if (String(b.next || '').length < 8) throw bad('كلمة المرور الجديدة قصيرة (8 أحرف على الأقل)');
  run('UPDATE users SET hash = ? WHERE id = ?', hashPassword(String(b.next)), u.id);
  run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', u.id, sha(parseCookies(c.req).rukn_sid || ''));
  return { ok: true };
});
R('POST', '/api/admin/backups', 'manager', () => ({ status: 201, body: { name: makeBackup(true), backups: listBackups() } }));
R('GET', '/api/admin/backups/:name', 'manager', (c) => {
  if (!BK_RE.test(c.params.name)) throw new HttpError(404, 'غير موجود');
  const f = path.join(BACKUP_DIR, c.params.name);
  if (!fs.existsSync(f)) throw new HttpError(404, 'غير موجود');
  send(c.res, 200, fs.readFileSync(f), { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="' + c.params.name + '"', 'Cache-Control': 'no-store' });
});

/* نسخة كاملة: قاعدة البيانات + كل صور المنتجات في ملف ZIP واحد (بدون ضغط، بدون مكتبات) */
function dosTime(d) {
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}
async function writeZip(res, entries) {
  const central = []; let offset = 0;
  const { time, date } = dosTime(new Date());
  const write = (buf) => new Promise((resolve, reject) => {
    if (res.destroyed) return reject(new Error('انقطع الاتصال'));
    offset += buf.length;
    if (res.write(buf)) return resolve();
    const done = () => { res.off('drain', done); res.off('close', done); res.destroyed ? reject(new Error('انقطع الاتصال')) : resolve(); };
    res.on('drain', done); res.on('close', done);
  });
  for (const e of entries) {
    const data = await fs.promises.readFile(e.file), name = Buffer.from(e.name, 'utf8'), crc = zlib.crc32(data);
    if (offset + data.length > 0xfffffff0) throw new Error('حجم النسخة كبير جداً');
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(0, 8); h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
    central.push({ name, crc, size: data.length, at: offset });
    await write(h); await write(name); await write(data);
  }
  const start = offset; let cd = [];
  for (const c of central) {
    const h = Buffer.alloc(46);
    h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(20, 6); h.writeUInt16LE(0x0800, 8); h.writeUInt16LE(0, 10); h.writeUInt16LE(time, 12); h.writeUInt16LE(date, 14);
    h.writeUInt32LE(c.crc, 16); h.writeUInt32LE(c.size, 20); h.writeUInt32LE(c.size, 24); h.writeUInt16LE(c.name.length, 28); h.writeUInt32LE(c.at, 42);
    cd.push(h, c.name);
  }
  cd = Buffer.concat(cd);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length, 8); end.writeUInt16LE(central.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(start, 16);
  await write(cd); await write(end);
  res.end();
}
R('GET', '/api/admin/backup-full', 'manager', async (c) => {
  const tmp = path.join(BACKUP_DIR, 'tmp-full-' + rid(6) + '.db');
  db.exec("VACUUM INTO '" + tmp.replace(/'/g, "''") + "'");
  try {
    const imgs = fs.readdirSync(UPLOAD_DIR).filter((f) => IMG_RE.test(f)).sort();
    const entries = [{ name: 'store.db', file: tmp }].concat(imgs.map((f) => ({ name: 'uploads/' + f, file: path.join(UPLOAD_DIR, f) })));
    c.res.writeHead(200, Object.assign({}, SEC, { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="rukn-full-' + stamp() + '.zip"', 'Cache-Control': 'no-store' }));
    await writeZip(c.res, entries);
  } catch (e) {
    console.error('فشل إنشاء النسخة الكاملة', e.message);
    if (!c.res.headersSent) throw new HttpError(500, 'تعذر إنشاء النسخة الكاملة'); else c.res.destroy();
  } finally { fs.rm(tmp, { force: true }, () => {}); }
});

async function api(req, res, url) {
  const user = userOf(req), p = url.pathname;
  let params = {};
  const r = routes.find((x) => {
    if (x.method !== req.method) return false;
    const m = p.match(x.re); if (!m) return false;
    params = {}; x.keys.forEach((k, i) => { try { params[k] = decodeURIComponent(m[i + 1]); } catch (_) { params[k] = ''; } });
    return true;
  });
  if (!r) throw new HttpError(404, 'غير موجود');
  if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'rukn') throw new HttpError(403, 'طلب مرفوض');
  const c = { req, res, url, user, params };
  if (r.auth !== 'public') need(c, r.auth);
  for (const k in c.params) if (k === 'id' && !ID_RE.test(c.params[k])) throw new HttpError(404, 'غير موجود');
  let out = await r.handler(c);
  if (res.writableEnded) return;
  out = out || {};
  if (out.body !== undefined) return json(res, out.status || 200, out.body, out.headers);
  json(res, 200, out);
}

/* ---------- static ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
function serveFile(res, file, cache) {
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'غير موجود', { 'Content-Type': 'text/plain; charset=utf-8' });
    send(res, 200, data, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': cache });
  });
}
function serveStatic(req, res, url) {
  let p;
  try { p = decodeURIComponent(url.pathname); } catch (_) { return send(res, 400, 'طلب غير صحيح'); }
  if (p.startsWith('/uploads/')) {
    const f = path.basename(p);
    if (!IMG_RE.test(f)) return send(res, 404, 'غير موجود');
    return serveFile(res, path.join(UPLOAD_DIR, f), 'public, max-age=31536000, immutable');
  }
  if (p === '/') p = '/index.html';
  if (p === '/admin' || p === '/admin/') p = '/admin/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, p));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'ممنوع');
  serveFile(res, file, 'no-cache');
}

/* رجوع الزبون من صفحة الدفع: نتحقق من ميسر ثم نحوله لصفحة النتيجة في المتجر */
async function payReturn(req, res, url) {
  const id = String(url.searchParams.get('o') || '');
  const go = (h) => send(res, 303, '', { Location: '/#' + h, 'Cache-Control': 'no-store' });
  if (!ID_RE.test(id) || id.length > 20) return go('');
  if (limited('payret:' + ipOf(req), 60, 600 * 1000)) return go('');
  let r;
  try { r = await verifyOrderPayment(id); } catch (e) { console.error('تعذر التحقق من الدفع ' + id + ': ' + e.message); r = { status: 'pending', order: one('SELECT * FROM orders WHERE id = ?', id) }; }
  if (!r.order || r.order.pay_method !== 'online') return go('');
  const no = 'R-' + r.order.id.slice(-5).toUpperCase();
  return go((r.status === 'paid' ? 'pay-ok-' : r.status === 'failed' ? 'pay-fail-' : 'pay-wait-') + no);
}
/* إشعار ميسر (callback_url): لا نثق بمحتواه، نأخذ رقم الفاتورة فقط ونسأل ميسر بأنفسنا */
async function payWebhook(req, res) {
  let invId = '';
  try { const b = JSON.parse((await readBody(req, 100 * 1024)).toString('utf8') || '{}'); invId = String((b && (b.id || (b.data && b.data.id))) || ''); } catch (_) {}
  if (invId && PAY_READY) {
    const o = one('SELECT id FROM orders WHERE pay_ref = ?', invId);
    if (o) { try { await verifyOrderPayment(o.id); } catch (e) { console.error('تعذر التحقق من إشعار الدفع: ' + e.message); } }
  }
  json(res, 200, { ok: true });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/healthz') return json(res, 200, { ok: true });
    if (url.pathname === '/pay/return' && req.method === 'GET') return await payReturn(req, res, url);
    if (url.pathname === '/pay/webhook' && req.method === 'POST') return await payWebhook(req, res);
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'غير مسموح');
    serveStatic(req, res, url);
  } catch (e) {
    if (e instanceof HttpError) return json(res, e.code, { error: e.message });
    console.error(e);
    if (!res.headersSent) json(res, 500, { error: 'خطأ في الخادم' });
  }
});
server.listen(PORT, () => console.log('ركن البيت يعمل على المنفذ ' + PORT));
process.on('SIGTERM', () => { server.close(() => { try { db.close(); } catch (_) {} process.exit(0); }); });
