// تعديل الأسعار دفعة واحدة، واستيراد الأصناف من Excel (xlsx) أو CSV
const zlib = require('zlib');
const db = require('./db');
const auth = require('./auth');
const menu = require('./menu');

const MAX = 100000 * 100; // نفس حد السعر في menu.js (بالسنت)
const dinar = (c) => c / 100;

// ---------- تعديل الأسعار ----------
function bulkPrice({ categoryId = '', mode, value, round = 0 } = {}, apply = false) {
  const v = Number(value), step = Number(round) || 0;
  if (!['percent', 'amount'].includes(mode) || !Number.isFinite(v) || v === 0) throw new Error('أدخل قيمة التعديل (موجبة للزيادة وسالبة للتخفيض)');
  if (step < 0 || step > 10000) throw new Error('تقريب غير صالح');
  const next = (c) => {
    let n = mode === 'percent' ? dinar(c) * (1 + v / 100) : dinar(c) + v;
    n = step ? Math.round(n / step) * step : Math.round(n);
    return Math.round(n * 100);
  };
  const rows = [], plan = [];
  for (const it of db.get().items.filter((i) => !categoryId || i.categoryId === categoryId)) {
    const targets = (it.variants || []).length ? it.variants.map((x) => [x, `${it.name} · ${x.name}`]) : [[it, it.name]];
    for (const [t, name] of targets) {
      if (!t.priceCents) continue; // الصنف المجاني يبقى كما هو
      const to = next(t.priceCents);
      if (to <= 0 || to > MAX) throw new Error(`السعر الجديد لـ«${name}» غير صالح (${dinar(to)})`);
      if (to !== t.priceCents) { rows.push({ name, from: t.priceCents, to }); plan.push([it, t, to]); }
    }
  }
  if (apply && plan.length) {
    for (const [it, t, to] of plan) {
      t.priceCents = to;
      if (t !== it && t.isDefault) it.priceCents = to;
    }
    db.save(); auth.audit('price_bulk', `${rows.length} سعر: ${mode === 'percent' ? v + '%' : v}`);
  }
  return { rows };
}

// ---------- قراءة الملف ----------
function unzip(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('ملف Excel غير صالح');
  const files = new Map();
  let p = buf.readUInt32LE(e + 16);
  for (let n = buf.readUInt16LE(e + 10); n > 0; n--) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    files.set(name, () => { const d = buf.subarray(start, start + size); return (method === 8 ? zlib.inflateRawSync(d, { maxOutputLength: 20e6 }) : d).toString('utf8'); });
    p += 46 + nl + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return files;
}
const unxml = (s) => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, c) => ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[c] ?? String.fromCodePoint(c[1] === 'x' ? parseInt(c.slice(2), 16) : +c.slice(1))));
const texts = (x) => unxml([...x.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));
function readXlsx(buf) {
  const f = unzip(buf), get = (n) => (f.has(n) ? f.get(n)() : '');
  const rid = /<sheet\s[^>]*r:id="([^"]+)"/.exec(get('xl/workbook.xml'))?.[1];
  const rel = [...get('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\s[^>]*>/g)].map((m) => m[0]).find((r) => r.includes(`Id="${rid}"`));
  const target = /Target="([^"]+)"/.exec(rel || '')?.[1];
  const sheet = get(target ? (target.startsWith('/') ? target.slice(1) : 'xl/' + target) : 'xl/worksheets/sheet1.xml');
  if (!sheet) throw new Error('لم أجد ورقة عمل في الملف');
  const shared = [...get('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));
  return [...sheet.matchAll(/<row[\s>][\s\S]*?<\/row>/g)].map((r) => {
    const out = [];
    for (const c of r[0].matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const col = [.../r="([A-Z]+)/.exec(c[1])?.[1] || 'A'].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const type = /t="(\w+)"/.exec(c[1])?.[1], v = /<v>([\s\S]*?)<\/v>/.exec(c[2] || '')?.[1];
      out[col] = type === 's' ? shared[+v] : type === 'inlineStr' ? texts(c[2] || '') : unxml(v || '');
    }
    return out;
  });
}
function readCsv(buf) {
  let s;
  if (buf[0] === 0xff && buf[1] === 0xfe) s = new TextDecoder('utf-16le').decode(buf);
  else try { s = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { s = new TextDecoder('windows-1256').decode(buf); } // Excel العربي يحفظ CSV هكذا
  s = s.replace(/^\uFEFF/, '');
  const head = s.split(/\r?\n/)[0], sep = ['\t', ';', ','].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows = [[]]; let cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"' && !cell) q = true;
    else if (c === sep) { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n') { rows.at(-1).push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); }
    else cell += c;
  }
  rows.at(-1).push(cell);
  return rows;
}
function readSheet(buf) {
  if (buf.length > 5e6) throw new Error('الملف كبير جداً');
  return buf.readUInt32LE(0) === 0x04034b50 ? readXlsx(buf) : readCsv(buf);
}

// ---------- الاستيراد ----------
function price(v) {
  let s = String(v ?? '').replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 1632).replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 1776).replace(/د\.ع|IQD|[\s,٬]/gi, '');
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); // 20.000 = عشرون ألفاً
  const n = s === '' ? NaN : Number(s);
  return Number.isFinite(n) && n >= 0 && n * 100 <= MAX ? Math.round(n) : null;
}
const text = (v) => String(v ?? '').replace(/^'(?=[=+\-@])/, '').trim();
// الأعمدة: التصنيف | الصنف | السعر (بأي ترتيب إن وُجد صف العناوين)
function plan(sheet) {
  if (sheet.length > 2001) throw new Error('الحد 2000 صف');
  const head = (sheet[0] || []).map(text);
  const find = (...n) => head.findIndex((h) => n.includes(h));
  let cat = find('التصنيف', 'الفئة', 'القسم'), name = find('الصنف', 'الاسم', 'اسم الصنف'), pr = find('السعر');
  const titled = cat >= 0 && name >= 0 && pr >= 0;
  if (!titled) [cat, name, pr] = [0, 1, 2];
  const d = db.get(), seen = new Set(), rows = [];
  sheet.slice(titled ? 1 : 0).forEach((r, i) => {
    const category = text(r[cat]), item = text(r[name]), line = i + (titled ? 2 : 1);
    if (!category && !item && !text(r[pr])) return;
    const x = { line, category, name: item, price: price(r[pr]) };
    const c = d.categories.find((y) => y.name === category);
    const old = c && d.items.find((y) => y.categoryId === c.id && y.name === item);
    const key = `${category}\n${item}`;
    if (!category || !item) x.error = 'التصنيف أو الاسم فارغ';
    else if (category.length > 80 || item.length > 80) x.error = 'الاسم طويل';
    else if (x.price === null) x.error = 'السعر غير صالح';
    else if (seen.has(key)) x.error = 'مكرر في الملف';
    else if ((old?.variants || []).length) x.error = 'له أحجام: عدّله من المنيو';
    seen.add(key);
    x.action = x.error ? 'skip' : !old ? 'new' : old.priceCents === x.price * 100 ? 'same' : 'update';
    if (old) x.oldCents = old.priceCents;
    rows.push(x);
  });
  if (!rows.length) throw new Error('الملف فارغ');
  return rows;
}
function applyImport(sheet) {
  const rows = plan(sheet), d = db.get();
  let added = 0, updated = 0;
  for (const x of rows) {
    if (x.action === 'new') {
      if (!d.categories.some((c) => c.name === x.category)) menu.saveCategory({ name: x.category });
      menu.saveItem({ categoryId: d.categories.find((c) => c.name === x.category).id, name: x.name, price: x.price });
      added++;
    } else if (x.action === 'update') {
      const c = d.categories.find((y) => y.name === x.category);
      d.items.find((y) => y.categoryId === c.id && y.name === x.name).priceCents = x.price * 100;
      updated++;
    }
  }
  if (updated) db.save();
  auth.audit('menu_import', `${added} جديد، ${updated} تعديل سعر`);
  return { added, updated, skipped: rows.filter((x) => x.action === 'skip').length };
}
// قالب CSV يفتحه Excel، معبّأ بالأصناف الحالية ذات السعر الواحد
function template() {
  const d = db.get(), q = (v) => { const s = String(v).replace(/^[=+\-@]/, "'$&"); return `"${s.replace(/"/g, '""')}"`; };
  const lines = d.items.filter((i) => !(i.variants || []).length).map((i) => [q(d.categories.find((c) => c.id === i.categoryId)?.name || ''), q(i.name), dinar(i.priceCents)].join(','));
  return '\uFEFF' + ['التصنيف,الصنف,السعر', ...lines].join('\r\n');
}

module.exports = { bulkPrice, readSheet, plan, applyImport, template };
