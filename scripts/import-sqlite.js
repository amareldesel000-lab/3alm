'use strict';
/* ============================================================================
   استيراد بيانات النسخة القديمة (SQLite) إلى MySQL — مرة واحدة.
   بينقل: الحسابات، الملاعب، الحجوزات، الأكواد، الرسائل، الدفع اليدوي، الإشعارات…
   وبينقل كمان ملفات الصور والإيصالات من مجلد البيانات القديم إلى التخزين الجديد.

   التشغيل:
     node --no-warnings scripts/import-sqlite.js --sqlite "C:\\path\\app.db" --dry-run
     node --no-warnings scripts/import-sqlite.js --sqlite "C:\\path\\app.db"

   - --dry-run : يعرض الأعداد فقط ولا يكتب أي شيء.
   - الملفات تُنقل افتراضيًا من نفس مجلد app.db (uploads/ و receipts/).
   - كل صف يُدرج بـ INSERT IGNORE، فلو شغّلت الأمر مرتين لن تتكرر البيانات.
   - يشتغل على Node 22.5 أو أحدث (وحدة node:sqlite المدمجة، بدون أي حزمة إضافية).
   ========================================================================== */
const fs = require('fs');
const path = require('path');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
const DRY = !!arg('dry-run', false);
const NO_FILES = !!arg('no-files', false);
const SQLITE = String(arg('sqlite', process.env.OLD_DB || path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'server', 'data'), 'app.db')));

let DatabaseSync;
try { ({ DatabaseSync } = require('node:sqlite')); }
catch (e) {
  console.error('\n[node:sqlite] نسخة Node عندك قديمة. الاستيراد محتاج Node 22.5 أو أحدث.\nشغّل: node -v — ولو أقل من 22.5 ثبّت نسخة أحدث من nodejs.org ثم أعد المحاولة.\n');
  process.exit(1);
}

/* ترتيب الإدراج: الآباء قبل الأبناء (نفس ترتيب المفاتيح الأجنبية في server/db.js) */
const TABLES = ['users', 'owner_codes', 'stadiums', 'bookings', 'booking_slots', 'stadium_blocks', 'messages', 'trust_events',
  'auth_tokens', 'sessions', 'notifications', 'chat_threads', 'chat_messages', 'payments', 'payment_events', 'manual_payments', 'meta'];
/* أعمدة تغيّر اسمها في النسخة الجديدة */
const RENAME = { stadiums: { open: 'open_hour', close: 'close_hour' } };

(async () => {
  if (!fs.existsSync(SQLITE)) { console.error('مفيش ملف قاعدة بيانات قديم في: ' + SQLITE + '\nحدّد المسار بـ --sqlite'); process.exit(1); }
  console.log((DRY ? '[تجربة بدون كتابة] ' : '') + 'قاعدة البيانات القديمة: ' + SQLITE);

  const db = require('../server/db');            // يقرأ DATABASE_URL ويتحقق منه
  const { createStorage } = require('../server/storage');
  const DATA = process.env.DATA_DIR || path.join(__dirname, '..', 'server', 'data');
  const storage = createStorage({ root: DATA, pool: db.pool });
  console.log('قاعدة البيانات الجديدة: MySQL — التخزين: ' + storage.driver);

  const old = new DatabaseSync(SQLITE, { readOnly: true });
  const oldTables = new Set(old.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(r => r.name));

  if (!DRY) await db.migrate();                  // ينشئ الجداول الناقصة في القاعدة الجديدة

  const [newCols] = await db.pool.query('SELECT TABLE_NAME t, COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()');
  const colsOf = {};
  for (const r of newCols) (colsOf[r.t] = colsOf[r.t] || new Set()).add(r.c);

  let totalIn = 0, totalNew = 0;
  const missing = [];
  const report = [];

  if (!DRY) await db.pool.query('SET FOREIGN_KEY_CHECKS=0');
  for (const t of TABLES) {
    if (!oldTables.has(t)) { report.push({ table: t, note: 'مش موجودة في القديمة' }); continue; }
    if (!colsOf[t]) { report.push({ table: t, note: 'مش موجودة في الجديدة — تم تجاهلها' }); continue; }
    const src = old.prepare(`SELECT * FROM "${t}"`).all();
    const map = RENAME[t] || {};
    /* الأعمدة المشتركة فقط (بعد إعادة التسمية) */
    const srcCols = src.length ? Object.keys(src[0]) : old.prepare(`PRAGMA table_info("${t}")`).all().map(r => r.name);
    const pairs = srcCols.map(c => [c, map[c] || c]).filter(([, c]) => colsOf[t].has(c));
    const dropped = srcCols.filter(c => !colsOf[t].has(map[c] || c));
    if (dropped.length) missing.push(t + ': ' + dropped.join(', '));
    if (!pairs.length || !src.length) { report.push({ table: t, read: src.length, inserted: 0, skipped: 0 }); continue; }

    const cols = pairs.map(p => p[1]);
    const sql = 'INSERT IGNORE INTO `' + t + '` (`' + cols.join('`,`') + '`) VALUES (' + cols.map(() => '?').join(',') + ')';
    let inserted = 0;
    if (!DRY) {
      for (const row of src) {
        const vals = pairs.map(([from]) => { const v = row[from]; return v === undefined ? null : (typeof v === 'boolean' ? +v : v); });
        const [res] = await db.pool.query(sql, vals);
        inserted += res.affectedRows || 0;
      }
    }
    totalIn += src.length; totalNew += inserted;
    report.push({ table: t, read: src.length, inserted, skipped: DRY ? undefined : src.length - inserted });
  }
  if (!DRY) await db.pool.query('SET FOREIGN_KEY_CHECKS=1');

  /* ------------------------- الملفات: الصور والإيصالات ------------------------- */
  const dir = path.dirname(SQLITE);
  const files = [];
  for (const sub of ['uploads', 'receipts']) {
    const d = path.join(dir, sub);
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (!fs.statSync(p).isFile()) continue;
      files.push({ key: sub + '/' + f, p });
    }
  }
  let filesNew = 0;
  if (!NO_FILES) {
    for (const f of files) {
      let have = null;
      try { have = storage.stat ? await storage.stat(f.key) : await storage.get(f.key); }
      catch (e) { have = null; }   // في --dry-run ممكن الجدول لسه مش موجود — مش مشكلة
      if (have) continue;
      if (!DRY) await storage.put(f.key, fs.readFileSync(f.p), undefined, { filename: f.key.split('/').pop() });
      filesNew++;
    }
  }

  /* ------------------------------- التقرير ------------------------------- */
  console.log('\n=== الصفوف ===');
  for (const r of report) {
    if (r.note) { console.log('  ' + r.table.padEnd(16) + r.note); continue; }
    console.log('  ' + r.table.padEnd(16) + 'قديمة: ' + String(r.read).padStart(6) + (DRY ? '' : '   أُضيف: ' + String(r.inserted).padStart(6) + '   موجود من قبل: ' + String(r.skipped).padStart(6)));
  }
  console.log('  ' + 'الإجمالي'.padEnd(14) + 'قديمة: ' + String(totalIn).padStart(6) + (DRY ? '' : '   أُضيف: ' + String(totalNew).padStart(6)));
  console.log('\n=== الملفات ===\n  في المجلد القديم: ' + files.length + '   جديد في التخزين: ' + filesNew);
  if (missing.length) console.log('\nأعمدة قديمة اتجاهلت (مش موجودة في المخطط الجديد):\n  ' + missing.join('\n  '));

  /* تحقق سريع: عدد الحجوزات والحسابات في القاعدة الجديدة */
  if (!DRY) {
    console.log('\n=== تحقق من القاعدة الجديدة ===');
    for (const t of ['users', 'stadiums', 'bookings', 'manual_payments', 'payments']) {
      const [[r]] = await db.pool.query('SELECT COUNT(*) n FROM `' + t + '`');
      console.log('  ' + t.padEnd(16) + r.n);
    }
    const [[b]] = await db.pool.query("SELECT COUNT(*) n FROM bookings WHERE status='pending_payment'");
    if (b.n) console.log('\nتنبيه: فيه ' + b.n + ' حجز بانتظار الدفع — المهلة بتنتهي مع الوقت، راجعها من لوحة المالك.');
  }
  console.log('\n' + (DRY ? 'دي تجربة بس، مفيش أي حاجة اتكتبت. شيل --dry-run عشان الاستيراد الفعلي.' : 'خلص الاستيراد.'));
  await db.pool.end();
  old.close();
  process.exit(0);
})().catch(e => { console.error('\nفشل الاستيراد: ' + (e && e.message || e)); process.exit(1); });
