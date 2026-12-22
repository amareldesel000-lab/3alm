/* ============================================================================
   اختبار 3.6.0: حالة «البوابة لسه مش متظبطة» — اللي المستخدم هيشوفه قبل ما يحط مفاتيح Paymob.
   ----------------------------------------------------------------------------
   خادم حقيقي بقاعدة مؤقتة وبدون PAYMENTS_ENABLED (زي الحالة اللي هيحط فيها المفاتيح).
   بيتحقق من:
     1. الحجز على ملعب بيقبل الدفع بيتعمل pending_payment والموعد محجوز (مش تأكيد فوري بدون فلوس).
     2. صفحة الدفع بتقول بوضوح إن البطاقة مش متاحة دلوقتي — مفيش زر دفع ميت، ومفيش وسيلة للاعب.
     3. وضع التجربة للمسؤول فقط: اللاعب مايقدرش يأكد حجز مجاني.
     4. اشتراك Premium: مفيش زر دفع، الطلب بيتسجل، والإدارة تفعّله يدويًا.
     5. ملعب صاحبه أوقف الدفع الإلكتروني: الحجز يتأكد فورًا ويدفع في الملعب (سلوك مقصود).
     6. انتهاء المهلة بيحرر الموعد.
   التشغيل: node --no-warnings tests/paymob-missing.test.js
   ========================================================================== */
/* اختبارات الدخول القديمة بتشتغل على مسار كلمة المرور فقط. خطوة كود البريد ليها ملف مستقل: tests/login-otp.test.js */
process.env.OTP_REQUIRED = '0';
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('./sqlite-shim');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-nokey-')), PORT = 4400 + Math.floor(Math.random() * 300), B = 'http://localhost:' + PORT;
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + String(JSON.stringify(x)).slice(0, 220) : '')); };

class Client {
  constructor() { this.sid = ''; }
  async call(method, url, body) {
    const h = { 'Content-Type': 'application/json' }; if (this.sid) h.Cookie = 'sid=' + this.sid;
    const r = await fetch(B + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) { const m = sc.match(/sid=([a-f0-9]*)/); if (m) this.sid = m[1]; }
    let j = null; try { j = await r.json(); } catch (e) {}
    return { status: r.status, body: j };
  }
  get(u) { return this.call('GET', u); } post(u, b) { return this.call('POST', u, b === undefined ? {} : b); } put(u, b) { return this.call('PUT', u, b); }
}
const future = d => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);

(async () => {
  /* بدون PAYMENTS_ENABLED وبدون أي مفاتيح — ووضع التجربة متساب على افتراضيه (مفعّل) عشان نتأكد إنه للمسؤول بس */
  const env = { PORT, DATA_DIR: dir, ADMIN_PASSWORD: 'Adm1nTest99', OWNER_REG_LIMIT: '30' };
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')], { env: Object.assign({}, process.env, env), cwd: dir });
  let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for (let i = 0; i < 100 && !log.includes('http://localhost'); i++) await new Promise(r => setTimeout(r, 100));
  const db = new DatabaseSync(path.join(dir, 'app.db'));
  try {
    const admin = new Client(), P1 = new Client(), O1 = new Client(), anon = new Client();
    ok('admin login', (await admin.post('/api/login', { email: 'admin@3almelshabab.com', password: 'Adm1nTest99' })).status === 200);
    const r0 = await P1.post('/api/register', { name: 'No Key Player', email: 'nk@t.com', phone: '01012345671', password: 'Passw0rdX' });
    db.prepare('UPDATE users SET email_verified=1 WHERE email=?').run('nk@t.com');
    await P1.post('/api/login', { email: 'nk@t.com', password: 'Passw0rdX' });
    ok('register player', r0.status === 201);
    const code = (await admin.post('/api/admin/codes', { label: 'Owner NK', days: 7 })).body.code;
    ok('owner register', (await O1.post('/api/owner/register', { name: 'Owner NK', email: 'onk@t.com', phone: '01112345671', password: 'Passw0rdX', stadiumName: 'No Key FC', address: 'Sohag', code })).status === 201);
    const S1 = (await O1.get('/api/owner/stadiums')).body.stadiums[0];
    await O1.put('/api/owner/stadiums/' + S1.id, { price: 200, bookable: true, published: true });
    const bkRow = id => db.prepare('SELECT * FROM bookings WHERE id=?').get(id);

    /* ---------- 1) الحجز محجوز والدفع مش متاح ---------- */
    const cfgR = (await anon.get('/api/payments/config')).body;
    ok('1a. config says the gateway is off', cfgR.enabled === false);
    let r = await P1.post('/api/bookings', { stadiumId: S1.id, date: future(3), hour: 10, duration: 1, name: 'No Key', phone: '01012345678' });
    const bk = r.body.booking;
    ok('1b. booking is still created and held (not confirmed for free)', r.status === 201 && bk.status === 'pending_payment' && !!bk.holdExpiresAt, bk && bk.status);
    ok('1c. the slot is held for others', (await anon.get('/api/slots')).body.slots.some(x => x[0] === S1.id && x[1] === future(3) && x[2] === 10));
    r = await P1.get('/api/payments/booking/' + bk.id);
    ok('1d. checkout has NO payment method for a player (no dead button)', r.status === 200 && Object.keys(r.body.methods || {}).length === 0, r.body && r.body.methods);
    ok('1e. and says plainly that payment is unavailable', r.body.paymentUnavailable === true && r.body.gatewayReady === false && r.body.live === true, { unavailable: r.body.paymentUnavailable, gateway: r.body.gatewayReady, live: r.body.live });
    ok('1f. the slot is still counting down', r.body.holdSecondsLeft > 60 && r.body.canPay === false, r.body.holdSecondsLeft);
    ok('1g. starting a card payment is refused (404, gateway off)', (await P1.post('/api/payments/checkout', { bookingId: bk.id })).status === 404);
    ok('1h. a player cannot demo-pay a free booking (403)', (await P1.post('/api/payments/booking/' + bk.id + '/demo-pay', {})).status === 403 && bkRow(bk.id).status === 'pending_payment');
    ok('1i. owner payment settings show the card as unavailable', (await O1.get('/api/owner/stadiums')).body.stadiums[0].paySettings.paymob.available === false);

    /* ---------- 2) المسؤول: وضع التجربة متاح له فقط ---------- */
    r = await admin.get('/api/payments/booking/' + bk.id);
    ok('2a. admin sees the demo method', r.status === 404 || (r.body.methods && r.body.methods.demo) ? true : false);   // المسؤول مش صاحب الحجز: 404 مقبول
    const adminBk = await admin.post('/api/bookings', { stadiumId: S1.id, date: future(5), hour: 12, duration: 1, name: 'Admin Test', phone: '01012345678' });
    const abk = adminBk.body.booking;
    ok('2b. admin booking is held too', adminBk.status === 201 && abk.status === 'pending_payment');
    r = await admin.get('/api/payments/booking/' + abk.id);
    ok('2c. admin checkout offers the demo method', !!r.body.methods.demo && !r.body.methods.paymob, r.body && r.body.methods);
    ok('2d. admin demo-pay confirms without charging', (await admin.post('/api/payments/booking/' + abk.id + '/demo-pay', {})).status === 200 && bkRow(abk.id).status === 'confirmed');

    /* ---------- 3) Premium من غير بوابة ---------- */
    r = await O1.get('/api/owner/plan');
    ok('3a. plan state says card payment is not available', r.body.payment && r.body.payment.available === false, r.body.payment);
    ok('3b. owner starts on Pay As You Go', r.body.plan === 'payg');
    r = await O1.post('/api/owner/plan/choose', { plan: 'premium' });
    const sub = r.body.subscription;
    ok('3c. the request is still recorded (admin can settle it by hand)', r.status === 200 && sub && sub.status === 'awaiting', sub);
    r = await O1.post('/api/owner/plan/checkout', {});
    ok('3d. opening a card checkout says plainly it is unavailable (503, no dead button)', r.status === 503 && /غير مفعّل/.test(r.body.error || ''), r.body);
    ok('3e. no subscription payment row was created', db.prepare('SELECT COUNT(*) c FROM owner_sub_payments').get().c === 0);
    let ad = await admin.get('/api/admin/plans');
    ok('3f. admin sees the request and the gateway state', ad.body.queue.length === 1 && ad.body.gateway.available === false, ad.body.gateway);
    r = await admin.post('/api/admin/plans/subscriptions/' + sub.id + '/confirm', {});
    ok('3g. admin activates it by hand', r.status === 200 && db.prepare('SELECT status FROM owner_subscriptions WHERE id=?').get(sub.id).status === 'paid');
    r = await O1.get('/api/owner/plan');
    ok('3h. the owner sees an active 90-day period', r.body.premium.active === true && r.body.premium.daysLeft >= 89 && r.body.premium.daysLeft <= 90, r.body.premium);

    /* ---------- 4) ملعب صاحبه أوقف الدفع الإلكتروني ---------- */
    await O1.put('/api/owner/stadiums/' + S1.id + '/payment', { paymob: { on: false } });
    r = await P1.post('/api/bookings', { stadiumId: S1.id, date: future(4), hour: 11, duration: 1, name: 'Pitch Pay', phone: '01012345678' });
    ok('4a. card off for the pitch -> confirmed immediately (pay at the pitch)', r.status === 201 && r.body.booking.status === 'confirmed', r.body.booking && r.body.booking.status);
    ok('4b. nothing to pay for it', Object.keys((await P1.get('/api/payments/booking/' + r.body.booking.id)).body.methods).length === 0);

    /* ---------- 5) المهلة بتحرر الموعد ---------- */
    /* الخادم بيدي مهلة سماح دقيقتين بعد انتهاء الحجز (لتأخر الـ webhook) قبل ما يحرر الموعد */
    db.prepare('UPDATE bookings SET hold_expires_at=? WHERE id=?').run(Date.now() - 5 * 60000, bk.id);
    await anon.get('/api/slots');
    ok('5a. an unpaid held booking expires and frees the slot', bkRow(bk.id).status === 'expired' && !db.prepare('SELECT 1 FROM booking_slots WHERE booking_id=?').get(bk.id));
    r = await P1.get('/api/payments/booking/' + bk.id);
    ok('5b. the page then says the payment window is over (not "unavailable")', r.body.live === false && r.body.paymentUnavailable === false, { live: r.body.live, unavailable: r.body.paymentUnavailable });
  } catch (e) { fail++; console.log('FAIL exception', e); }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) console.log(log.slice(-2000));
  srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(fail ? 1 : 0);
})();
