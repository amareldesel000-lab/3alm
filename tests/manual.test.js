/* ============================================================================
   اختبار الدفع بعد 3.6.0: الدفع بالبطاقة فقط (Paymob)، والتحويلات اليدوية القديمة.
   ----------------------------------------------------------------------------
   InstaPay وفودافون كاش اتقفلوا: مفيش اختيار وسيلة، ومفيش رفع إيصال، ومفيش مسارات قديمة.
   اللي فضل (ولازم يفضل شغال) هو الصفوف القديمة اللي في manual_payments: صاحب الملعب أو
   المسؤول لسه بيقدر يأكد أو يرفض تحويلًا وصل قبل التغيير، والإيصال القديم لسه محمي،
   والاسترداد وسياسة الإلغاء زي ما هما. + إحداثيات الملاعب.
   التشغيل: node --no-warnings tests/manual.test.js
   ========================================================================== */
/* اختبارات الدخول القديمة بتشتغل على مسار كلمة المرور فقط. خطوة كود البريد ليها ملف مستقل: tests/login-otp.test.js */
process.env.OTP_REQUIRED = '0';
const { spawn } = require('child_process'), http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('./sqlite-shim');
const PORT = 4300 + Math.floor(Math.random() * 300), FAKE = PORT + 400, B = 'http://localhost:' + PORT;
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + String(JSON.stringify(x)).slice(0, 220) : '')); };
const PNG_BYTES = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
const fake = { n: 0 };
const fsrv = http.createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => { res.writeHead(201, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ id: 'pi_' + (++fake.n), client_secret: 'egy_csk_test_' + fake.n, intention_order_id: 9000 + fake.n })); }); });
class Client {
  constructor() { this.sid = ''; }
  async call(method, url, body) {
    const h = { 'Content-Type': 'application/json' }; if (this.sid) h.Cookie = 'sid=' + this.sid;
    const r = await fetch(B + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) { const m = sc.match(/sid=([a-f0-9]*)/); if (m) this.sid = m[1]; }
    const ct = r.headers.get('content-type') || ''; let j = null, buf = null;
    if (ct.startsWith('image/')) buf = Buffer.from(await r.arrayBuffer()); else { try { j = await r.json(); } catch (e) {} }
    return { status: r.status, body: j, ct, buf, headers: r.headers };
  }
  get(u) { return this.call('GET', u); } post(u, b) { return this.call('POST', u, b === undefined ? {} : b); } put(u, b) { return this.call('PUT', u, b); }
}
const future = d => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
(async () => {
  await new Promise(r => fsrv.listen(FAKE, r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-man-'));
  /* تخزين محلي عشان نقدر نحط إيصالًا قديمًا على القرص مباشرة (البديل BLOB في MySQL مش بيتكتب من الاختبار) */
  const env = { PORT, DATA_DIR: dir, ADMIN_PASSWORD: 'Adm1nTest99', PAYMENT_DEMO: '0', PAYMENTS_ENABLED: '1', STORAGE_DRIVER: 'local', PAYMOB_SECRET_KEY: 'egy_sk_test_X', PAYMOB_PUBLIC_KEY: 'egy_pk_test_X', PAYMOB_INTEGRATION_ID: '4242', PAYMOB_HMAC_SECRET: 'h',
    PAYMOB_BASE_URL: 'http://localhost:' + FAKE, APP_URL: 'https://shop.example.test', OWNER_REG_LIMIT: '50' };
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')], { env: Object.assign({}, process.env, env), cwd: dir });
  let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for (let i = 0; i < 100 && !log.includes('http://localhost'); i++) await new Promise(r => setTimeout(r, 100));
  const db = new DatabaseSync(path.join(dir, 'app.db'));
  try {
    const admin = new Client(), P1 = new Client(), P2 = new Client(), O1 = new Client(), O2 = new Client(), anon = new Client();
    ok('admin login', (await admin.post('/api/login', { email: 'admin@3almelshabab.com', password: 'Adm1nTest99' })).status === 200);
    const reg = async (c, n) => {
      const st = (await c.post('/api/register', { name: 'Player ' + n + ' Test', email: 'p' + n + '@t.com', phone: '0101234567' + n, password: 'Passw0rdX' })).status;
      db.prepare('UPDATE users SET email_verified=1 WHERE email=?').run('p' + n + '@t.com');   // تأكيد البريد شرط للدخول
      await c.post('/api/login', { email: 'p' + n + '@t.com', password: 'Passw0rdX' });
      return st;
    };
    ok('register players', (await reg(P1, 1)) === 201 && (await reg(P2, 2)) === 201);
    const mkOwner = async (c, n) => {
      const code = (await admin.post('/api/admin/codes', { label: 'Owner ' + n + ' verified', days: 7 })).body.code;
      const r = await c.post('/api/owner/register', { name: 'Owner ' + n + ' Test', email: 'o' + n + '@t.com', phone: '0111234567' + n, password: 'Passw0rdX', stadiumName: 'Pitch ' + n + ' FC', address: 'Sohag street ' + n, code });
      const st = (await c.get('/api/owner/stadiums')).body.stadiums[0];
      await c.put('/api/owner/stadiums/' + st.id, { price: 200, bookable: true, published: true });
      return st.id;
    };
    const S1 = await mkOwner(O1, 1), S2 = await mkOwner(O2, 2);
    const seed = (await anon.get('/api/stadiums')).body.stadiums.find(s => s.bookable && s.open <= 10 && s.close >= 16);
    let day = 3; const book = (c, sid, hour, dur) => c.post('/api/bookings', { stadiumId: sid, date: future(day), hour, duration: dur || 1, name: 'Test Name', phone: '01012345678' });
    const bkRow = id => db.prepare('SELECT * FROM bookings WHERE id=?').get(id), mp = id => db.prepare('SELECT * FROM manual_payments WHERE booking_id=?').get(id);

    /* صف تحويل يدوي قديم (زي اللي موجود في قاعدة بيانات شغالة قبل 3.6.0) */
    let mpSeq = 0;
    const legacy = (bid, method, status, ref, receipt) => {
      const b = bkRow(bid);
      db.prepare('INSERT INTO manual_payments(id,booking_id,user_id,method,amount,status,sender_ref,receipt_file,submitted_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        .run('MP-LEGACY' + (++mpSeq), bid, b.user_id, method, b.price, status, ref || '', receipt || null, status === 'submitted' ? Date.now() : null, Date.now(), Date.now());
    };

    /* ---------- 1) الملعب اللي بيقبل الدفع: البطاقة بس ---------- */
    ok('1a. Paymob is on for the owner stadium by default', (await O1.get('/api/owner/stadiums')).body.stadiums[0].paySettings.paymob.on === true);
    let r = await book(P1, S1, 10, 2); const bk = r.body.booking;
    ok('1b. booking pending_payment + hold <= 30min + checkout link', r.status === 201 && bk.status === 'pending_payment' && bk.holdExpiresAt - Date.now() <= 30 * 60000 + 2000 && /\/checkout\/BK-/.test(bk.payUrl), bk.status);
    ok('1c. slot held (double booking refused)', (await book(P2, S1, 11)).status === 409);
    r = await P1.get('/api/payments/booking/' + bk.id);
    ok('1d. checkout offers the card only', r.status === 200 && !!r.body.methods.paymob && !r.body.methods.instapay && !r.body.methods.vodafone && !r.body.methods.demo, Object.keys(r.body.methods || {}));
    ok('1e. other player cannot read it (404)', (await P2.get('/api/payments/booking/' + bk.id)).status === 404);
    ok('1f. anonymous cannot (401)', (await anon.get('/api/payments/booking/' + bk.id)).status === 401);
    ok('1g. choosing InstaPay is gone (404)', (await P1.post('/api/payments/booking/' + bk.id + '/method', { method: 'instapay' })).status === 404);
    ok('1h. sending a transfer reference is gone (404)', (await P1.post('/api/payments/booking/' + bk.id + '/submit', { reference: 'REF-12345678' })).status === 404);
    ok('1i. no manual row was created for the new booking', !mp(bk.id));

    /* ---------- 2) التحويل القديم: الطابور ---------- */
    legacy(bk.id, 'instapay', 'submitted', 'REF-OLD-0001');
    r = await O1.get('/api/owner/payments');
    ok('2a. an old transfer still shows in the owner queue', r.body.queue.length === 1 && r.body.queue[0].bookingId === bk.id && r.body.queue[0].state === 'submitted' && r.body.queue[0].reference === 'REF-OLD-0001', r.body.queue);
    ok('2b. queue shows the old method label', r.body.queue[0].method === 'instapay' && /InstaPay/.test(r.body.queue[0].methodLabel), r.body.queue[0].methodLabel);
    ok('2c. other owner sees nothing (isolation)', (await O2.get('/api/owner/payments')).body.queue.length === 0);
    ok('2d. admin sees it too', (await admin.get('/api/admin/payments')).body.queue.length === 1);
    ok('2e. player cannot read the owner queue (403)', (await P1.get('/api/owner/payments')).status === 403);

    /* ---------- 3) تأكيد التحويل القديم ---------- */
    ok('3a. player cannot confirm own payment (403)', (await P1.post('/api/owner/payments/' + bk.id + '/confirm')).status === 403);
    ok('3b. other owner cannot confirm (404)', (await O2.post('/api/owner/payments/' + bk.id + '/confirm')).status === 404);
    r = await O1.post('/api/owner/payments/' + bk.id + '/confirm');
    ok('3c. owner confirms -> booking confirmed + paid_at + method kept', r.status === 200 && bkRow(bk.id).status === 'confirmed' && !!bkRow(bk.id).paid_at && bkRow(bk.id).pay_method === 'instapay' && mp(bk.id).status === 'paid', { st: r.status, row: bkRow(bk.id).status });
    ok('3d. confirming twice is harmless', (await O1.post('/api/owner/payments/' + bk.id + '/confirm')).body.already === true);
    ok('3e. confirmed booking leaves the queue', (await O1.get('/api/owner/payments')).body.queue.length === 0);

    /* ---------- 4) الإيصال القديم لسه محمي ---------- */
    day = 5; const b2 = (await book(P2, S1, 14)).body.booking;
    fs.mkdirSync(path.join(dir, 'receipts'), { recursive: true });   // جذر التخزين المحلي = DATA_DIR
    fs.writeFileSync(path.join(dir, 'receipts', 'legacyreceipt0000000000001.png'), PNG_BYTES);   // إيصال قديم على القرص
    legacy(b2.id, 'vodafone', 'submitted', 'VF-OLD-7788', 'legacyreceipt0000000000001.png');
    const rc = '/api/payments/booking/' + b2.id + '/receipt';
    const g = c => c.get(rc);
    let x = await g(P2);
    ok('4a. player sees the old receipt', x.status === 200 && x.ct.startsWith('image/png') && /private/.test(x.headers.get('cache-control')));
    ok('4b. stadium owner sees it', (await g(O1)).status === 200);
    ok('4c. admin sees it', (await g(admin)).status === 200);
    ok('4d. other player blocked (404)', (await g(P1)).status === 404);
    ok('4e. other owner blocked (404)', (await g(O2)).status === 404);
    ok('4f. anonymous blocked (401)', (await g(anon)).status === 401);
    ok('4g. not reachable from /uploads', (await fetch(B + '/uploads/legacyreceipt0000000000001.png')).status === 404);

    /* ---------- 5) رفض التحويل القديم ---------- */
    ok('5a. reject requires a reason (400)', (await O1.post('/api/owner/payments/' + b2.id + '/reject', { reason: ' ' })).status === 400);
    ok('5b. other owner cannot reject (404)', (await O2.post('/api/owner/payments/' + b2.id + '/reject', { reason: 'no money' })).status === 404);
    r = await O1.post('/api/owner/payments/' + b2.id + '/reject', { reason: 'المبلغ لم يصل' });
    ok('5c. owner rejects with a reason', r.status === 200);
    ok('5d. booking cancelled, row rejected, slot freed at once', bkRow(b2.id).status === 'cancelled' && mp(b2.id).status === 'rejected' && !db.prepare('SELECT 1 FROM booking_slots WHERE booking_id=?').get(b2.id));
    ok('5e. the player sees why', (await P2.get('/api/bookings/mine')).body.bookings.find(z => z.id === b2.id).cancelReason.includes('المبلغ لم يصل'));
    ok('5f. the slot can be booked again immediately', (await book(P1, S1, 14)).status === 201);
    ok('5g. rejecting a confirmed booking is refused (409)', (await O1.post('/api/owner/payments/' + bk.id + '/reject', { reason: 'late reject' })).status === 409);

    /* ---------- 6) الاسترداد (نفس السياسة) ---------- */
    r = await O1.post('/api/owner/bookings/' + bk.id + '/cancel', { reason: 'maintenance' });
    ok('6a. owner cancels a paid booking -> refund owed = price', r.status === 200 && bkRow(bk.id).refund_status === 'owed' && bkRow(bk.id).refund_amount === 400, bkRow(bk.id));
    ok('6b. refund appears in the owner list', (await O1.get('/api/owner/payments')).body.refunds.some(z => z.bookingId === bk.id && z.amount === 400));
    ok('6c. other owner cannot mark it refunded (404)', (await O2.post('/api/owner/bookings/' + bk.id + '/refunded')).status === 404);
    ok('6d. player cannot mark it refunded (403)', (await P1.post('/api/owner/bookings/' + bk.id + '/refunded')).status === 403);
    ok('6e. owner marks it refunded', (await O1.post('/api/owner/bookings/' + bk.id + '/refunded')).status === 200 && bkRow(bk.id).refund_status === 'refunded');
    ok('6f. marking twice is refused (409)', (await O1.post('/api/owner/bookings/' + bk.id + '/refunded')).status === 409);

    /* ---------- 7) ملعب صاحبه أوقف الدفع الإلكتروني ---------- */
    ok('7a. turning card payment off', (await admin.put('/api/admin/stadiums/' + seed.id + '/payment', { paymob: { on: false } })).status === 200);
    day = 3; r = await book(P1, seed.id, 10);
    ok('7b. no online payment -> confirmed immediately (pay at the pitch)', r.status === 201 && r.body.booking.status === 'confirmed' && !bkRow(r.body.booking.id).hold_expires_at, r.body.booking && r.body.booking.status);
    ok('7c. cancelling an unpaid (pay-at-pitch) booking records no refund', (await P1.post('/api/bookings/' + r.body.booking.id + '/cancel')).status === 200 && db.prepare("SELECT COUNT(*) c FROM bookings WHERE refund_status='owed'").get().c === 0);

    /* ---------- 8) سياسة الإلغاء: قبل 24 ساعة إلغاء ذاتي، وداخلها طلب لصاحب الملعب ---------- */
    const cairoHour = (new Date().getUTCHours() + 2) % 24, tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const lateHour = (cairoHour - 1 + 24) % 24;                    // أقل من 24 ساعة من الآن
    let seq = 0;
    const mkPaid = async () => {                                   // حجز مدفوع مؤكد على ملعب O1 بموعد قريب
      day = 10 + (seq++);
      const b = (await book(P2, S1, 13)).body.booking;
      db.prepare("UPDATE bookings SET status='confirmed', paid_at=?, date=?, hour=? WHERE id=?").run(Date.now(), tomorrow, lateHour, b.id);
      return b.id;
    };
    const lateId = await mkPaid();
    r = await P2.post('/api/bookings/' + lateId + '/cancel');
    ok('8a. player cannot self-cancel inside the 24h window (409)', r.status === 409 && r.body.field === 'cancelRequest', r.body);
    ok('8b. booking stays confirmed after the refused cancel', bkRow(lateId).status === 'confirmed');
    r = await P2.post('/api/bookings/' + lateId + '/cancel-request', { reason: 'urgent' });
    ok('8c. player sends a cancellation request -> pending', r.status === 200 && bkRow(lateId).cancel_req_status === 'pending' && bkRow(lateId).cancel_req_reason === 'urgent');
    ok('8d. a second request is refused (409)', (await P2.post('/api/bookings/' + lateId + '/cancel-request', {})).status === 409);
    ok('8e. the request reaches the stadium owner', (await O1.get('/api/owner/cancel-requests')).body.requests.some(z => z.bookingId === lateId));
    ok('8f. other owner does not see it', !(await O2.get('/api/owner/cancel-requests')).body.requests.some(z => z.bookingId === lateId));
    ok('8g. player cannot decide the request (403)', (await P2.post('/api/owner/bookings/' + lateId + '/cancel-request', { action: 'approve' })).status === 403);
    r = await O1.post('/api/owner/bookings/' + lateId + '/cancel-request', { action: 'approve' });
    ok('8h. owner approves -> cancelled with full refund', r.status === 200 && bkRow(lateId).status === 'cancelled' && bkRow(lateId).refund_status === 'owed' && bkRow(lateId).refund_amount === bkRow(lateId).price);
    const lateId3 = await mkPaid();
    await P2.post('/api/bookings/' + lateId3 + '/cancel-request', {});
    const dedR = await O1.post('/api/owner/bookings/' + lateId3 + '/cancel-request', { action: 'deduct', amount: 30, note: 'late' });
    ok('8i. owner deducts an amount he chooses -> rest refunded', dedR.status === 200 && bkRow(lateId3).status === 'cancelled' && bkRow(lateId3).deduction_amount === 30 && bkRow(lateId3).refund_amount === bkRow(lateId3).price - 30 && bkRow(lateId3).refund_status === 'owed');
    const lateId4 = await mkPaid();
    await P2.post('/api/bookings/' + lateId4 + '/cancel-request', {});
    ok('8j. a deduction above the price is rejected (400)', (await O1.post('/api/owner/bookings/' + lateId4 + '/cancel-request', { action: 'deduct', amount: 99999 })).status === 400);
    const lateId5 = await mkPaid();
    await P2.post('/api/bookings/' + lateId5 + '/cancel-request', {});
    const fullDed = await O1.post('/api/owner/bookings/' + lateId5 + '/cancel-request', { action: 'deduct', amount: bkRow(lateId5).price });
    ok('8k. deducting the full price leaves nothing to refund', fullDed.status === 200 && bkRow(lateId5).refund_status === 'none' && bkRow(lateId5).refund_amount === 0);
    const lateB2 = await mkPaid();
    r = await O1.post('/api/owner/bookings/' + lateB2 + '/cancel', { reason: 'pitch closed' });
    ok('8l. owner cancels inside the 24h window: full refund still owed', r.status === 200 && bkRow(lateB2).refund_status === 'owed' && bkRow(lateB2).refund_amount === bkRow(lateB2).price);
    day = 2; const earlyId = (await book(P1, S1, 11)).body.booking.id;
    db.prepare("UPDATE bookings SET status='confirmed', paid_at=? WHERE id=?").run(Date.now(), earlyId);
    r = await P1.post('/api/bookings/' + earlyId + '/cancel');
    ok('8m. player cancels well before the slot: full refund owed', r.status === 200 && r.body.refundOwed === true && bkRow(earlyId).refund_status === 'owed' && bkRow(earlyId).refund_amount === bkRow(earlyId).price, { refundOwed: r.body && r.body.refundOwed, row: bkRow(earlyId).refund_amount });
    ok('8n. policy numbers come from policy.json', require('../policy.json').freeCancellationHours === 24 && r.body.cancelHours === 24);
    ok('8o. a request is refused when outside the 24h window (self-cancel instead)', (await P1.post('/api/bookings/' + earlyId + '/cancel-request', {})).status === 400);

    /* ---------- 9) الإفراج التلقائي عند انتهاء المهلة ---------- */
    day = 7; const b4 = (await book(P1, S1, 9)).body.booking; legacy(b4.id, 'instapay', 'awaiting');
    db.prepare('UPDATE bookings SET hold_expires_at=? WHERE id=?').run(Date.now() - 1000, b4.id);
    await anon.get('/api/slots');
    ok('9a. an expired hold releases the slot (booking expired, old row expired)', bkRow(b4.id).status === 'expired' && mp(b4.id).status === 'expired' && !db.prepare('SELECT 1 FROM booking_slots WHERE booking_id=?').get(b4.id));
    const b5 = (await book(P1, S1, 12)).body.booking; legacy(b5.id, 'instapay', 'submitted', 'REF-LATE-0001');
    db.prepare('UPDATE bookings SET hold_expires_at=? WHERE id=?').run(Date.now() - 1000, b5.id); await anon.get('/api/slots');
    ok('9b. expired-after-submit still visible in the queue as expired', (await O1.get('/api/owner/payments')).body.queue.some(z => z.bookingId === b5.id && z.state === 'expired'));
    ok('9c. owner can still confirm it if the slot is free (money arrived late)', (await O1.post('/api/owner/payments/' + b5.id + '/confirm')).status === 200 && bkRow(b5.id).status === 'confirmed');
    const b6 = (await book(P1, S1, 17)).body.booking; legacy(b6.id, 'instapay', 'submitted', 'REF-LATE-0002');
    db.prepare('UPDATE bookings SET hold_expires_at=? WHERE id=?').run(Date.now() - 1000, b6.id); await anon.get('/api/slots');
    ok('9d. someone else takes the freed slot', (await book(P2, S1, 17)).status === 201);
    r = await O1.post('/api/owner/payments/' + b6.id + '/confirm');
    ok('9e. late confirm refused (409) when the slot was taken, nothing double-sold', r.status === 409 && bkRow(b6.id).status === 'expired');

    /* ---------- 10) الإحداثيات ---------- */
    const seedS = (await anon.get('/api/stadiums')).body.stadiums;
    ok('10a. all 6 seeded stadiums have coordinates inside Sohag area', seedS.filter(s => !/Pitch/.test(s.name)).every(s => s.lat > 26.4 && s.lat < 26.7 && s.lng > 31.5 && s.lng < 31.9) && seedS.filter(s => s.lat != null).length >= 6);
    ok('10b. owner stadium has no coordinates by default (null)', (await O1.get('/api/owner/stadiums')).body.stadiums[0].lat === null);
    const up = '/api/owner/stadiums/' + S1;
    ok('10c. lat out of range rejected', (await O1.put(up, { lat: 91, lng: 31.7 })).status === 400);
    ok('10d. lng out of range rejected', (await O1.put(up, { lat: 26.5, lng: 181 })).status === 400);
    ok('10e. only one of the two rejected', (await O1.put(up, { lat: 26.5, lng: '' })).status === 400);
    ok('10f. non-number rejected', (await O1.put(up, { lat: 'abc', lng: 31.7 })).status === 400);
    r = await O1.put(up, { lat: '26.5569', lng: '31.6948' });
    ok('10g. valid coordinates saved (string or number)', r.status === 200 && r.body.stadium.lat === 26.5569 && r.body.stadium.lng === 31.6948);
    ok('10h. public list exposes them for the map', (await anon.get('/api/stadiums')).body.stadiums.find(s => s.id === S1).lat === 26.5569);
    ok('10i. other owner cannot edit them (404)', (await O2.put(up, { lat: 1, lng: 1 })).status === 404);
    ok('10j. admin can edit any stadium location', (await admin.put('/api/admin/stadiums/' + S1, { lat: 26.56, lng: 31.7 })).body.stadium.lat === 26.56);
    r = await O1.put(up, { lat: '', lng: '' });
    ok('10k. clearing coordinates is allowed (optional)', r.status === 200 && r.body.stadium.lat === null && r.body.stadium.lng === null);
  } catch (e) { fail++; console.log('FAIL exception', e); }
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); if (fail) console.log(log.slice(-2500));
  srv.kill(); fsrv.close(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(fail ? 1 : 0);
})();
