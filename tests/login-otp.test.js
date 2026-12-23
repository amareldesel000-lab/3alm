/* ============================================================================
   اختبار 3.7.0: كود التحقق بالبريد (OTP) عند الدخول.
   ----------------------------------------------------------------------------
   بيشغّل خادم حقيقي وقاعدة MySQL حقيقية، وبيحط مزوّد بريد وهمي على الشبكة المحلية
   (RESEND_API_URL) عشان الاختبار يقرا الكود اللي اتبعت فعلًا من غير أي إعداد خارجي.
   بيتحقق من:
     1. كلمة المرور الصح لوحدها مش بتعمل جلسة — بترجّع محاولة دخول وكود على البريد.
     2. الكود مخزّن مجزّأ (مش نص صريح)، مربوط بالمحاولة، وبيتعمل معاه جلسة لما يرجع صح.
     3. الكود الغلط بيتحسب، وبعد 5 محاولات الكود بيموت.
     4. الكود المنتهي، والكود المستخدم قبل كده، والكود بتاع محاولة تانية — كلهم مرفوضين.
     5. إعادة الإرسال ليها عدّاد، وبعد الانتظار كود جديد بيلغي القديم.
     6. البريد غير المؤكد لسه مش بيدخل، ولينك التأكيد مش بيدخّل الحساب مع OTP.
     7. الأدمن وأصحاب الملاعب ليهم نفس المعاملة، وبوابة صاحب الملعب لسه مقفولة على اللاعبين.
     8. OTP_REQUIRED=0 بيرجّع الدخول بكلمة المرور فقط زي 3.6.0.
   التشغيل: node --no-warnings tests/login-otp.test.js
   ========================================================================== */
/* 3.7.3: الخطوة دي بتفترض إن البريد غير المؤكد مش بيدخل، فبنشغّلها بوضع 3.7.2
   (REQUIRE_EMAIL_VERIFICATION=1). الوضع الافتراضي الجديد في tests/verify-optional.test.js */
process.env.REQUIRE_EMAIL_VERIFICATION = '1';
const { spawn } = require('child_process'), http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('./sqlite-shim');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-otp-')), PORT = 3700 + Math.floor(Math.random() * 400), B = 'http://localhost:' + PORT;
const ADMIN_PW = 'Adm1nTest99', strong = 'Passw0rdX';
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  -> ' + String(extra).slice(0, 200) : '')); };

/* ---------- مزوّد بريد وهمي: بيستقبل نفس طلب Resend ويسجّل الرسائل ---------- */
const mails = [];
const mailSrv = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    try {
      const m = JSON.parse(body);
      /* Resend/Brevo بيبعتوا text، وSendGrid بيبعت content[] وpersonalizations[] */
      const text = m.text || (m.content || []).map(c => c.value).join('\n');
      const to = (m.to && m.to[0]) || ((m.personalizations && m.personalizations[0] && m.personalizations[0].to[0] && m.personalizations[0].to[0].email) || '');
      mails.push({ to, subject: m.subject || '', text, html: m.html || '', via: m.personalizations ? 'sendgrid' : 'http' });
    } catch (e) { mails.push({ to: '', subject: '', text: body }); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"id":"mock-1"}');
  });
});
const lastMail = to => { for (let i = mails.length - 1; i >= 0; i--) if (mails[i].to === to) return mails[i]; return null; };
const codeFor = to => { const m = lastMail(to); const x = m && /\b\d{5}\b/.exec(m.text); return x ? x[0] : ''; };
const codesTo = to => mails.filter(m => m.to === to && m.subject.indexOf('كود الدخول') >= 0).length;
const wrongOf = code => (code === '00000' ? '11111' : '00000');

class Client {
  constructor() { this.sid = ''; }
  async call(method, url, body) {
    const h = { 'Content-Type': 'application/json' }; if (this.sid) h.Cookie = 'sid=' + this.sid;
    const r = await fetch(B + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) { const m = sc.match(/sid=([a-f0-9]*)/); if (m) this.sid = m[1]; }
    let j = null; try { j = await r.json(); } catch (e) {}
    return { status: r.status, body: j, cookie: sc || '' };
  }
  get(u) { return this.call('GET', u); }
  post(u, b) { return this.call('POST', u, b === undefined ? {} : b); }
}

const boot = (extra) => new Promise(res => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-otpb-'));
  const port = PORT + 1;
  const p = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')],
    { env: Object.assign({}, process.env, { PORT: String(port), DATA_DIR: d, ADMIN_PASSWORD: ADMIN_PW, PAYMENT_DEMO: '0', OTP_REQUIRED: '1' }, extra || {}), cwd: d });
  let out = ''; p.stdout.on('data', x => out += x); p.stderr.on('data', x => out += x);
  const t0 = Date.now();
  (function wait() { if (out.includes('http://localhost') || Date.now() - t0 > 25000) return res({ p, d, out: () => out, port }); setTimeout(wait, 100); })();
});

(async () => {
  await new Promise(r => mailSrv.listen(0, '127.0.0.1', r));
  const mailPort = mailSrv.address().port;
  const mailEnv = { RESEND_API_KEY: 'test-key', RESEND_API_URL: 'http://127.0.0.1:' + mailPort + '/emails', MAIL_FROM: '3ALM <no-reply@3alm.test>' };

  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')],
    { env: Object.assign({}, process.env, { PORT: String(PORT), DATA_DIR: dir, ADMIN_PASSWORD: ADMIN_PW, PAYMENT_DEMO: '0', OWNER_REG_LIMIT: '30', OTP_REQUIRED: '1', APP_URL: B }, mailEnv) });
  let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for (let i = 0; i < 250 && !log.includes('http://localhost'); i++) await new Promise(r => setTimeout(r, 100));

  const db = new DatabaseSync(path.join(dir, 'app.db'));
  const rowOf = challenge => db.prepare('SELECT * FROM login_otps WHERE challenge_hash=?').get(require('crypto').createHash('sha256').update('loginotp:' + challenge).digest('hex'));
  const asUser = email => { db.prepare('UPDATE users SET email_verified=1 WHERE email=?').run(email); };

  try {
    /* ---------- 1) كلمة المرور لوحدها مش بتعمل جلسة ---------- */
    const admin = new Client();
    let r = await admin.post('/api/login', { email: 'admin@3almelshabab.com', password: ADMIN_PW });
    ok('1. admin: correct password returns an OTP challenge, not a session', r.status === 200 && r.body.otpRequired === true && typeof r.body.challenge === 'string' && r.body.challenge.length >= 20, JSON.stringify(r.body).slice(0, 120));
    ok('1b. no session cookie is issued at the password step', admin.sid === '' && !/sid=[a-f0-9]{64}/.test(r.cookie || ''), r.cookie);
    ok('1c. the account is still anonymous after the password step', (await admin.get('/api/me')).body.user === null);
    ok('1d. the response carries no code and no password', !("code" in (r.body || {})) && JSON.stringify(r.body).indexOf(ADMIN_PW) < 0);
    const adminCode = codeFor('admin@3almelshabab.com'), adminCh = r.body.challenge;
    ok('2. a 5-digit code was emailed to that address', /^\d{5}$/.test(adminCode) && lastMail('admin@3almelshabab.com').subject.indexOf('كود الدخول') >= 0, adminCode);
    const row0 = rowOf(adminCh);
    ok('2b. the code is stored hashed, never in clear', row0 && /^[a-f0-9]{64}$/.test(row0.code_hash) && row0.code_hash !== adminCode && JSON.stringify(row0).indexOf(adminCode) < 0);
    ok('2c. the challenge itself is stored hashed too', row0 && row0.challenge_hash !== adminCh && /^[a-f0-9]{64}$/.test(row0.challenge_hash));
    ok('2d. the row is tied to that user and expires in ~10 minutes', row0.user_id === 1 && row0.expires_at - row0.created_at >= 599000 && row0.expires_at - row0.created_at <= 601000 && row0.used_at === null);

    /* ---------- 3) الكود الغلط ---------- */
    r = await admin.post('/api/auth/login/otp', { challenge: adminCh, code: wrongOf(adminCode) });
    ok('3. a wrong code is rejected and counts as one try', r.status === 400 && r.body.triesLeft === 4 && admin.sid === '', JSON.stringify(r.body));
    ok('3b. still no session after a wrong code', (await admin.get('/api/me')).body.user === null);
    r = await admin.post('/api/auth/login/otp', { challenge: adminCh, code: 'abc' });
    ok('3c. a non-numeric code is rejected without burning a try', r.status === 400 && r.body.field === 'code' && rowOf(adminCh).attempts === 1, JSON.stringify(r.body));
    for (let i = 0; i < 4; i++) r = await admin.post('/api/auth/login/otp', { challenge: adminCh, code: wrongOf(adminCode) });
    ok('3d. after 5 wrong tries the code is dead', r.status === 400 && r.body.otpDead === true && r.body.triesLeft === 0, JSON.stringify(r.body));
    r = await admin.post('/api/auth/login/otp', { challenge: adminCh, code: adminCode });
    ok('3e. the right code no longer works once the code is dead', r.status === 400 && admin.sid === '', JSON.stringify(r.body));

    /* ---------- 4) الكود الصح بيعمل جلسة ---------- */
    const p1 = new Client();
    await p1.post('/api/register', { name: 'Player One', email: 'p1@t.com', phone: '01012345671', password: strong }); asUser('p1@t.com');
    r = await p1.post('/api/login', { email: 'p1@t.com', password: strong });
    const p1Ch = r.body.challenge, p1Code = codeFor('p1@t.com');
    ok('4. player login also stops at the code step', r.status === 200 && r.body.otpRequired === true && p1.sid === '');
    r = await p1.post('/api/auth/login/otp', { challenge: p1Ch, code: p1Code });
    ok('4b. the correct code creates the session', r.status === 200 && !!r.body.user && p1.sid.length === 64, r.body && r.body.error);
    ok('4c. the session really works afterwards', (await p1.get('/api/me')).body.user && (await p1.get('/api/me')).body.user.email === 'p1@t.com');
    const p1Again = new Client();
    r = await p1Again.post('/api/auth/login/otp', { challenge: p1Ch, code: p1Code });
    ok('4d. the same code cannot be used twice (single use)', r.status === 400 && p1Again.sid === '', JSON.stringify(r.body));

    /* ---------- 5) الكود المنتهي ---------- */
    const p2 = new Client();
    await p2.post('/api/register', { name: 'Player Two', email: 'p2@t.com', phone: '01012345672', password: strong }); asUser('p2@t.com');
    r = await p2.post('/api/login', { email: 'p2@t.com', password: strong });
    const p2Ch = r.body.challenge, p2Code = codeFor('p2@t.com');
    db.prepare('UPDATE login_otps SET expires_at=? WHERE challenge_hash=?').run(Date.now() - 1000, rowOf(p2Ch).challenge_hash);
    r = await p2.post('/api/auth/login/otp', { challenge: p2Ch, code: p2Code });
    ok('5. an expired code is rejected even when it is correct', r.status === 400 && r.body.otpExpired === true && p2.sid === '', JSON.stringify(r.body));

    /* ---------- 6) الكود مربوط بمحاولته ---------- */
    const p3 = new Client();
    await p3.post('/api/register', { name: 'Player Three', email: 'p3@t.com', phone: '01012345673', password: strong }); asUser('p3@t.com');
    r = await p3.post('/api/login', { email: 'p3@t.com', password: strong });
    const p3Ch = r.body.challenge;
    const p3b = new Client();
    r = await p3b.post('/api/login', { email: 'p3@t.com', password: strong });   // محاولة تانية: الكود الأول بيتقفل
    const p3bCh = r.body.challenge, p3bCode = codeFor('p3@t.com');
    r = await p3.post('/api/auth/login/otp', { challenge: p3Ch, code: p3bCode });
    ok('6. a code from another attempt is rejected', r.status === 400 && p3.sid === '', JSON.stringify(r.body));
    ok('6b. a challenge that does not exist is rejected', (await new Client().post('/api/auth/login/otp', { challenge: 'x'.repeat(43), code: '12345' })).status === 400);

    /* ---------- 7) إعادة الإرسال ---------- */
    r = await p3.post('/api/auth/login/otp/resend', { challenge: p3bCh });
    ok('7. resend right away is throttled with a countdown', r.status === 429 && typeof r.body.retryIn === 'number' && r.body.retryIn > 0, JSON.stringify(r.body));
    db.prepare('UPDATE login_otps SET last_sent_at=? WHERE challenge_hash=?').run(Date.now() - 61000, rowOf(p3bCh).challenge_hash);
    const before = mails.length;
    r = await p3.post('/api/auth/login/otp/resend', { challenge: p3bCh });
    const p3New = codeFor('p3@t.com');
    ok('7b. after the wait a new code is sent', r.status === 200 && mails.length === before + 1 && /^\d{5}$/.test(p3New), JSON.stringify(r.body));
    ok('7c. the resend resets the wrong-try counter', rowOf(p3bCh).attempts === 0 && rowOf(p3bCh).sends === 2);
    if (p3New !== p3bCode) ok('7d. the old code stops working after a resend', (await new Client().post('/api/auth/login/otp', { challenge: p3bCh, code: p3bCode })).status === 400);
    r = await p3.post('/api/auth/login/otp', { challenge: p3bCh, code: p3New });
    ok('7e. the new code logs the player in', r.status === 200 && p3.sid.length === 64, r.body && r.body.error);

    /* ---------- 8) البريد غير المؤكد ---------- */
    const p4 = new Client();
    await p4.post('/api/register', { name: 'Player Four', email: 'p4@t.com', phone: '01012345674', password: strong });
    r = await p4.post('/api/login', { email: 'p4@t.com', password: strong });
    ok('8. an unverified email cannot log in even with the right password', r.status === 403 && r.body.needVerify === true && p4.sid === '', JSON.stringify(r.body));
    ok('8b. no login code is sent for an unverified account', codesTo('p4@t.com') === 0, codesTo('p4@t.com'));
    const link = (lastMail('p4@t.com').text.match(/\/verify-email\/([A-Za-z0-9_-]{20,90})/) || [])[1] || '';
    r = await p4.post('/api/auth/verify-email', { token: link });
    ok('8c. the confirmation link verifies the email but does not create a session while OTP is on', r.status === 200 && r.body.loggedIn === false && p4.sid === '', JSON.stringify(r.body));
    ok('8d. the email is now verified in the database', db.prepare("SELECT email_verified v FROM users WHERE email='p4@t.com'").get().v === 1);
    r = await p4.post('/api/login', { email: 'p4@t.com', password: strong });
    const p4Ch = r.body.challenge;
    r = await p4.post('/api/auth/login/otp', { challenge: p4Ch, code: codeFor('p4@t.com') });
    ok('8e. after confirming, the same account logs in with password + code', r.status === 200 && p4.sid.length === 64, r.body && r.body.error);

    /* ---------- 9) الأدمن وأصحاب الملاعب: نفس المعاملة ---------- */
    const adm = new Client();
    r = await adm.post('/api/login', { email: 'admin@3almelshabab.com', password: ADMIN_PW });
    r = await adm.post('/api/auth/login/otp', { challenge: r.body.challenge, code: codeFor('admin@3almelshabab.com') });
    ok('9. the admin gets in with the code too (no exemption)', r.status === 200 && adm.sid.length === 64 && r.body.user.role === 'admin', r.body && r.body.error);
    const code = (await adm.post('/api/admin/codes', { label: 'otp owner', days: 7 })).body;
    const ow = new Client();
    r = await ow.post('/api/owner/register', { name: 'Owner OTP', phone: '01098765432', email: 'own@otp.com', password: strong, code: code.code, stadiumName: 'OTP Arena', address: 'سوهاج، شارع الجمهورية' });
    ok('9b. owner registration with an activation code works', r.status === 201, r.body && r.body.error);
    await ow.post('/api/logout');
    const ow2 = new Client();
    r = await ow2.post('/api/login', { email: 'own@otp.com', password: strong, portal: 'owner' });
    ok('9c. the owner portal login also stops at the code step', r.status === 200 && r.body.otpRequired === true && ow2.sid === '');
    r = await ow2.post('/api/auth/login/otp', { challenge: r.body.challenge, code: codeFor('own@otp.com') });
    ok('9d. the owner gets in with the code', r.status === 200 && ow2.sid.length === 64 && r.body.user.role === 'owner', r.body && r.body.error);
    const p5 = new Client();
    await p5.post('/api/register', { name: 'Player Five', email: 'p5@t.com', phone: '01012345675', password: strong }); asUser('p5@t.com');
    r = await p5.post('/api/login', { email: 'p5@t.com', password: strong, portal: 'owner' });
    ok('9e. a player is still refused at the owner portal (before any code)', r.status === 403 && !r.body.challenge, JSON.stringify(r.body));

    /* ---------- 10) OTP_REQUIRED=0: الدخول القديم بالظبط ---------- */
    const off = await boot({ OTP_REQUIRED: '0', RESEND_API_KEY: 'test-key', RESEND_API_URL: 'http://127.0.0.1:' + mailPort + '/emails', MAIL_FROM: '3ALM <no-reply@3alm.test>' });
    const OB = 'http://localhost:' + off.port;
    const post = async (u, b, sid) => { const r = await fetch(OB + u, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, sid ? { Cookie: 'sid=' + sid } : {}), body: JSON.stringify(b) }); let j = null; try { j = await r.json(); } catch (e) {} return { status: r.status, body: j, cookie: r.headers.get('set-cookie') || '' }; };
    const adminCodesOff = codesTo('admin@3almelshabab.com');
    let rr = await post('/api/login', { email: 'admin@3almelshabab.com', password: ADMIN_PW });
    const sidOff = (rr.cookie.match(/sid=([a-f0-9]{64})/) || [])[1] || '';
    ok('10. OTP_REQUIRED=0 restores the password-only login (session immediately)', rr.status === 200 && !!rr.body.user && sidOff.length === 64 && !rr.body.otpRequired, JSON.stringify(rr.body).slice(0, 120));
    ok('10b. with OTP off no code is emailed at all', codesTo('admin@3almelshabab.com') === adminCodesOff);
    ok('10c. the old flow still works end to end', (await fetch(OB + '/api/me', { headers: { Cookie: 'sid=' + sidOff } }).then(x => x.json())).user.email === 'admin@3almelshabab.com');
    ok('10d. the boot log says the OTP step is off', off.out().indexOf('OTP_REQUIRED=0') >= 0);
    off.p.kill('SIGTERM');

    /* ---------- 11) الحالة في سجل التشغيل + الترجمة ---------- */
    ok('11. the running server logs the OTP state at boot', /\[الدخول\].*(كود التحقق|OTP)/.test(log), log.split('\n').filter(l => l.indexOf('[الدخول]') >= 0).join(' | ').slice(0, 160));
    const dict = fs.readFileSync(path.join(__dirname, '..', 'frontend/src/i18n/dictionary.js'), 'utf8');
    const NEED = ['كود التحقق', 'بعتنالك كود من 5 أرقام على بريدك. اكتبه عشان تكمّل الدخول.', 'تأكيد الدخول', 'إعادة إرسال الكود',
      'الكود غير صحيح', 'انتهت صلاحية الكود. اطلب كود جديد.', 'الكود اتقفل بعد محاولات خاطئة كثيرة. اطلب كود جديد.',
      'الكود ده اتستخدم بالفعل. اطلب كود جديد.', 'انتهت محاولة الدخول. سجّل الدخول من جديد.', 'اكتب الأرقام الخمسة اللي في الرسالة',
      'إرسال البريد مش متظبط على الموقع دلوقتي، فمش هنقدر نبعت كود التحقق. كلّم إدارة الموقع.', 'تعذّر إرسال الكود على بريدك. جرّب تاني بعد شوية.',
      'رجوع', 'تم إرسال كود جديد على بريدك.'];
    const missing = NEED.filter(k => dict.indexOf('"' + k + '"') < 0);
    ok('11b. every new Arabic string has an English translation', missing.length === 0, missing.join(' | '));

    /* ---------- 12) SendGrid: نفس خطوة الكود على المزوّد اللي هيستخدمه ---------- */
    const sg = await boot({ OTP_REQUIRED: '1', RESEND_API_KEY: '', BREVO_API_KEY: '', SENDGRID_API_KEY: 'SG.test',
      SENDGRID_API_URL: 'http://127.0.0.1:' + mailPort + '/v3/mail/send', MAIL_FROM: '3ALM <no-reply@3alm.test>' });
    const SB = 'http://localhost:' + sg.port;
    const post2 = async (u, b) => { const r = await fetch(SB + u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); let j = null; try { j = await r.json(); } catch (e) {} return { status: r.status, body: j, cookie: r.headers.get('set-cookie') || '' }; };
    let q = await post2('/api/login', { email: 'admin@3almelshabab.com', password: ADMIN_PW });
    ok('12. with SendGrid configured the login still stops at the code step', q.status === 200 && q.body.otpRequired === true && !/sid=[a-f0-9]{64}/.test(q.cookie), JSON.stringify(q.body).slice(0, 100));
    ok('12b. the startup line names SendGrid and the OTP state together', /\[الدخول\].*SendGrid/.test(sg.out()) && /كود التحقق/.test((sg.out().match(/\[الدخول\].*/) || [''])[0]), (sg.out().match(/\[الدخول\].*/) || [''])[0].slice(0, 120));
    const sgMail = [...mails].reverse().find(m => m.to === 'admin@3almelshabab.com' && m.via === 'sendgrid');
    const sgCode = sgMail && (sgMail.text.match(/\b\d{5}\b/) || [])[0];
    ok('12c. the code reached the SendGrid API and is 5 digits', /^\d{5}$/.test(sgCode || ''), sgCode);
    q = await post2('/api/auth/login/otp', { challenge: q.body.challenge, code: sgCode });
    ok('12d. the code sent through SendGrid signs the admin in', q.status === 200 && /sid=[a-f0-9]{64}/.test(q.cookie || ''), JSON.stringify(q.body).slice(0, 100));
    try { sg.p.kill('SIGTERM'); } catch (e) {}

    /* ---------- 13) التمويه: الكود والرابط مش بيظهروا في السجل ---------- */
    const mailLib = require('../server/mail');
    const keepLog = console.log, lines = [];
    const savedTok = process.env.MAIL_LOG_TOKENS;
    try {
      delete process.env.MAIL_LOG_TOKENS;
      console.log = s => lines.push(String(s));
      mailLib._logMessage({ to: 'x@t.com', subject: 's', text: 'الكود: 42659\nhttps://x/reset/' + 'a'.repeat(30), secret: '42659' }, 'فشل الإرسال');
      process.env.MAIL_LOG_TOKENS = '1';
      mailLib._logMessage({ to: 'x@t.com', subject: 's', text: 'الكود: 42659', secret: '42659' }, 'فشل الإرسال');
    } finally {
      console.log = keepLog;
      if (savedTok === undefined) delete process.env.MAIL_LOG_TOKENS; else process.env.MAIL_LOG_TOKENS = savedTok;
    }
    ok('13. without MAIL_LOG_TOKENS the code and the link are masked', !!lines[0] && !/42659/.test(lines[0]) && /•••••/.test(lines[0]) && !/a{30}/.test(lines[0]), (lines[0] || '').slice(-90));
    ok('13b. MAIL_LOG_TOKENS=1 is the only way to print them in clear', /42659/.test(lines[1] || ''), (lines[1] || '').slice(-40));
  } catch (e) {
    fail++; console.log('FAIL unexpected error -> ' + (e && e.stack || e));
  } finally {
    try { srv.kill('SIGTERM'); } catch (e) {}
    try { mailSrv.close(); } catch (e) {}
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
