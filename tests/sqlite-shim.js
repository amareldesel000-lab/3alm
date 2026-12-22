/* ============================================================================
   بديل node:sqlite للاختبارات فقط — ينفّذ نفس الاستعلامات على MySQL.
   الهدف: تشغيل اختبارات المشروع القائمة كما هي على قاعدة MySQL بدون إعادة كتابتها.
   - كل مجلد بيانات مؤقت (DATA_DIR) له قاعدة MySQL مستقلة باسم مشتق من اسم المجلد.
   - الخادم الذي تشغّله الاختبارات يستقبل DATABASE_URL تلقائيًا عند إنشائه.
   - التنفيذ متزامن عبر عميل mysql CLI (لأن الاختبارات مكتوبة بواجهة متزامنة).
   متغيرات: MYSQL_HOST (127.0.0.1) MYSQL_PORT (3306) MYSQL_USER (root) MYSQL_PASSWORD.
   ========================================================================== */
const { execFileSync } = require('child_process');
const path = require('path');

process.env.DB_NAME_FROM_DATA_DIR = '1';   // الخادم المُشغَّل من الاختبارات يشتق اسم القاعدة من DATA_DIR
const HOST = process.env.MYSQL_HOST || '127.0.0.1';
const PORT = String(process.env.MYSQL_PORT || '3306');
const USER = process.env.MYSQL_USER || 'root';
const PASS = process.env.MYSQL_PASSWORD || '';

const dbNameFor = (dir) => 't_' + path.basename(String(dir)).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
const urlFor = (name) => 'mysql://' + encodeURIComponent(USER) + (PASS ? ':' + encodeURIComponent(PASS) : '') + '@' + HOST + ':' + PORT + '/' + name;

function args(db, sql) {
  const a = ['-h', HOST, '-P', PORT, '-u', USER];
  if (PASS) a.push('-p' + PASS);
  a.push('-B', '--default-character-set=utf8mb4', db, '-e', sql);
  return a;
}
function cli(db, sql) {
  try { return execFileSync('mysql', args(db, sql), { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) {
    const msg = String((e.stderr || e.message || '')).trim();
    const err = new Error(msg || 'mysql failed');
    if (/Duplicate entry/i.test(msg)) err.code = 'ER_DUP_ENTRY';
    throw err;
  }
}
const ensured = new Set();
function ensureDb(name) {
  if (ensured.has(name)) return;
  cli('mysql', 'CREATE DATABASE IF NOT EXISTS `' + name + '` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
  ensured.add(name);
}

/* القيم إلى SQL بأمان */
function quote(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (typeof v === 'bigint') return String(v);
  if (typeof v === 'boolean') return v ? '1' : '0';
  return "'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
}
function bind(sql, params) {
  let i = 0;
  return String(sql).replace(/\?/g, () => quote(params[i++]));
}
/* MySQL بترجع كل القيم نصًا في وضع batch: نحوّل الأرقام لأرقام زي SQLite */
function typed(v) {
  if (v === 'NULL') return null;
  if (/^-?\d+$/.test(v) && Math.abs(+v) <= Number.MAX_SAFE_INTEGER) return +v;
  if (/^-?\d+\.\d+$/.test(v)) return +v;
  return v;
}
function parse(out) {
  const lines = String(out).replace(/\n$/, '').split('\n').filter(l => l !== '');
  if (!lines.length) return [];
  const cols = lines[0].split('\t');
  return lines.slice(1).map(line => {
    const cells = line.split('\t');
    const row = {};
    cols.forEach((c, i) => { row[c] = typed(cells[i] === undefined ? 'NULL' : cells[i]); });
    return row;
  });
}
/* PRAGMA القديمة → مقابلها في MySQL */
function translate(sql) {
  const s = String(sql).trim();
  let m;
  if ((m = /^PRAGMA\s+table_info\(\s*"?([\w-]+)"?\s*\)$/i.exec(s))) {
    return { sql: "SELECT COLUMN_NAME AS name, DATA_TYPE AS type, IF(IS_NULLABLE='YES',0,1) AS notnull, COLUMN_DEFAULT AS dflt_value, IF(COLUMN_KEY='PRI',1,0) AS pk FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='" + m[1] + "' ORDER BY ORDINAL_POSITION", write: false };
  }
  if (/^PRAGMA\s+foreign_key_check$/i.test(s)) return { sql: 'SELECT 1 AS ok WHERE 0', write: false };   // InnoDB بتفرض المفاتيح الأجنبية بنفسها
  if (/^PRAGMA\b/i.test(s)) return { sql: 'SELECT 1 AS ok WHERE 0', write: false };
  const write = /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(s);
  return { sql: s, write };
}

class Statement {
  constructor(db, sql) { this.db = db; this.raw = sql; }
  _rows(...a) { const t = translate(this.raw); return parse(cli(this.db, bind(t.sql, a))); }
  get(...a) { return this._rows(...a)[0]; }
  all(...a) { return this._rows(...a); }
  run(...a) {
    const t = translate(this.raw);
    const out = cli(this.db, bind(t.sql, a) + '; SELECT ROW_COUNT() AS c, LAST_INSERT_ID() AS i;');
    const lines = String(out).trim().split('\n');
    const last = (lines[lines.length - 1] || '').split('\t');
    return { changes: +(last[0] || 0), lastInsertRowid: +(last[1] || 0) };
  }
}

class DatabaseSync {
  constructor(file) {
    this.dir = path.dirname(file);
    this.db = dbNameFor(this.dir);
    ensureDb(this.db);
  }
  prepare(sql) { return new Statement(this.db, sql); }
  exec(sql) { cli(this.db, String(sql)); }
  close() { /* لا شيء: كل استعلام يفتح اتصاله */ }
}

module.exports = { DatabaseSync, dbNameFor, urlFor };
