/* ============================================================
   طبقة قاعدة البيانات — MySQL (mysql2) بدل SQLite.
   كل الاتصال من متغير واحد: DATABASE_URL مثل mysql://user:pass@host:port/db
   (أو MYSQL_URL). لو المتغير ناقص، الخادم بيقف فورًا برسالة واضحة.
   ============================================================ */
const mysql = require('mysql2/promise');
const migrations = require('./migrations');   // ترحيلات مرقّمة (جداول المجتمع) — إضافية، بتتنفّذ بعد المخطط القديم

/* وضع الاختبارات فقط (DB_NAME_FROM_DATA_DIR=1): اسم القاعدة يُشتق من DATA_DIR
   فتشغّل الاختبارات القديمة قاعدة مستقلة لكل مجلد مؤقت. الإنتاج يبقى محتاج DATABASE_URL. */
const dbNameFromDir = (dir) => 't_' + require('path').basename(String(dir || '')).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
const URL_ = process.env.DATABASE_URL || process.env.MYSQL_URL
  || (process.env.DB_NAME_FROM_DATA_DIR === '1' && process.env.DATA_DIR
    ? 'mysql://' + encodeURIComponent(process.env.MYSQL_USER || 'root')
      + (process.env.MYSQL_PASSWORD ? ':' + encodeURIComponent(process.env.MYSQL_PASSWORD) : '')
      + '@' + (process.env.MYSQL_HOST || '127.0.0.1') + ':' + (process.env.MYSQL_PORT || '3306')
      + '/' + dbNameFromDir(process.env.DATA_DIR)
    : '');
function cfg() {
  if (!URL_) {
    throw new Error('DATABASE_URL غير مضبوط. حط رابط MySQL كامل مثل mysql://user:pass@host:3306/dbname في متغيرات البيئة.');
  }
  let u;
  try { u = new URL(URL_); } catch (e) { throw new Error('DATABASE_URL غير صالح — لازم يبدأ بـ mysql://'); }
  if (!/^mysql:/.test(u.protocol)) throw new Error('DATABASE_URL لازم يبدأ بـ mysql:// (قاعدة MySQL)');
  const db = u.pathname.replace(/^\//, '');
  if (!db) throw new Error('DATABASE_URL ناقص اسم قاعدة البيانات في آخر الرابط');
  /* قواعد الاستضافة (مثل TiDB) بتطلب اتصال مشفّر: أضف ?ssl=1 للرابط أو DB_SSL=1 في المتغيرات */
  const sslParam = String(u.searchParams.get('ssl') || '').toLowerCase();
  const ssl = sslParam === '1' || sslParam === 'true' || sslParam === 'required' || process.env.DB_SSL === '1';
  const out = { host: u.hostname, port: +(u.port || 3306), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database: db };
  if (ssl) out.ssl = { minVersion: 'TLSv1.2', rejectUnauthorized: true };
  return out;
}

const pool = mysql.createPool(Object.assign(cfg(), {
  waitForConnections: true,
  connectionLimit: Number(process.env.DB_POOL || 10),
  maxIdle: Number(process.env.DB_POOL || 10),
  idleTimeout: 60000,
  queueLimit: 0,
  charset: 'utf8mb4_unicode_ci',
  timezone: 'Z',
  supportBigNumbers: true,
  bigNumberStrings: false,
  multipleStatements: false,
  enableKeepAlive: true,        // قواعد الاستضافة المجانية بتقفل الاتصالات الساكتة — نبعت keepalive
  keepAliveInitialDelay: 10000,
  connectTimeout: 20000
}));

/* الاستضافة المجانية (مثل TiDB) بتقفل الاتصال لو سكت دقايق: نعيد المحاولة مرة واحدة على اتصال جديد.
   المعاملات (tx) مش بتتعاد لأن التكرار جوّاها مش آمن. */
const RETRYABLE = /PROTOCOL_CONNECTION_LOST|ECONNRESET|ETIMEDOUT|EPIPE|ER_CONNECTION_KILLED|ER_CLIENT_INTERACTION_TIMEOUT|Connection lost|server has gone away/i;
async function queryRetry(sql, params = []) {
  try { return await pool.query(sql, params); }
  catch (e) {
    if (!RETRYABLE.test(String(e.code || '') + ' ' + String(e.message || ''))) throw e;
    return pool.query(sql, params);
  }
}

/* استعلامات مختصرة: q = كل الصفوف، one = أول صف، run = نتيجة التنفيذ */
async function q(sql, params = []) { const [rows] = await queryRetry(sql, params); return rows; }
async function one(sql, params = []) { const rows = await q(sql, params); return rows[0] || null; }
async function run(sql, params = []) { const [r] = await queryRetry(sql, params); return { insertId: r.insertId, affectedRows: r.affectedRows, changedRows: r.changedRows, changes: r.affectedRows }; }

/* معاملة: fn بتستقبل اتصال بنفس واجهة q/one/run وممكن ترمي خطأ للتراجع */
async function tx(fn) {
  const conn = await pool.getConnection();
  const api = {
    q: async (sql, p = []) => { const [rows] = await conn.query(sql, p); return rows; },
    one: async (sql, p = []) => { const [rows] = await conn.query(sql, p); return rows[0] || null; },
    run: async (sql, p = []) => { const [r] = await conn.query(sql, p); return { insertId: r.insertId, affectedRows: r.affectedRows, changedRows: r.changedRows, changes: r.affectedRows }; }
  };
  try {
    await conn.beginTransaction();
    const out = await fn(api);
    await conn.commit();
    return out;
  } catch (e) {
    try { await conn.rollback(); } catch (e2) {}
    throw e;
  } finally { conn.release(); }
}

/* ---------- السكيما ----------
   كل الجداول InnoDB وutf8mb4، بتتعمل عند كل تشغيل بـCREATE TABLE IF NOT EXISTS
   (نفس سلوك النسخة القديمة)، والأعمدة الجديدة بتتضاف بـensureCol. */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users(
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    email VARCHAR(190) NOT NULL,
    phone VARCHAR(30) NOT NULL DEFAULT '',
    role ENUM('user','owner','admin') NOT NULL DEFAULT 'user',
    pass_hash VARCHAR(255) NOT NULL,
    created_at BIGINT NOT NULL,
    status ENUM('active','suspended') NOT NULL DEFAULT 'active',
    email_verified TINYINT NOT NULL DEFAULT 1,
    UNIQUE KEY uniq_users_email (email)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS sessions(
    token_hash VARCHAR(64) NOT NULL PRIMARY KEY,
    user_id BIGINT UNSIGNED NOT NULL,
    expires_at BIGINT NOT NULL,
    CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    KEY idx_sessions_user (user_id, expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS owner_codes(
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code_hash VARCHAR(128) NOT NULL,
    hint VARCHAR(20) NOT NULL,
    label VARCHAR(120) NOT NULL,
    status ENUM('active','used','revoked') NOT NULL DEFAULT 'active',
    expires_at BIGINT NOT NULL,
    created_by BIGINT UNSIGNED NOT NULL,
    created_at BIGINT NOT NULL,
    used_by BIGINT UNSIGNED NULL,
    used_at BIGINT NULL,
    replaced_by BIGINT UNSIGNED NULL,
    UNIQUE KEY uniq_codes_hash (code_hash),
    CONSTRAINT fk_codes_creator FOREIGN KEY (created_by) REFERENCES users(id),
    CONSTRAINT fk_codes_used FOREIGN KEY (used_by) REFERENCES users(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS stadiums(
    id VARCHAR(40) NOT NULL PRIMARY KEY,
    owner_id BIGINT UNSIGNED NULL,
    name VARCHAR(160) NOT NULL,
    location VARCHAR(160) NOT NULL,
    location_ar VARCHAR(160) NOT NULL,
    type VARCHAR(16) NOT NULL,
    type_label VARCHAR(60) NOT NULL,
    players INT NOT NULL,
    price INT NOT NULL,
    rating DOUBLE NOT NULL DEFAULT 0,
    features TEXT NOT NULL,
    images TEXT NOT NULL,
    bookable TINYINT NOT NULL DEFAULT 1,
    published TINYINT NOT NULL DEFAULT 1,
    open_hour INT NOT NULL DEFAULT 8,
    close_hour INT NOT NULL DEFAULT 24,
    surface VARCHAR(60) NOT NULL DEFAULT '',
    size VARCHAR(60) NOT NULL DEFAULT '',
    description VARCHAR(600) NOT NULL DEFAULT '',
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    lat DOUBLE NULL,
    lng DOUBLE NULL,
    instapay_number VARCHAR(60) NOT NULL DEFAULT '',
    instapay_on TINYINT NOT NULL DEFAULT 0,
    vodafone_number VARCHAR(60) NOT NULL DEFAULT '',
    vodafone_on TINYINT NOT NULL DEFAULT 0,
    paymob_on TINYINT NOT NULL DEFAULT 1,
    CONSTRAINT fk_stadiums_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE SET NULL,
    KEY idx_stadiums_owner (owner_id, created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS bookings(
    id VARCHAR(40) NOT NULL PRIMARY KEY,
    user_id BIGINT UNSIGNED NOT NULL,
    stadium_id VARCHAR(40) NOT NULL,
    date CHAR(10) NOT NULL,
    hour INT NOT NULL,
    duration INT NOT NULL,
    price INT NOT NULL,
    name VARCHAR(160) NOT NULL,
    phone VARCHAR(30) NOT NULL,
    notes VARCHAR(400) NOT NULL DEFAULT '',
    status VARCHAR(30) NOT NULL DEFAULT 'confirmed',
    created_at BIGINT NOT NULL,
    cancelled_at BIGINT NULL,
    cancelled_by VARCHAR(20) NULL,
    cancel_reason VARCHAR(300) NOT NULL DEFAULT '',
    hold_expires_at BIGINT NULL,
    verify_code VARCHAR(20) NULL,
    pay_method VARCHAR(20) NULL,
    paid_at BIGINT NULL,
    refund_amount INT NOT NULL DEFAULT 0,
    refund_status VARCHAR(20) NOT NULL DEFAULT 'none',
    CONSTRAINT fk_bookings_user FOREIGN KEY (user_id) REFERENCES users(id),
    CONSTRAINT fk_bookings_stadium FOREIGN KEY (stadium_id) REFERENCES stadiums(id),
    UNIQUE KEY uniq_bookings_verify (verify_code),
    KEY idx_bookings_user (user_id, created_at),
    KEY idx_bookings_stadium (stadium_id, date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS booking_slots(
    stadium_id VARCHAR(40) NOT NULL,
    date CHAR(10) NOT NULL,
    hour INT NOT NULL,
    booking_id VARCHAR(40) NOT NULL,
    PRIMARY KEY (stadium_id, date, hour),
    KEY idx_slots_booking (booking_id),
    CONSTRAINT fk_slots_stadium FOREIGN KEY (stadium_id) REFERENCES stadiums(id) ON DELETE CASCADE,
    CONSTRAINT fk_slots_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS stadium_blocks(
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    stadium_id VARCHAR(40) NOT NULL,
    date CHAR(10) NOT NULL,
    hour_from INT NOT NULL,
    hour_to INT NOT NULL,
    reason VARCHAR(200) NOT NULL DEFAULT '',
    created_at BIGINT NOT NULL,
    CONSTRAINT fk_blocks_stadium FOREIGN KEY (stadium_id) REFERENCES stadiums(id) ON DELETE CASCADE,
    KEY idx_blocks (stadium_id, date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS messages(
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(160) NOT NULL,
    email VARCHAR(190) NOT NULL,
    subject VARCHAR(200) NOT NULL,
    message TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    KEY idx_messages_created (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS trust_events(
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT UNSIGNED NOT NULL,
    booking_id VARCHAR(40) NULL,
    kind VARCHAR(30) NOT NULL,
    delta INT NOT NULL,
    created_at BIGINT NOT NULL,
    UNIQUE KEY uniq_trust_once (booking_id, kind),
    KEY idx_trust_user (user_id),
    CONSTRAINT fk_trust_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS auth_tokens(
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT UNSIGNED NOT NULL,
    kind ENUM('verify','reset','otp') NOT NULL,
    via VARCHAR(20) NULL,
    token_hash VARCHAR(128) NOT NULL,
    expires_at BIGINT NOT NULL,
    used_at BIGINT NULL,
    created_at BIGINT NOT NULL,
    UNIQUE KEY uniq_tokens_hash (token_hash),
    KEY idx_auth_tokens_user (user_id, kind),
    CONSTRAINT fk_tokens_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  /* ملفات التخزين (الصور والإيصالات) كـ BLOB داخل نفس قاعدة MySQL — لا حساب خارجي ولا بطاقة */
  `CREATE TABLE IF NOT EXISTS file_blobs(
    k VARCHAR(255) NOT NULL PRIMARY KEY,
    content_type VARCHAR(120) NOT NULL DEFAULT 'application/octet-stream',
    byte_size INT NOT NULL,
    filename VARCHAR(200) NULL,
    body LONGBLOB NOT NULL,
    created_at BIGINT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS manual_payments(
    id VARCHAR(40) NOT NULL PRIMARY KEY,
    booking_id VARCHAR(40) NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    method VARCHAR(30) NULL,
    amount INT NOT NULL,
    status ENUM('awaiting','submitted','paid','rejected','cancelled','expired') NOT NULL DEFAULT 'awaiting',
    sender_ref VARCHAR(120) NOT NULL DEFAULT '',
    receipt_file VARCHAR(255) NULL,
    reject_reason VARCHAR(300) NOT NULL DEFAULT '',
    submitted_at BIGINT NULL,
    decided_by BIGINT UNSIGNED NULL,
    decided_at BIGINT NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    UNIQUE KEY uniq_manual_booking (booking_id),
    KEY idx_manual_status (status),
    CONSTRAINT fk_manual_booking FOREIGN KEY (booking_id) REFERENCES bookings(id),
    CONSTRAINT fk_manual_user FOREIGN KEY (user_id) REFERENCES users(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS payments(
    id VARCHAR(40) NOT NULL PRIMARY KEY,
    booking_id VARCHAR(40) NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    amount_cents BIGINT NOT NULL,
    currency VARCHAR(8) NOT NULL DEFAULT 'EGP',
    status ENUM('pending','paid','failed','cancelled','expired','refunded') NOT NULL DEFAULT 'pending',
    mode VARCHAR(20) NOT NULL DEFAULT 'test',
    intention_id VARCHAR(120) NULL,
    paymob_order_id BIGINT NULL,
    client_secret VARCHAR(255) NULL,
    paymob_txn_id BIGINT NULL,
    failure_reason VARCHAR(300) NOT NULL DEFAULT '',
    review_note VARCHAR(300) NOT NULL DEFAULT '',
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    paid_at BIGINT NULL,
    KEY idx_payments_booking (booking_id),
    KEY idx_payments_order (paymob_order_id),
    CONSTRAINT fk_payments_booking FOREIGN KEY (booking_id) REFERENCES bookings(id),
    CONSTRAINT fk_payments_user FOREIGN KEY (user_id) REFERENCES users(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS payment_events(
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    payment_id VARCHAR(40) NULL,
    event_key VARCHAR(190) NOT NULL,
    source VARCHAR(40) NOT NULL,
    paymob_txn_id BIGINT NULL,
    success TINYINT NULL,
    amount_cents BIGINT NULL,
    outcome VARCHAR(60) NOT NULL,
    created_at BIGINT NOT NULL,
    UNIQUE KEY uniq_payment_event (event_key)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS chat_threads(
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    player_id BIGINT UNSIGNED NOT NULL,
    owner_id BIGINT UNSIGNED NOT NULL,
    stadium_id VARCHAR(40) NULL,
    created_at BIGINT NOT NULL,
    last_at BIGINT NOT NULL,
    UNIQUE KEY uniq_thread_pair (player_id, owner_id),
    KEY idx_threads_player (player_id, last_at),
    CONSTRAINT fk_threads_player FOREIGN KEY (player_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_threads_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS chat_messages(
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    thread_id BIGINT UNSIGNED NOT NULL,
    sender_id BIGINT UNSIGNED NOT NULL,
    body TEXT NOT NULL,
    read_at BIGINT NULL,
    created_at BIGINT NOT NULL,
    KEY idx_chat_thread (thread_id, id),
    CONSTRAINT fk_msg_thread FOREIGN KEY (thread_id) REFERENCES chat_threads(id) ON DELETE CASCADE,
    CONSTRAINT fk_msg_sender FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  /* ref_key = NULL لما ref فاضي: بيسمح بتكرار الإشعارات العادية ويمنع تكرار نفس الإشعار بنفس المرجع.
     عمود عادي بيكتبه التطبيق (server/notify.js) — مش عمود مولّد، لأن TiDB لا يدعم الأعمدة المولّدة. */
  `CREATE TABLE IF NOT EXISTS notifications(
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT UNSIGNED NOT NULL,
    type VARCHAR(40) NOT NULL,
    title VARCHAR(200) NOT NULL,
    body VARCHAR(400) NOT NULL DEFAULT '',
    link VARCHAR(255) NOT NULL DEFAULT '',
    ref VARCHAR(120) NOT NULL DEFAULT '',
    ref_key VARCHAR(120) NULL,
    read_at BIGINT NULL,
    created_at BIGINT NOT NULL,
    UNIQUE KEY uniq_notif_once (user_id, type, ref_key),
    KEY idx_notif_user (user_id, read_at),
    CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  /* اشتراكات إشعارات المتصفح (Web Push): صف لكل متصفح/جهاز فعّل الإشعارات.
     endpoint_hash = SHA-256 للعنوان (لأن عنوان الـendpoint طويل ومينفعش يتعمله فهرس مباشر).
     last_error/fail_count بتسجّل فشل الإرسال، والاشتراك الميت بيتحذف تلقائيًا. */
  `CREATE TABLE IF NOT EXISTS push_subs(
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT UNSIGNED NOT NULL,
    endpoint VARCHAR(500) NOT NULL,
    endpoint_hash CHAR(64) NOT NULL,
    p256dh VARCHAR(120) NOT NULL,
    auth VARCHAR(40) NOT NULL,
    ua VARCHAR(200) NOT NULL DEFAULT '',
    created_at BIGINT NOT NULL,
    last_ok_at BIGINT NULL,
    last_fail_at BIGINT NULL,
    fail_count INT NOT NULL DEFAULT 0,
    last_error VARCHAR(300) NOT NULL DEFAULT '',
    UNIQUE KEY uniq_push_user_endpoint (user_id, endpoint_hash),
    CONSTRAINT fk_push_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS meta(
    k VARCHAR(80) NOT NULL PRIMARY KEY,
    v TEXT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
];

/* إضافة عمود لو مش موجود — بديل ensureCol القديم */
async function ensureCol(table, column, ddl) {
  const rows = await q('SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?', [table, column]);
  if (!rows.length) await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${ddl}`);
}

async function ensureDatabase() {   // وضع الاختبارات: أنشئ القاعدة لو مش موجودة
  if (process.env.DB_NAME_FROM_DATA_DIR !== '1') return;
  const c = cfg();
  const admin = await mysql.createConnection({ host: c.host, port: c.port, user: c.user, password: c.password });
  try { await admin.query('CREATE DATABASE IF NOT EXISTS `' + c.database + '` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'); }
  finally { await admin.end(); }
}

/* بعض القواعد (مثل TiDB) بترفض بعض القيود: DB_NO_FK=1 بينشئ نفس الجداول بدون مفاتيح أجنبية */
const NO_FK = String(process.env.DB_NO_FK || '') === '1';
const stripFk = sql => String(sql).replace(/,\s*CONSTRAINT\s+`?\w+`?\s+FOREIGN KEY\s*\([^)]*\)\s*REFERENCES\s*`?\w+`?\s*\([^)]*\)(\s+ON\s+(?:DELETE|UPDATE)\s+(?:CASCADE|SET NULL|RESTRICT|NO ACTION|SET DEFAULT))*/gi, '');

/* قواعد قديمة فيها ref_key عمودًا مولّدًا (MySQL/MariaDB) → نحوّله لعمود عادي.
   TiDB ما بيدعمش الأعمدة المولّدة، فالنسخة الجديدة بتكتب ref_key بنفسها. */
async function fixRefKey() {
  const rows = await q("SELECT EXTRA FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='notifications' AND COLUMN_NAME='ref_key'");
  if (!rows.length) {
    try { await pool.query('ALTER TABLE notifications ADD COLUMN ref_key VARCHAR(120) NULL'); } catch (e) { if (e.code !== 'ER_NO_SUCH_TABLE') throw e; }
    try { await pool.query('ALTER TABLE notifications ADD UNIQUE KEY uniq_notif_once (user_id, type, ref_key)'); } catch (e) { /* الفهرس موجود */ }
    return;
  }
  if (!String(rows[0].EXTRA || '').toUpperCase().includes('GENERATED')) return;   // عمود عادي بالفعل
  try { await pool.query('ALTER TABLE notifications DROP INDEX uniq_notif_once'); } catch (e) { /* مش موجود */ }
  await pool.query('ALTER TABLE notifications DROP COLUMN ref_key');
  await pool.query('ALTER TABLE notifications ADD COLUMN ref_key VARCHAR(120) NULL');
  await pool.query('ALTER TABLE notifications ADD UNIQUE KEY uniq_notif_once (user_id, type, ref_key)');
  await pool.query("UPDATE notifications SET ref_key = NULLIF(ref, '')");
  console.log('[قاعدة البيانات] تم تحويل notifications.ref_key إلى عمود عادي (توافق TiDB)');
}

async function migrate() {
  await ensureDatabase();
  for (const stmt of SCHEMA) await pool.query(NO_FK ? stripFk(stmt) : stmt);
  /* ترحيلات مرقّمة: جداول جديدة فقط، بتتسجّل في schema_migrations وبتتطبّق مرة واحدة.
     بتتنفّذ بعد المخطط القديم عشان تقدر تشير بمفاتيح أجنبية لـ users وstadiums وbookings. */
  await migrations.run({ q, one, run }, { noFk: NO_FK, stripFk });
  await ensureCol('users', 'status', "ENUM('active','suspended') NOT NULL DEFAULT 'active'");
  await ensureCol('users', 'email_verified', 'TINYINT NOT NULL DEFAULT 1');
  await ensureCol('bookings', 'cancelled_by', 'VARCHAR(20) NULL');
  await ensureCol('bookings', 'cancel_reason', "VARCHAR(300) NOT NULL DEFAULT ''");
  await ensureCol('bookings', 'hold_expires_at', 'BIGINT NULL');
  await ensureCol('bookings', 'verify_code', 'VARCHAR(20) NULL');
  await ensureCol('stadiums', 'lat', 'DOUBLE NULL');
  await ensureCol('stadiums', 'lng', 'DOUBLE NULL');
  await ensureCol('auth_tokens', 'via', 'VARCHAR(20) NULL');
  await ensureCol('stadiums', 'instapay_number', "VARCHAR(60) NOT NULL DEFAULT ''");
  await ensureCol('stadiums', 'instapay_on', 'TINYINT NOT NULL DEFAULT 0');
  await ensureCol('stadiums', 'vodafone_number', "VARCHAR(60) NOT NULL DEFAULT ''");
  await ensureCol('stadiums', 'vodafone_on', 'TINYINT NOT NULL DEFAULT 0');
  await ensureCol('stadiums', 'paymob_on', 'TINYINT NOT NULL DEFAULT 1');
  await ensureCol('bookings', 'pay_method', 'VARCHAR(20) NULL');
  await ensureCol('bookings', 'paid_at', 'BIGINT NULL');
  await ensureCol('bookings', 'refund_amount', 'INT NOT NULL DEFAULT 0');
  await ensureCol('bookings', 'refund_status', "VARCHAR(20) NOT NULL DEFAULT 'none'");
  await ensureCol('file_blobs', 'filename', 'VARCHAR(200) NULL');   // الاسم الأصلي للملف المرفوع
  /* طلب إلغاء داخل الـ24 ساعة: اللاعب يطلب، وصاحب الملعب يوافق (استرداد كامل) أو يخصم مبلغًا */
  await ensureCol('bookings', 'cancel_req_at', 'BIGINT NULL');
  await ensureCol('bookings', 'cancel_req_reason', "VARCHAR(200) NOT NULL DEFAULT ''");
  await ensureCol('bookings', 'cancel_req_status', "ENUM('none','pending','approved','deducted') NOT NULL DEFAULT 'none'");
  await ensureCol('bookings', 'deduction_amount', 'INT NOT NULL DEFAULT 0');
  await ensureCol('bookings', 'deduction_note', "VARCHAR(200) NOT NULL DEFAULT ''");
  await fixRefKey();
}

module.exports = { pool, q, one, run, tx, migrate, ensureCol, dbNameFromDir };
