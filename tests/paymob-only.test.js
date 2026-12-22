/* ============================================================================
   اختبار 3.6.0: الدفع بالبطاقة عبر Paymob فقط + اشتراك Premium من نفس البوابة.
   ----------------------------------------------------------------------------
   خادم حقيقي + قاعدة مؤقتة + خادم Paymob وهمي (زي payments.test.js).
   بيتحقق من:
     1. InstaPay وفودافون كاش اتقفلوا: مش بيظهروا في صفحة الدفع، ومساراتهم القديمة اتشالت.
     2. صفحة الدفع بقت البطاقة بس، والحجز ما بيتأكدش غير بعد webhook متحقَّق من توقيعه.
     3. اشتراك Premium بيتدفع من نفس البوابة، والتفعيل بيجي من الـ webhook مش من زيارة الصفحة.
     4. التكرار آمن: نفس العملية مرتين ما بتفعّلش الاشتراك مرتين، والمبلغ الغلط ما بيفعّلش حاجة.
     5. الإدارة لسه تقدر تفعّل اشتراكًا يدويًا لفلوس وصلت خارج البوابة.
   التشغيل: node --no-warnings tests/paymob-only.test.js
   ========================================================================== */
/* اختبارات الدخول القديمة بتشتغل على مسار كلمة المرور فقط. خطوة كود البريد ليها ملف مستقل: tests/login-otp.test.js */
process.env.OTP_REQUIRED = '0';
const { spawn } = require('child_process'), http = require('http'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('./sqlite-shim');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-pom-')), PORT = 3900 + Math.floor(Math.random() * 300), FAKE = PORT + 400, B = 'http://localhost:' + PORT;
const HMAC = 'test-hmac-secret', SK = 'egy_sk_test_FAKE', PK = 'egy_pk_test_FAKE', INTEG = 4242;
const DAY = 86400000;
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + String(JSON.stringify(x)).slice(0, 220) : '')); };

/* ---- Paymob وهمي ---- */
const fake = { intentions: [], nextOrder: 9000 };
const fsrv = http.createServer((req, res) => {
  let b = ''; req.on('data', c => b += c); req.on('end', () => {
    const j = b ? JSON.parse(b) : {}, out = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url === '/v1/intention/') {
      if (req.headers.authorization !== 'Token ' + SK) return out(401, { detail: 'bad key' });
      fake.intentions.push(j); return out(201, { id: 'pi_' + fake.intentions.length, client_secret: 'egy_csk_test_' + fake.intentions.length, intention_order_id: ++fake.nextOrder });
    }
    out(404, {});
  });
});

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

/* ---- توقيع HMAC بنفس ترتيب الحقول اللي في server/payments.js ---- */
const FIELDS = ['amount_cents', 'created_at', 'currency', 'error_occured', 'has_parent_transaction', 'id', 'integration_id', 'is_3d_secure', 'is_auth', 'is_capture', 'is_refunded', 'is_standalone_payment', 'is_voided', 'order.id', 'owner', 'pending', 'source_data.pan', 'source_data.sub_type', 'source_data.type', 'success'];
const sign = obj => crypto.createHmac('sha512', HMAC).update(FIELDS.map(f => String(f.split('.').reduce((o, k) => o[k], obj))).join('')).digest('hex');
let txnSeq = 700;
const mkTx = (payment, over) => Object.assign({
  id: ++txnSeq, amount_cents: payment.amount_cents, created_at: '2026-12-22T10:00:00.000000', currency: 'EGP', error_occured: false, has_parent_transaction: false, integration_id: INTEG,
  is_3d_secure: true, is_auth: false, is_capture: false, is_refunded: false, is_standalone_payment: true, is_voided: false,
  order: { id: payment.paymob_order_id, merchant_order_id: payment.id }, owner: 7, pending: false,
  source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' }, success: true, data: { message: 'Approved' }
}, over || {});
const hook = (obj, hmac) => fetch(B + '/api/payments/paymob/webhook?hmac=' + (hmac === undefined ? sign(obj) : hmac), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'TRANSACTION', obj }) }).then(async r => ({ status: r.status, body: await r.json().catch(() => null) }));

(async () => {
  await new Promise(r => fsrv.listen(FAKE, r));
  const env = { PORT, DATA_DIR: dir, ADMIN_PASSWORD: 'Adm1nTest99', OWNER_REG_LIMIT: '30', PAYMENT_DEMO: '0', PAYMENTS_ENABLED: '1',
    PAYMOB_SECRET_KEY: SK, PAYMOB_PUBLIC_KEY: PK, PAYMOB_INTEGRATION_ID: String(INTEG), PAYMOB_HMAC_SECRET: HMAC,
    PAYMOB_BASE_URL: 'http://localhost:' + FAKE, APP_URL: 'https://shop.example.test' };
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')], { env: Object.assign({}, process.env, env), cwd: dir });
  let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for (let i = 0; i < 100 && !log.includes('http://localhost'); i++) await new Promise(r => setTimeout(r, 100));
  const db = new DatabaseSync(path.join(dir, 'app.db'));
  try {
    const admin = new Client(), P1 = new Client(), P2 = new Client(), O1 = new Client(), anon = new Client();
    ok('admin login', (await admin.post('/api/login', { email: 'admin@3almelshabab.com', password: 'Adm1nTest99' })).status === 200);
    const reg = async (c, n) => {
      const st = (await c.post('/api/register', { name: 'Player ' + n + ' Test', email: 'p' + n + '@t.com', phone: '0101234567' + n, password: 'Passw0rdX' })).status;
      db.prepare('UPDATE users SET email_verified=1 WHERE email=?').run('p' + n + '@t.com');
      await c.post('/api/login', { email: 'p' + n + '@t.com', password: 'Passw0rdX' });
      return st;
    };
    ok('register players', (await reg(P1, 1)) === 201 && (await reg(P2, 2)) === 201);
    const mkOwner = async (c, n) => {
      const code = (await admin.post('/api/admin/codes', { label: 'Owner ' + n, days: 7 })).body.code;
      const r = await c.post('/api/owner/register', { name: 'Owner ' + n, email: 'o' + n + '@t.com', phone: '0111234567' + n, password: 'Passw0rdX', stadiumName: 'Pitch ' + n + ' FC', address: 'Sohag street ' + n, code });
      if (r.status !== 201) throw new Error('owner register: ' + JSON.stringify(r.body));
      const st = (await c.get('/api/owner/stadiums')).body.stadiums[0];
      await c.put('/api/owner/stadiums/' + st.id, { price: 200, bookable: true, published: true });
      return (await c.get('/api/owner/stadiums')).body.stadiums[0];
    };
    const S1 = await mkOwner(O1, 1);
    const bkRow = id => db.prepare('SELECT * FROM bookings WHERE id=?').get(id);
    const subRow = id => db.prepare('SELECT * FROM owner_subscriptions WHERE id=?').get(id);
    /* التوقيع بيتحسب على الصف المحفوظ في القاعدة (زي ما Paymob بيبعته)، مش على رد الـ API */
    const payRow = id => db.prepare('SELECT * FROM payments WHERE id=?').get(id);
    const subPayRow = id => db.prepare('SELECT * FROM owner_sub_payments WHERE id=?').get(id);

    /* ---------- 1) البطاقة فقط ---------- */
    const cfgR = (await anon.get('/api/payments/config')).body;
    ok('1a. config: Paymob enabled, no secret leaks', cfgR.enabled === true && !JSON.stringify(cfgR).includes(SK));
    let r = await P1.post('/api/bookings', { stadiumId: S1.id, date: future(3), hour: 10, duration: 1, name: 'Card Player', phone: '01012345678' });
    const bk = r.body.booking;
    ok('1b. booking on a card pitch waits for payment (not confirmed)', r.status === 201 && bk.status === 'pending_payment' && !!bk.holdExpiresAt, bk && bk.status);
    r = await P1.get('/api/payments/booking/' + bk.id);
    ok('1c. checkout offers card only', r.status === 200 && !!r.body.methods.paymob && !r.body.methods.instapay && !r.body.methods.vodafone && !r.body.methods.demo, Object.keys(r.body.methods || {}));
    ok('1d. nothing is "unavailable" while the gateway is configured', r.body.paymentUnavailable === false && r.body.gatewayReady === true);
    ok('1e. old method picker is gone (404)', (await P1.post('/api/payments/booking/' + bk.id + '/method', { method: 'instapay' })).status === 404);
    ok('1f. old transfer submission is gone (404)', (await P1.post('/api/payments/booking/' + bk.id + '/submit', { reference: 'REF12345' })).status === 404);
    ok('1g. demo payment is admin-only (403 for a player)', (await P1.post('/api/payments/booking/' + bk.id + '/demo-pay', {})).status === 403);

    /* ---------- 2) إعدادات الملعب: البطاقة بس ---------- */
    const payUrl = '/api/owner/stadiums/' + S1.id + '/payment';
    r = await O1.put(payUrl, { instapay: { number: '01012345678', on: true } });
    ok('2a. InstaPay settings are no longer accepted (400)', r.status === 400, r.body);
    r = await O1.get('/api/owner/stadiums');
    const ps = r.body.stadiums[0].paySettings;
    ok('2b. owner settings expose card only', !!ps.paymob && !ps.instapay && !ps.vodafone && ps.paymob.available === true, ps);
    ok('2c. numbers are not in the public stadium list', !JSON.stringify((await anon.get('/api/stadiums')).body).includes('paySettings'));

    /* ---------- 3) الدفع بالبطاقة ---------- */
    r = await P2.post('/api/payments/checkout', { bookingId: bk.id });
    ok('3a. another player cannot pay my booking (404)', r.status === 404);
    r = await P1.post('/api/payments/checkout', { bookingId: bk.id });
    const pay1 = r.body.payment;
    ok('3b. checkout creates a Paymob session and returns the hosted URL', r.status === 201 && /unifiedcheckout/.test(r.body.checkoutUrl) && pay1.status === 'pending', r.status);
    ok('3c. amount comes from the server (price x 100)', fake.intentions[0].amount === S1.price * 100 && fake.intentions[0].currency === 'EGP', fake.intentions[0] && fake.intentions[0].amount);
    ok('3d. booking is still pending before the webhook', bkRow(bk.id).status === 'pending_payment');
    let h = await hook(mkTx(payRow(pay1.id)), 'deadbeef');
    ok('3e. webhook with a bad signature is rejected (401) and changes nothing', h.status === 401 && bkRow(bk.id).status === 'pending_payment');
    h = await hook(mkTx(payRow(pay1.id)));
    ok('3f. verified webhook confirms the booking', h.status === 200 && h.body.outcome === 'paid' && bkRow(bk.id).status === 'confirmed' && payRow(pay1.id).status === 'paid', h.body);
    h = await hook(mkTx(payRow(pay1.id)));
    ok('3g. replaying the same transaction is a no-op', h.body.outcome === 'duplicate' || h.body.outcome === 'already_paid', h.body);

    /* ---------- 3x) تحويل عملية موقّعة على دفعة تانية (merchant_order_id مش داخل التوقيع) ---------- */
    /* Paymob مش بتوقّع order.merchant_order_id، فأي حد يقدر يغيّره في جسم العملية والتوقيع يفضل صح.
       لو المطابقة بتبدأ بالمعرّف ده، عملية حقيقية بمبلغ معيّن تقدر تأكّد دفعة تانية بنفس المبلغ. */
    const bk2 = (await P2.post('/api/bookings', { stadiumId: S1.id, date: future(3), hour: 12, duration: 1, name: 'Second Player', phone: '01012345679' })).body.booking;
    const payX = (await P2.post('/api/payments/checkout', { bookingId: bk2.id })).body.payment;
    ok('3x1. second payment has the same amount as the first', payRow(payX.id).amount_cents === payRow(pay1.id).amount_cents);
    const original = mkTx(payRow(pay1.id)), originalSig = sign(original);
    const stolen = JSON.parse(JSON.stringify(original));
    stolen.order = { id: payRow(pay1.id).paymob_order_id, merchant_order_id: payX.id };
    h = await hook(stolen, originalSig);   // نفس التوقيع الأصلي بالحرف
    ok('3x2. a signed transaction re-pointed at another payment never touches it',
      h.status === 200 && h.body.outcome !== 'paid' && bkRow(bk2.id).status === 'pending_payment' && payRow(payX.id).status === 'pending', h.body);
    /* الحالة الوحيدة اللي كانت بتعدّي: الصف الهدف لسه من غير paymob_order_id */
    db.prepare('UPDATE payments SET paymob_order_id=NULL WHERE id=?').run(payX.id);
    h = await hook(stolen, originalSig);
    ok('3x3. …even when the target row has no order id recorded',
      h.status === 200 && h.body.outcome !== 'paid' && bkRow(bk2.id).status === 'pending_payment' && payRow(payX.id).status === 'pending', h.body);

    /* ---------- 3y) صف «معلّق» من غير جلسة دفع ما يقفلش الحجز للأبد ---------- */
    const bk4 = (await P1.post('/api/bookings', { stadiumId: S1.id, date: future(3), hour: 13, duration: 1, name: 'Stuck Player', phone: '01012345678' })).body.booking;
    db.prepare("INSERT INTO payments(id,booking_id,user_id,amount_cents,currency,status,mode,created_at,updated_at) VALUES('PAY-0000STUK',?,?,?,?,'pending','test',?,?)")
      .run(bk4.id, db.prepare("SELECT id FROM users WHERE email='p1@t.com'").get().id, bk4.price * 100, 'EGP', Date.now(), Date.now());
    const stuck = await P1.post('/api/payments/checkout', { bookingId: bk4.id });
    ok('3y. a stuck pending payment does not block a new checkout', stuck.status === 201 && !!stuck.body.checkoutUrl && db.prepare("SELECT status FROM payments WHERE id='PAY-0000STUK'").get().status === 'failed', { status: stuck.status, body: stuck.body });
    ok('3h. payment row is paid exactly once', db.prepare("SELECT COUNT(*) c FROM payments WHERE booking_id=? AND status='paid'").get(bk.id).c === 1);

    /* ---------- 4) Premium عبر نفس البوابة ---------- */
    r = await O1.get('/api/owner/plan');
    ok('4a. owner starts on Pay As You Go', r.body.plan === 'payg');
    ok('4b. plan state says card payment is available', r.body.payment && r.body.payment.available === true && r.body.payment.amount === 500, r.body.payment);
    ok('4c. player cannot open the owner plan', (await P1.get('/api/owner/plan')).status === 403);
    ok('4d. owner cannot open the admin plans', (await O1.get('/api/admin/plans')).status === 403);
    ok('4e. checkout without a pending request is refused (409)', (await O1.post('/api/owner/plan/checkout', {})).status === 409);
    r = await O1.post('/api/owner/plan/choose', { plan: 'premium' });
    const sub = r.body.subscription;
    ok('4f. choosing Premium opens a request with the card method', r.status === 200 && sub && sub.status === 'awaiting' && sub.method === 'paymob' && sub.amount === 500 && sub.days === 90, sub);
    ok('4g. premium is not active before payment', r.body.premium.active === false);
    r = await O1.post('/api/owner/plan/checkout', {});
    const subPay = r.body.payment;
    const subIntention = fake.intentions[fake.intentions.length - 1];
    ok('4h. subscription checkout returns a Paymob URL', r.status === 201 && /unifiedcheckout/.test(r.body.checkoutUrl) && subPay.status === 'pending', r.status);
    ok('4i. subscription amount is 500 EGP and the reference is the subscription payment', subIntention.amount === 50000 && /^PSUB-[A-F0-9]{8}$/.test(subIntention.special_reference), { amount: subIntention.amount, ref: subIntention.special_reference });
    ok('4j. subscription still awaiting while the payment is pending', subRow(sub.id).status === 'awaiting');
    h = await hook(mkTx(subPayRow(subPay.id)));
    ok('4k. verified webhook activates Premium', h.status === 200 && h.body.outcome === 'paid' && subRow(sub.id).status === 'paid', h.body);
    r = await O1.get('/api/owner/plan');
    const firstEnd = r.body.premium.endsAt;
    ok('4l. 90 days from now, no pending request left', r.body.premium.active === true && r.body.premium.daysLeft >= 89 && r.body.premium.daysLeft <= 90 && r.body.subscription === null, r.body.premium);
    ok('4m. plan code switched to premium', r.body.plan === 'premium' && db.prepare("SELECT plan_code FROM owner_plans WHERE user_id=(SELECT id FROM users WHERE email='o1@t.com')").get().plan_code === 'premium');
    h = await hook(mkTx(subPayRow(subPay.id)));
    ok('4n. replaying the subscription webhook does not extend the period', h.body.outcome === 'duplicate' || h.body.outcome === 'already_paid' || h.body.outcome === 'paid_but_already_active', h.body);
    ok('4o. end date is unchanged after the replay', (await O1.get('/api/owner/plan')).body.premium.endsAt === firstEnd);
    let ad = await admin.get('/api/admin/plans');
    ok('4p. admin sees the gateway payment on the paid subscription', ad.body.queue.length === 0 && ad.body.recent.some(x => x.payment && x.payment.status === 'paid'), ad.body.recent.map(x => x.status));
    ok('4q. admin sees the gateway is configured', ad.body.gateway && ad.body.gateway.available === true && ad.body.gateway.mode === 'test');

    /* ---------- 5) مبلغ غلط ما بيفعّلش حاجة ---------- */
    r = await O1.post('/api/owner/plan/choose', { plan: 'premium' });
    const sub2 = r.body.subscription;
    r = await O1.post('/api/owner/plan/checkout', {});
    const pay2 = r.body.payment;
    h = await hook(mkTx(subPayRow(pay2.id), { amount_cents: 100 }));
    ok('5a. a wrong amount is recorded for review, not activated', h.status === 200 && h.body.outcome === 'amount_mismatch' && subRow(sub2.id).status === 'awaiting', h.body);
    ok('5b. the review note says what was paid vs expected', /amount_mismatch/.test(db.prepare('SELECT review_note FROM owner_sub_payments WHERE id=?').get(pay2.id).review_note));
    ok('5c. no extra days were added', (await O1.get('/api/owner/plan')).body.premium.endsAt === firstEnd);

    /* ---------- 6) الإدارة تفعّل يدويًا (فلوس وصلت بره البوابة) ---------- */
    r = await admin.post('/api/admin/plans/subscriptions/' + sub2.id + '/confirm', {});
    ok('6a. admin can still activate a subscription by hand', r.status === 200 && r.body.ok === true && subRow(sub2.id).status === 'paid', r.body && r.body.ok);
    r = await O1.get('/api/owner/plan');
    ok('6b. a manual renewal starts after the current period', r.body.premium.endsAt === firstEnd + 90 * DAY, { ends: r.body.premium.endsAt, want: firstEnd + 90 * DAY });
    ok('6c. admin confirm is idempotent', (await admin.post('/api/admin/plans/subscriptions/' + sub2.id + '/confirm', {})).body.already === true);

    /* ---------- 7) رجوع من البوابة + الإلغاء ---------- */
    r = await O1.post('/api/owner/plan/choose', { plan: 'premium' });
    const sub3 = r.body.subscription;
    r = await O1.post('/api/owner/plan/checkout', {});
    const pay3 = r.body.payment;
    ok('7a. refresh returns the server-side state (no gateway inquiry key configured)', (await O1.post('/api/owner/plan/payments/' + pay3.id + '/refresh', {})).status === 200);
    ok('7b. the admin account cannot use the owner plan routes (403)', (await admin.post('/api/owner/plan/payments/' + pay3.id + '/refresh', {})).status === 403);
    r = await O1.post('/api/owner/plan/cancel', {});
    ok('7c. cancelling the request cancels the pending payment too', r.status === 200 && r.body.subscription === null && subRow(sub3.id).status === 'cancelled' && db.prepare('SELECT status FROM owner_sub_payments WHERE id=?').get(pay3.id).status === 'cancelled', r.body && r.body.plan);
    ok('7d. a cancelled request can no longer be paid', (await O1.post('/api/owner/plan/checkout', {})).status === 409);
    ok('7e. admin plan settings endpoint is gone (404)', (await admin.put('/api/admin/plans/settings', { instapay: 'x@instapay' })).status === 404);

    /* ---------- 8) البوابة أوقفت الدفع لملعب معيّن ---------- */
    await O1.put(payUrl, { paymob: { on: false } });
    r = await P1.post('/api/bookings', { stadiumId: S1.id, date: future(4), hour: 11, duration: 1, name: 'Pay at pitch', phone: '01012345678' });
    ok('8a. card off for a pitch -> booking confirms immediately (pay at the pitch)', r.status === 201 && r.body.booking.status === 'confirmed', r.body.booking && r.body.booking.status);
    r = await P1.get('/api/payments/booking/' + r.body.booking.id);
    ok('8b. no dead pay button for a confirmed booking', r.body.live === false && Object.keys(r.body.methods).length === 0);
  } catch (e) { fail++; console.log('FAIL exception', e); }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) console.log(log.slice(-2000));
  srv.kill(); fsrv.close(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(fail ? 1 : 0);
})();
