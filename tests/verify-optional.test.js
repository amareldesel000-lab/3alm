/* ============================================================================
   اختبار 3.7.3: الدخول والتسجيل من غير تأكيد بريد (الوضع الافتراضي).
   ----------------------------------------------------------------------------
   بيشغّل خوادم حقيقية على قاعدة MySQL حقيقية، وبيتحقق من:
     1. التسجيل بيفتح الجلسة على طول، ومفيش رسالة تأكيد بتتبعت لوحدها.
     2. الدخول شغال لحساب بريده غير مؤكد — سواء اتسجل دلوقتي أو كان في القاعدة قبل كده.
     3. لينك التأكيد لسه شغال لو المستخدم طلبه بنفسه من حسابه.
     4. REQUIRE_EMAIL_VERIFICATION=1 بيرجّع سلوك 3.7.2 بالحرف (منع الدخول + شاشة التأكيد).
     5. كود التحقق بالبريد (OTP) بيتخطّى لما البريد مش مضبوط بدل ما يقفل الدخول على الكل.
     6. إشعارات البريد بتوصل لحساب غير مؤكد في الوضع الافتراضي، وبترجع تتقفل مع العلم.
   التشغيل: node --no-warnings tests/verify-optional.test.js
   ========================================================================== */
process.env.OTP_REQUIRED = '0';
delete process.env.REQUIRE_EMAIL_VERIFICATION;
const { spawn } = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('./sqlite-shim');
const ADMIN_PW = 'Adm1nTest99', STRONG = 'Passw0rdX';
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  -> ' + String(extra).slice(0, 200) : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), '3alm-vopt-'));

/* نفس تنسيق hashPw في server.js — عشان نقدر نزرع حساب قديم غير مؤكد */
function hashPw(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return 'scrypt$' + salt.toString('hex') + '$' + key.toString('hex');
}

function mkClient(base) {
  return class Client {
    constructor() { this.sid = ''; this.base = base; }
    async call(method, url, body) {
      const h = { 'Content-Type': 'application/json' }; if (this.sid) h.Cookie = 'sid=' + this.sid;
      const r = await fetch(this.base + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
      const sc = r.headers.get('set-cookie'); if (sc) { const m = sc.match(/sid=([a-f0-9]*)/); if (m) this.sid = m[1]; }
      let j = null; try { j = await r.json(); } catch (e) {}
      return { status: r.status, body: j, cookie: sc || '' };
    }
    get(u) { return this.call('GET', u); }
    post(u, b) { return this.call('POST', u, b === undefined ? {} : b); }
  };
}

async function start(extraEnv) {
  const port = 5200 + Math.floor(Math.random() * 500), dir = tmp();
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')],
    { env: Object.assign({}, process.env, { PORT: String(port), DATA_DIR: dir, ADMIN_PASSWORD: ADMIN_PW, PAYMENT_DEMO: '0', OWNER_REG_LIMIT: '30', MAIL_LOG_TOKENS: '1' }, extraEnv || {}) });
  const box = { srv, dir, port, base: 'http://localhost:' + port, log: '' };
  srv.stdout.on('data', d => box.log += d); srv.stderr.on('data', d => box.log += d);
  for (let i = 0; i < 120 && !/http:\/\/localhost/.test(box.log); i++) await sleep(100);
  box.Client = mkClient(box.base);
  box.db = () => new DatabaseSync(path.join(dir, 'app.db'));
  return box;
}
const VERIFY_RE = /verify-email\/([A-Za-z0-9_-]{20,90})/;
const line = (log, tag) => (log.match(new RegExp('\\[' + tag + '\\][^\\n]*')) || [''])[0];

(async () => {
  /* ================= أ) الوضع الافتراضي: من غير أي متغير جديد ================= */
  const a = await start({});
  try {
    ok('A1. server booted', !!a.base && a.log.includes('http://localhost'), a.log.slice(-160));
    ok('A2. boot log says email confirmation is optional', /\[تأكيد البريد\].*اختياري/.test(a.log), line(a.log, 'تأكيد البريد'));

    const anon = new a.Client();
    let r = await anon.get('/api/auth/config');
    ok('A3. config reports verificationRequired=false', r.status === 200 && r.body.verificationRequired === false, JSON.stringify(r.body));

    /* --- التسجيل: جلسة على طول، ومفيش رسالة --- */
    const u = new a.Client();
    r = await u.post('/api/register', { name: 'Player Free', email: 'free@t.com', phone: '01098765001', password: STRONG });
    ok('A4. signup succeeds', r.status === 201, r.body && r.body.error);
    ok('A5. signup does not ask for verification', r.body.needsVerification === false && r.body.verificationRequired === false, JSON.stringify(r.body).slice(0, 140));
    ok('A6. signup opens a session immediately', /sid=[a-f0-9]{64}/.test(r.cookie), r.cookie);
    ok('A7. the account is still unverified in the response', r.body.user && r.body.user.emailVerified === false);
    r = await u.get('/api/me');
    ok('A8. the session is live and /api/me returns the player', r.status === 200 && r.body.user && r.body.user.email === 'free@t.com', JSON.stringify(r.body).slice(0, 140));
    ok('A9. no confirmation email was sent at signup', !VERIFY_RE.test(a.log), (a.log.match(/verify-email\/[^\s]+/) || [''])[0]);
    const row = (() => { const d = a.db(); try { return d.prepare("SELECT email_verified v FROM users WHERE email='free@t.com'").get(); } finally { d.close(); } })();
    ok('A10. the database still records email_verified=0 (data model unchanged)', row && row.v === 0, JSON.stringify(row));

    /* --- الحساب شغال بالكامل وهو غير مؤكد --- */
    r = await u.post('/api/me', { name: 'Player Free 2', phone: '01098765002' });
    ok('A11. an unverified player can edit their profile', r.status === 200 && r.body.user.name === 'Player Free 2', JSON.stringify(r.body).slice(0, 140));

    /* --- الدخول من جديد بباسورد صحيح، والبريد لسه غير مؤكد --- */
    await u.post('/api/logout');
    const u2 = new a.Client();
    r = await u2.post('/api/login', { email: 'free@t.com', password: STRONG });
    ok('A12. login works while the email is unverified', r.status === 200 && !!r.body.user && !r.body.needVerify, JSON.stringify(r.body).slice(0, 140));
    ok('A13. login opens the session', /sid=[a-f0-9]{64}/.test(r.cookie), r.cookie);
    ok('A14. login does not stop at the email code step', r.body.otpRequired === undefined, JSON.stringify(r.body).slice(0, 100));

    /* --- حساب قديم في القاعدة (زي حساب المالك الحالي): بريده غير مؤكد --- */
    const d = a.db();
    d.prepare("INSERT INTO users(name,email,phone,role,pass_hash,created_at,email_verified) VALUES('Old Player','old@t.com','01098765003','user',?,?,0)").run(hashPw(STRONG), Date.now());
    d.close();
    const old = new a.Client();
    r = await old.post('/api/login', { email: 'old@t.com', password: STRONG });
    ok('A15. an account created before 3.7.3 with email_verified=0 logs in', r.status === 200 && r.body.user && r.body.user.email === 'old@t.com', JSON.stringify(r.body).slice(0, 140));
    r = await old.post('/api/login', { email: 'old@t.com', password: 'WrongPass1' });
    ok('A16. a wrong password is still a plain 401', r.status === 401 && !r.body.needVerify, JSON.stringify(r.body).slice(0, 120));

    /* --- التأكيد لسه متاح: المستخدم يطلبه بنفسه من حسابه --- */
    a.log = '';
    r = await u2.post('/api/auth/verify-email/resend', {});
    ok('A17. resend from inside the account works', r.status === 200 && r.body.verified === false, JSON.stringify(r.body).slice(0, 140));
    let m = a.log.match(VERIFY_RE), tok = m && m[1];
    ok('A18. the confirmation link is still produced on request', !!tok);
    r = await new a.Client().post('/api/auth/verify-email', { token: tok });
    ok('A19. the confirmation link still verifies the email', r.status === 200 && r.body.ok === true && r.body.user && r.body.user.emailVerified === true, JSON.stringify(r.body).slice(0, 140));
    const after = (() => { const dd = a.db(); try { return dd.prepare("SELECT email_verified v FROM users WHERE email='free@t.com'").get(); } finally { dd.close(); } })();
    ok('A20. the database now shows email_verified=1', after && after.v === 1);
    r = await new a.Client().post('/api/auth/verify-email', { token: tok });
    ok('A21. the link still cannot be used twice', r.status === 400, r.body && r.body.error);
  } catch (e) { fail++; console.log('FAIL A. suite crashed -> ' + (e && e.stack || e)); } finally { try { a.srv.kill('SIGTERM'); } catch (e) {} }

  /* ================= ب) REQUIRE_EMAIL_VERIFICATION=1: سلوك 3.7.2 بالحرف ================= */
  const b = await start({ REQUIRE_EMAIL_VERIFICATION: '1' });
  try {
    ok('B1. boot log says email confirmation is required', /\[تأكيد البريد\].*مطلوب/.test(b.log), line(b.log, 'تأكيد البريد'));
    let r = await new b.Client().get('/api/auth/config');
    ok('B2. config reports verificationRequired=true', r.status === 200 && r.body.verificationRequired === true, JSON.stringify(r.body));

    b.log = '';
    const v = new b.Client();
    r = await v.post('/api/register', { name: 'Player Gated', email: 'gated@t.com', phone: '01098765004', password: STRONG });
    ok('B3. signup asks for verification again', r.status === 201 && r.body.needsVerification === true && r.body.verificationRequired === true, JSON.stringify(r.body).slice(0, 140));
    ok('B4. signup opens no session', !/sid=[a-f0-9]{64}/.test(r.cookie), r.cookie);
    for (let i = 0; i < 60 && !VERIFY_RE.test(b.log); i++) await sleep(100);   // الإرسال مش محجوب على الطلب: نستنى سطر السجل
    ok('B5. the confirmation email is sent at signup again', VERIFY_RE.test(b.log), (b.log.match(/verify-email\/[^\s]+/) || [''])[0]);
    r = await v.post('/api/login', { email: 'gated@t.com', password: STRONG });
    ok('B6. login is refused until the email is verified', r.status === 403 && r.body.needVerify === true, JSON.stringify(r.body).slice(0, 140));
    const gtok = (b.log.match(VERIFY_RE) || [])[1];
    r = await new b.Client().post('/api/auth/verify-email', { token: gtok });
    ok('B7. the confirmation link verifies and signs in', r.status === 200 && r.body.loggedIn === true, JSON.stringify(r.body).slice(0, 140));
    r = await v.post('/api/login', { email: 'gated@t.com', password: STRONG });
    ok('B8. after confirming, login works', r.status === 200 && !!r.body.user, JSON.stringify(r.body).slice(0, 120));
  } catch (e) { fail++; console.log('FAIL B. suite crashed -> ' + (e && e.stack || e)); } finally { try { b.srv.kill('SIGTERM'); } catch (e) {} }

  /* ================= ج) OTP مفعّل بالافتراضي والبريد مش مضبوط ================= */
  const c = await start({ OTP_REQUIRED: '1' });
  try {
    ok('C1. the OTP line says the code step is skipped when email is not set up', /\[الدخول\].*(متوقف|متخطّاة)/.test(c.log), line(c.log, 'الدخول'));
    ok('C2. a warning explains the skip', /تم تخطّي كود التحقق/.test(c.log), line(c.log, 'الدخول'));
    const p = new c.Client();
    let r = await p.post('/api/register', { name: 'Player NoMail', email: 'nomail@t.com', phone: '01098765005', password: STRONG });
    ok('C3. signup still works with OTP_REQUIRED=1 and no mail provider', r.status === 201 && /sid=[a-f0-9]{64}/.test(r.cookie), JSON.stringify(r.body).slice(0, 140));
    await p.post('/api/logout');
    const p2 = new c.Client();
    r = await p2.post('/api/login', { email: 'nomail@t.com', password: STRONG });
    ok('C4. login does not stop at a code that can never be sent', r.status === 200 && !r.body.otpRequired && /sid=[a-f0-9]{64}/.test(r.cookie), JSON.stringify(r.body).slice(0, 140));
  } catch (e) { fail++; console.log('FAIL C. suite crashed -> ' + (e && e.stack || e)); } finally { try { c.srv.kill('SIGTERM'); } catch (e) {} }

  /* ================= د) إشعارات البريد: سياسة الحساب غير المؤكد ================= */
  try {
    const notifyFactory = require('../server/notify');
    const sent = [];
    const mail = {
      configured: () => true,
      status: () => 'test',
      send: msg => { sent.push(msg); return Promise.resolve({ ok: true }); },
      templates: { notice: () => ({ subject: 's', text: 't', html: 'h' }) }
    };
    const db = { one: async () => ({ name: 'x', email: 'x@t.com', email_verified: 0 }), q: async () => [], run: async () => ({ changes: 0 }) };
    const tpl = { title: 'عنوان', lines: ['سطر'], cta: 'افتح', link: '/x' };

    delete process.env.REQUIRE_EMAIL_VERIFICATION;
    const optional = notifyFactory({ db, now: Date.now, mail });
    const got1 = await optional.emailTo(1, tpl);
    ok('D1. with verification optional, an unverified account still gets notification email', got1 === true && sent.length === 1, 'sent=' + sent.length);

    process.env.REQUIRE_EMAIL_VERIFICATION = '1';
    const required = notifyFactory({ db, now: Date.now, mail });
    const got2 = await required.emailTo(1, tpl);
    ok('D2. with verification required, the unverified account is skipped again', got2 === false && sent.length === 1, 'sent=' + sent.length);

    const dbOk = { one: async () => ({ name: 'x', email: 'x@t.com', email_verified: 1 }), q: async () => [], run: async () => ({ changes: 0 }) };
    const got3 = await notifyFactory({ db: dbOk, now: Date.now, mail }).emailTo(1, tpl);
    ok('D3. a verified account still gets notification email in both modes', got3 === true && sent.length === 2, 'sent=' + sent.length);
    delete process.env.REQUIRE_EMAIL_VERIFICATION;
  } catch (e) { fail++; console.log('FAIL D. suite crashed -> ' + (e && e.stack || e)); }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
