'use strict';
/* ============================================================================
   وحدة التخزين (Storage) — واجهة واحدة، وتنفيذات قابلة للتبديل:
     - mysql : (الافتراضي) الملفات كأعمدة BLOB داخل قاعدة MySQL نفسها — لا حساب خارجي ولا بطاقة،
               والنسخة الاحتياطية للقاعدة تشمل الصور والإيصالات.
     - local : ملفات على قرص الخادم (للتطوير فقط، أو على استضافة بقرص دائم).
     - r2    : Cloudflare R2 عبر S3 API — موجود كتنفيذ بديل لأي مخزن كائنات مستقبلًا،
               ومش مستخدم في خطة النشر الحالية ولا يحتاج أي حساب.
   الاختيار من متغير بيئة واحد: STORAGE_DRIVER=mysql|local|r2
   لو مش متحدد: mysql (لأن الخادم عنده اتصال قاعدة بيانات دايمًا)، وإلا local لو مفيش اتصال.
   المفاتيح (keys) دايمًا بالشكل: uploads/<file> للصور العامة، receipts/<file> لإيصالات الدفع الخاصة.
   الحد الأقصى لحجم الملف الواحد: STORAGE_MAX_BYTES (افتراضي 4 ميجابايت).
   ========================================================================== */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf' };
const mimeOf = (key) => MIME[String(key).split('.').pop().toLowerCase()] || 'application/octet-stream';

/* ------------------------------- local ---------------------------------- */
function localDriver(root) {
  fs.mkdirSync(root, { recursive: true });
  const p = (key) => path.join(root, ...String(key).split('/').filter(Boolean));
  return {
    name: 'local',
    public: false,
    async put(key, buf) { const f = p(key); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); return { key, url: null }; },
    maxBytes: Math.max(64 * 1024, +process.env.STORAGE_MAX_BYTES || 4 * 1024 * 1024),
    async get(key) { const f = p(key); if (!fs.existsSync(f)) return null; return { body: fs.readFileSync(f), contentType: mimeOf(key) }; },
    async del(key) { fs.rmSync(p(key), { force: true }); },
    localPath(key) { return p(key); },
    url() { return null; }
  };
}

/* --------------------------------- R2 ----------------------------------- */
function r2Driver(cfg) {
  const { accountId, bucket, bucketPrivate, accessKeyId, secretAccessKey, publicBase, prefix } = cfg;
  const host = accountId + '.r2.cloudflarestorage.com';
  const fullKey = (key) => (prefix ? prefix.replace(/\/+$/, '') + '/' : '') + String(key).replace(/^\/+/, '');
  /* الإيصالات خاصة: لها باكت مستقل بدون وصول عام. لو مش متحدد، بتقع على نفس الباكت
     وبتتخدم عن طريق الخادم فقط (المسار /api/payments/.../receipt) — مش برابط عام. */
  const bucketFor = (key) => (String(key).startsWith('receipts/') && bucketPrivate ? bucketPrivate : bucket);
  const encPath = (key) => '/' + bucketFor(key) + '/' + fullKey(key).split('/').map(encodeURIComponent).join('/');

  const sha256hex = (b) => crypto.createHash('sha256').update(b).digest('hex');
  const hmac = (k, s) => crypto.createHmac('sha256', k).update(s).digest();

  function sign(method, key, payload, contentType) {
    const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');   // 20261210T141600Z
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = sha256hex(payload || Buffer.alloc(0));
    const headers = { host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
    if (contentType) headers['content-type'] = contentType;
    const names = Object.keys(headers).sort();
    const canonicalHeaders = names.map((n) => n + ':' + String(headers[n]).trim() + '\n').join('');
    const signedHeaders = names.join(';');
    const canonicalRequest = [method, encPath(key), '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
    const scope = dateStamp + '/auto/s3/aws4_request';
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonicalRequest)].join('\n');
    let k = hmac('AWS4' + secretAccessKey, dateStamp); k = hmac(k, 'auto'); k = hmac(k, 's3'); k = hmac(k, 'aws4_request');
    const signature = crypto.createHmac('sha256', k).update(stringToSign).digest('hex');
    headers.authorization = 'AWS4-HMAC-SHA256 Credential=' + accessKeyId + '/' + scope + ', SignedHeaders=' + signedHeaders + ', Signature=' + signature;
    return { headers, payloadHash };
  }

  function request(method, key, body, contentType) {
    const payload = body || Buffer.alloc(0);
    const { headers } = sign(method, key, payload, contentType);
    const opts = { method, host, path: encPath(key), headers: Object.assign({}, headers) };
    if (payload.length) opts.headers['content-length'] = payload.length;
    return new Promise((resolve, reject) => {
      const req = https.request(opts, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          if (res.statusCode >= 200 && res.statusCode < 300) return resolve({ status: res.statusCode, body: buf, headers: res.headers });
          if (res.statusCode === 404) return resolve({ status: 404, body: buf, headers: res.headers });
          reject(Object.assign(new Error('R2 ' + method + ' ' + key + ' → ' + res.statusCode + ': ' + buf.toString('utf8').slice(0, 300)), { status: res.statusCode }));
        });
      });
      req.on('error', reject);
      if (payload.length) req.write(payload);
      req.end();
    });
  }

  return {
    name: 'r2',
    public: !!publicBase,
    async put(key, buf, contentType) {
      const r = await request('PUT', key, buf, contentType || mimeOf(key));
      const pub = publicBase && !String(key).startsWith('receipts/');   // الإيصالات عمرها ما بتاخد رابط عام
      return { key, url: pub ? publicBase.replace(/\/+$/, '') + '/' + fullKey(key) : null, etag: r.headers && r.headers.etag };
    },
    async get(key) {
      const r = await request('GET', key);
      if (r.status === 404) return null;
      return { body: r.body, contentType: (r.headers && r.headers['content-type']) || mimeOf(key) };
    },
    async del(key) { await request('DELETE', key); },
    localPath() { return null; },
    url(key) { return publicBase && !String(key).startsWith('receipts/') ? publicBase.replace(/\/+$/, '') + '/' + fullKey(key) : null; }
  };
}

/* -------------------------------- MySQL --------------------------------- */
/* الملفات كـ BLOB داخل قاعدة البيانات: لا حساب خارجي ولا بطاقة، والنسخ الاحتياطي للقاعدة
   يشمل الصور والإيصالات. الحد الأقصى لكل ملف من STORAGE_MAX_BYTES (افتراضي 4 ميجابايت).
   بنحفظ مع كل ملف: نوعه (MIME) واسمه الأصلي وحجمه — عشان يخدم بالاسم والنوع الصح. */
function mysqlDriver(cfg) {
  const pool = cfg.pool;
  const MAX = Math.max(64 * 1024, +cfg.maxBytes || 4 * 1024 * 1024);
  const rowsOf = (r) => (Array.isArray(r) ? r : []);
  const tooBig = (n) => Object.assign(new Error('حجم الملف أكبر من الحد المسموح (' + (MAX / (1024 * 1024)).toFixed(1).replace(/\.0$/, '') + ' ميجابايت) — صغّر الصورة وحاول تاني'), { status: 413, code: 'FILE_TOO_LARGE' });
  return {
    name: 'mysql',
    public: false,
    maxBytes: MAX,
    async put(key, buf, contentType, meta) {
      const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
      if (b.length > MAX) throw tooBig(b.length);
      const type = String(contentType || mimeOf(key)).slice(0, 120);
      const fname = meta && meta.filename ? String(meta.filename).slice(0, 200) : null;
      await pool.query('INSERT INTO file_blobs(k,content_type,byte_size,filename,body,created_at) VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE content_type=VALUES(content_type), byte_size=VALUES(byte_size), filename=VALUES(filename), body=VALUES(body)',
        [String(key).slice(0, 255), type, b.length, fname, b, Date.now()]);
      return { key, url: null };
    },
    async get(key) {
      const [r] = await pool.query('SELECT content_type, byte_size, filename, body FROM file_blobs WHERE k=? LIMIT 1', [String(key).slice(0, 255)]);
      const row = rowsOf(r)[0];
      if (!row) return null;
      return { body: row.body, contentType: row.content_type || mimeOf(key), size: row.byte_size, filename: row.filename || null };
    },
    /* بيانات الملف بدون محتواه (للتحقق والتقارير) */
    async stat(key) {
      const [r] = await pool.query('SELECT content_type, byte_size, filename, created_at FROM file_blobs WHERE k=? LIMIT 1', [String(key).slice(0, 255)]);
      const row = rowsOf(r)[0];
      return row ? { contentType: row.content_type, size: row.byte_size, filename: row.filename || null, createdAt: row.created_at } : null;
    },
    async del(key) { await pool.query('DELETE FROM file_blobs WHERE k=?', [String(key).slice(0, 255)]); },
    localPath() { return null; },
    url() { return null; }
  };
}

/* ------------------------------ factory --------------------------------- */
function createStorage(opt = {}) {
  const env = opt.env || process.env;
  const root = opt.root || path.join(env.DATA_DIR || path.join(__dirname, 'data'), 'files');
  const want = String(env.STORAGE_DRIVER || '').trim().toLowerCase();
  const r2cfg = {
    accountId: env.R2_ACCOUNT_ID, bucket: env.R2_BUCKET, bucketPrivate: env.R2_BUCKET_PRIVATE || '',
    accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    publicBase: env.R2_PUBLIC_BASE_URL || '', prefix: env.R2_PREFIX || ''
  };
  const r2Ready = !!(r2cfg.accountId && r2cfg.bucket && r2cfg.accessKeyId && r2cfg.secretAccessKey);
  const wantMysql = want === 'mysql' || want === 'db' || want === 'blob';
  if (wantMysql && !opt.pool) throw new Error('STORAGE_DRIVER=mysql يحتاج اتصال قاعدة البيانات (pool) — تشغيل عادي من الخادم يوفّره تلقائيًا.');
  /* الافتراضي: BLOB داخل MySQL (مفيش اعتماد على أي حساب خارجي).
     local للتطوير على القرص، و r2 بس لو اتطلب صراحةً. */
  const driver = wantMysql ? 'mysql'
    : want === 'local' ? 'local'
      : want === 'r2' ? 'r2'
        : (opt.pool ? 'mysql' : 'local');
  if (driver === 'r2' && !r2Ready) {
    const miss = ['R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'].filter((k) => !env[k]);
    throw new Error('STORAGE_DRIVER=r2 لكن ناقص: ' + miss.join(', ') + ' — املأ القيم دي في إعدادات الاستضافة أو استخدم STORAGE_DRIVER=local.');
  }
  const impl = driver === 'mysql' ? mysqlDriver({ pool: opt.pool, maxBytes: env.STORAGE_MAX_BYTES })
    : driver === 'r2' ? r2Driver(r2cfg) : localDriver(root);
  return Object.assign({ driver, root, healthcheck }, impl);
}

/* فحص سريع عند التشغيل: يكتب مفتاح صغير ويقراه ويمسحه */
async function healthcheck() {
  const key = '.health/' + crypto.randomBytes(6).toString('hex') + '.txt';
  const body = Buffer.from('ok ' + Date.now());
  await this.put(key, body, 'text/plain');
  const got = await this.get(key);
  await this.del(key);
  return !!(got && got.body.toString() === body.toString());
}

module.exports = { createStorage, mimeOf };
