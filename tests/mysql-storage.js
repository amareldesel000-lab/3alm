/* فحص وحدة التخزين على MySQL (BLOB) من طرف لطرف — بيقوم لوحده من غير أي خادم أو قاعدة
   مبدوءة بالإيد (كان قبل كده محتاج خادم على :3115 وقاعدة على :3307، وبالتالي
   `npm run test:all` كان بيقف عنده وtest:final ماكانش بيتنفّذ أبدًا).
   اللي بنفحصه:
   - صورة الملعب: تتحفظ في القاعدة، تتحفظ معاها النوع والحجم والاسم، وتُقرأ من /uploads.
   - مفيش نسخة على القرص (STORAGE_DRIVER الافتراضي = mysql).
   - إيصال الدفع القديم (صفوف manual_payments اللي اتقفلت في 3.6.0): يقراه صاحب الحجز
     وصاحب الملعب والمسؤول بس، ومش متاح من مسار الصور العام.
   - حد الحجم: رسالة عربية واضحة. */
const path = require('path'), fs = require('fs'), os = require('os');
const { spawn } = require('child_process');
const { DatabaseSync } = require('./sqlite-shim');

let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + JSON.stringify(x).slice(0, 200) : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function client(port) {
  const c = {
    sid: '',
    async call(method, url, body, raw) {
      const h = { 'Content-Type': 'application/json' }; if (c.sid) h.Cookie = 'sid=' + c.sid;
      const r = await fetch('http://localhost:' + port + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
      const sc = r.headers.get('set-cookie'); if (sc) { const m = sc.match(/sid=([a-f0-9]*)/); if (m) c.sid = m[1]; }
      if (raw) return { status: r.status, buf: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') };
      let j = null; try { j = await r.json(); } catch (e) {}
      return { status: r.status, body: j };
    },
    get(u, raw) { return c.call('GET', u, undefined, raw); },
    post(u, b) { return c.call('POST', u, b === undefined ? {} : b); },
    put(u, b) { return c.call('PUT', u, b); }
  };
  return c;
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');   // صورة PNG صالحة 1×1
const JPG = n => { const b = Buffer.alloc(n, 0x41); b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; return b; };
const future = d => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-blob-'));
  const PORT = 5500 + Math.floor(Math.random() * 700);
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')], {
    env: Object.assign({}, process.env, {
      PORT, DATA_DIR: dir, ADMIN_PASSWORD: 'Adm1nTest99', OWNER_REG_LIMIT: '30', PAYMENT_DEMO: '0', OTP_REQUIRED: '0', STORAGE_DRIVER: 'mysql'
    })
  });
  let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for (let i = 0; i < 150 && !log.includes('http://localhost'); i++) await sleep(100);
  if (!log.includes('http://localhost')) { console.error('SERVER DID NOT START\n' + log.slice(-1500)); process.exit(1); }

  const db = new DatabaseSync(path.join(dir, 'app.db'));
  const admin = client(PORT), owner = client(PORT), player = client(PORT), other = client(PORT);
  try {
    ok('storage driver is MySQL (BLOB in the database)', /\[التخزين\] mysql/.test(log), log.split('\n').find(l => l.includes('[التخزين]')));

    /* ---------- تجهيز: مالك + ملعب ---------- */
    ok('admin login', (await admin.post('/api/login', { email: 'admin@3almelshabab.com', password: 'Adm1nTest99' })).status === 200);
    const code = (await admin.post('/api/admin/codes', { label: 'blob test', days: 7 })).body.code;
    const reg = await owner.post('/api/owner/register', { name: 'مالك', phone: '01098765432', email: 'own@b.com', password: 'Passw0rdX', code, stadiumName: 'ملعب بلوب', address: 'سوهاج' });
    ok('owner register', reg.status === 201, reg.status);
    const sid = (await owner.get('/api/owner/stadiums')).body.stadiums[0].id;
    await owner.put('/api/owner/stadiums/' + sid, { price: 150, published: true, bookable: true });

    /* ---------- 1) صورة الملعب ---------- */
    const up = await owner.post('/api/owner/stadiums/' + sid + '/images', { dataUrl: 'data:image/png;base64,' + PNG.toString('base64'), filename: 'pitch-photo.png' });
    ok('upload a pitch photo', up.status === 201 && up.body.stadium.images.length === 1, up.status);
    const imgPath = up.body.stadium.images[0];
    const img = await client(PORT).get('/' + imgPath, true);
    ok('the photo is served from /uploads with the right type and bytes', img.status === 200 && img.type === 'image/png' && img.buf.equals(PNG), { status: img.status, type: img.type, bytes: img.buf.length });
    const meta = db.prepare("SELECT CONCAT(content_type,'|',byte_size,'|',filename) m FROM file_blobs WHERE k=?").get(imgPath);
    ok('type, size and original filename are stored', meta && meta.m === 'image/png|' + PNG.length + '|pitch-photo.png', meta && meta.m);
    const disk = ['uploads', 'receipts'].reduce((n, sub) => {
      const p = path.join(dir, sub);
      if (!fs.existsSync(p)) return n;
      return n + fs.readdirSync(p).length;
    }, 0);
    ok('nothing is written to disk (BLOB only)', disk === 0, disk);

    /* ---------- 2) الإيصال القديم (صف manual_payments من قبل 3.6.0) ---------- */
    const pr = await player.post('/api/register', { name: 'لاعب', email: 'p@b.com', phone: '01011112222', password: 'Passw0rdX' });
    const uid = pr.body.user.id;
    db.prepare('UPDATE users SET email_verified=1 WHERE email=?').run('p@b.com');
    ok('player login', (await player.post('/api/login', { email: 'p@b.com', password: 'Passw0rdX' })).status === 200);
    const bk = await player.post('/api/bookings', { stadiumId: sid, date: future(2), hour: 19, duration: 1, name: 'لاعب', phone: '01011112222' });
    ok('booking waits for payment', bk.status === 201 && bk.body.booking.status === 'pending_payment', bk.body && bk.body.booking && bk.body.booking.status);
    const bid = bk.body.booking.id;
    /* الصف والإيصال بيتكتبوا مباشرة: مسار رفع الإيصال اتشال في 3.6.0، بس الصفوف القديمة لسه بتتقرأ */
    db.prepare('INSERT INTO manual_payments(id,booking_id,user_id,method,amount,status,sender_ref,receipt_file,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run('MP-LEGACY1', bid, uid, 'instapay', 150, 'submitted', 'TRX-1', 'legacy.png', Date.now(), Date.now());
    db.exec("INSERT INTO file_blobs(k,content_type,byte_size,filename,body,created_at) VALUES('receipts/legacy.png','image/png'," + PNG.length + ",'transfer.png',X'" + PNG.toString('hex') + "'," + Date.now() + ")");
    ok('the legacy receipt row is readable from the database', !!db.prepare("SELECT k FROM file_blobs WHERE k='receipts/legacy.png'").get());

    const rcp = await player.get('/api/payments/booking/' + bid + '/receipt', true);
    ok('the booking owner can read their receipt', rcp.status === 200 && rcp.buf.equals(PNG), { status: rcp.status, bytes: rcp.buf.length });
    const own = await owner.get('/api/payments/booking/' + bid + '/receipt', true);
    ok('the pitch owner can read the receipt', own.status === 200 && own.buf.equals(PNG), own.status);
    const adm = await admin.get('/api/payments/booking/' + bid + '/receipt', true);
    ok('the admin can read the receipt', adm.status === 200 && adm.buf.equals(PNG), adm.status);
    const anon = await client(PORT).get('/api/payments/booking/' + bid + '/receipt', true);
    ok('a visitor is refused (401)', anon.status === 401, anon.status);
    await other.post('/api/register', { name: 'آخر', email: 'o@b.com', phone: '01011113333', password: 'Passw0rdX' });
    db.prepare('UPDATE users SET email_verified=1 WHERE email=?').run('o@b.com');
    ok('another player login', (await other.post('/api/login', { email: 'o@b.com', password: 'Passw0rdX' })).status === 200);
    const deny = await other.get('/api/payments/booking/' + bid + '/receipt', true);
    ok('another player is refused (404)', deny.status === 404, deny.status);
    const pubTry = await client(PORT).get('/uploads/legacy.png', true);
    ok('the receipt is not reachable from the public image path', pubTry.status === 404, pubTry.status);

    /* ---------- 3) حد الحجم ---------- */
    const big = await owner.post('/api/owner/stadiums/' + sid + '/images', { dataUrl: 'data:image/jpeg;base64,' + JPG(2000000).toString('base64'), filename: 'huge.jpg' });
    ok('an oversized photo is refused with a clear Arabic message', big.status === 413 && /كبير/.test(big.body.error || ''), big.body);
  } catch (e) {
    fail++; console.log('FAIL exception', e && (e.stack || e.message));
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) console.log(log.slice(-1500));
  srv.kill('SIGKILL');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
  process.exit(fail ? 1 : 0);
})();
