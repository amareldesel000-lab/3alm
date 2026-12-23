'use strict';
/* ============================================================================
   كود التحقق بالبريد عند الدخول (OTP) — 3.7.0
   ----------------------------------------------------------------------------
   الفكرة: كلمة المرور لوحدها مش كفاية. بعد كلمة المرور الصح، الحساب مش بيدخل:
   بيتبعت كود 5 أرقام على البريد، والجلسة بتتعمل بس لما الكود يرجع صح.
   - الكود مخزّن مجزّأ (SHA-256 مع سر عشوائي لكل محاولة) — مفيش كود في القاعدة.
   - صالح 10 دقايق، لمرة واحدة، ومربوط بالمستخدم وبالمحاولة نفسها.
   - بعد 5 محاولات خاطئة الكود بيموت، واللاعب لازم يطلب كود جديد.
     ده مهم جدًا: 5 أرقام = 100 ألف احتمال بس، فالحد ده هو اللي بيمنع التخمين.
   - حدود إرسال (للمستخدم وللـ IP) وحدود محاولات (للمحاولة وللمستخدم وللـ IP).
   - OTP_REQUIRED=0 بيرجّع الدخول بكلمة المرور فقط زي 3.6.0 بالظبط (مخرج الطوارئ لو البريد واقع).
   كل الرسائل بالعربي زي باقي الموقع، والواجهة بتترجمها للإنجليزي من القاموس.
   ========================================================================== */

const TTL_MS = 10 * 60 * 1000;        // صلاحية الكود: 10 دقايق
const MAX_TRIES = 5;                  // محاولات خاطئة قبل ما الكود يتقفل
const RESEND_WAIT_MS = 60 * 1000;     // أقل مدة بين كود وكود تاني لنفس المحاولة
const MAX_SENDS = 4;                  // أقصى عدد أكواد للمحاولة الواحدة (الأول + 3 إعادات)
const SEND_WINDOW = 15 * 60 * 1000, SEND_PER_USER = 5, SEND_PER_IP = 20;   // حد إنشاء الأكواد
const RESEND_PER_USER = 4, RESEND_PER_IP = 10;                             // حد إعادة الإرسال
const TRY_WINDOW = 15 * 60 * 1000, TRY_PER_USER = 25, TRY_PER_IP = 60;     // حد التخمين
const CHALLENGE_RE = /^[A-Za-z0-9_-]{20,80}$/;

/* OTP_REQUIRED: مفعّل افتراضيًا. أي قيمة غير 0/false/off/no بتسيبه مفعّل،
   عشان الغلطة في المتغير ما تفتحش باب الدخول بكلمة المرور لوحدها بالغلط.
   ولو إرسال البريد مش مضبوط أصلًا، الكود مستحيل يوصل: بنتخطّى الخطوة بدل ما نقفل الموقع
   على الكل (3.7.3 — كانت 3.7.0 بترجّع 503 لكل محاولة دخول). */
function enabled(mail) {
  const v = String(process.env.OTP_REQUIRED == null ? '' : process.env.OTP_REQUIRED).trim().toLowerCase();
  if (v === '0' || v === 'false' || v === 'off' || v === 'no') return false;
  return !!(mail && typeof mail.configured === 'function' && mail.configured());
}

module.exports = function create({ db, now, crypto, sha, mail, limited, HttpError, bad }) {
  const on = () => enabled(mail);
  const challengeHash = c => sha('loginotp:' + c);
  const codeHash = (challenge, code) => sha('loginotp-code:' + challenge + ':' + code);
  const newCode = () => String(crypto.randomInt(0, 100000)).padStart(5, '0');
  const normCode = v => String(v == null ? '' : v).replace(/[\s-]/g, '');
  const expireMs = () => TTL_MS;

  /* يبعت الكود فعلًا. لو البريد مش متظبط على الموقع، بنقولها بصراحة بدل ما نسيب
     اللاعب مستني كود عمره ما هيوصل. فشل الإرسال = مفيش دخول (مش بنفتح الجلسة بالكوت). */
  async function deliver(user, code) {
    let out;
    try {
      out = await mail.send(Object.assign({ to: user.email, secret: code },
        mail.templates.loginCode({ name: user.name, code, minutes: TTL_MS / 60000 })));
    } catch (e) { out = { ok: false, error: e && e.message }; }
    if (out && out.skipped) throw new HttpError(503, 'إرسال البريد مش متظبط على الموقع دلوقتي، فمش هنقدر نبعت كود التحقق. كلّم إدارة الموقع.');
    if (!out || !out.ok) throw new HttpError(502, 'تعذّر إرسال الكود على بريدك. جرّب تاني بعد شوية.');
    return out;
  }

  const gone = () => new HttpError(400, 'انتهت محاولة الدخول. سجّل الدخول من جديد.', null, { otpExpired: true });

  /* الخطوة الأولى: كلمة المرور صح → محاولة جديدة + كود على البريد. مفيش جلسة هنا. */
  async function start({ user, ip, portal }) {
    if (limited('otpSendIp:' + ip, SEND_PER_IP, SEND_WINDOW)) throw new HttpError(429, 'محاولات كثيرة، حاول بعد شوية');
    if (limited('otpSendU:' + user.id, SEND_PER_USER, SEND_WINDOW)) throw new HttpError(429, 'طلبت أكواد كثيرة. استنى شوية وحاول تاني');
    const challenge = crypto.randomBytes(32).toString('base64url'), code = newCode(), exp = now() + TTL_MS;
    /* كود واحد صالح في الوقت نفسه لكل مستخدم: أي محاولة قديمة مفتوحة تتقفل */
    await db.run('UPDATE login_otps SET used_at=? WHERE user_id=? AND used_at IS NULL', [now(), user.id]);
    await db.run('INSERT INTO login_otps(user_id,challenge_hash,code_hash,attempts,max_attempts,sends,expires_at,created_at,last_sent_at,ip,portal) VALUES(?,?,?,0,?,1,?,?,?,?,?)',
      [user.id, challengeHash(challenge), codeHash(challenge, code), MAX_TRIES, exp, now(), now(), String(ip || '').slice(0, 64), portal === 'owner' ? 'owner' : '']);
    try { await deliver(user, code); }
    catch (e) { await db.run('UPDATE login_otps SET used_at=? WHERE challenge_hash=?', [now(), challengeHash(challenge)]); throw e; }
    return { challenge, expiresAt: exp, email: user.email, resendIn: Math.round(RESEND_WAIT_MS / 1000) };
  }

  /* الخطوة التانية: الكود + المحاولة → المستخدم (والجلسة بتتعمل في server.js). */
  async function verify({ challenge, code, ip }) {
    if (typeof challenge !== 'string' || !CHALLENGE_RE.test(challenge)) throw gone();
    if (limited('otpTryIp:' + ip, TRY_PER_IP, TRY_WINDOW)) throw new HttpError(429, 'محاولات كثيرة، حاول بعد شوية');
    const row = await db.one('SELECT * FROM login_otps WHERE challenge_hash=?', [challengeHash(challenge)]);
    if (!row) throw gone();
    if (limited('otpTryU:' + row.user_id, TRY_PER_USER, TRY_WINDOW)) throw new HttpError(429, 'محاولات كثيرة، حاول بعد شوية');
    if (row.used_at) throw new HttpError(400, 'الكود ده اتستخدم بالفعل. اطلب كود جديد.', null, { otpDead: true });
    if (row.expires_at <= now()) throw new HttpError(400, 'انتهت صلاحية الكود. اطلب كود جديد.', null, { otpExpired: true });
    if (row.attempts >= row.max_attempts) throw new HttpError(400, 'الكود اتقفل بعد محاولات خاطئة كثيرة. اطلب كود جديد.', null, { otpDead: true });
    const c = normCode(code);
    if (!/^\d{5}$/.test(c)) throw bad('اكتب الأرقام الخمسة اللي في الرسالة', 'code');
    const given = Buffer.from(codeHash(challenge, c)), stored = Buffer.from(String(row.code_hash));
    const same = given.length === stored.length && crypto.timingSafeEqual(given, stored);
    if (!same) {
      const n = row.attempts + 1;
      await db.run('UPDATE login_otps SET attempts=? WHERE id=? AND used_at IS NULL', [n, row.id]);
      if (n >= row.max_attempts) throw new HttpError(400, 'الكود اتقفل بعد محاولات خاطئة كثيرة. اطلب كود جديد.', null, { otpDead: true, triesLeft: 0 });
      throw new HttpError(400, 'الكود غير صحيح', null, { triesLeft: row.max_attempts - n });
    }
    const claim = await db.run('UPDATE login_otps SET used_at=? WHERE id=? AND used_at IS NULL AND attempts<?', [now(), row.id, row.max_attempts]);
    if (claim.changes !== 1) throw new HttpError(400, 'الكود ده اتستخدم بالفعل. اطلب كود جديد.', null, { otpDead: true });   // سباق: طلبان بنفس الكود
    const u = await db.one('SELECT id,name,email,phone,role,email_verified,status FROM users WHERE id=?', [row.user_id]);
    if (!u || u.status !== 'active') throw new HttpError(403, 'تم إيقاف هذا الحساب، تواصل مع إدارة المنصة');
    if (row.portal === 'owner' && u.role !== 'owner') throw new HttpError(403, 'هذا الحساب ليس حساب صاحب ملعب');
    return u;
  }

  /* إعادة الإرسال: نفس المحاولة، كود جديد، والعداد بيبدأ من أول وجديد. */
  async function resend({ challenge, ip }) {
    if (typeof challenge !== 'string' || !CHALLENGE_RE.test(challenge)) throw gone();
    if (limited('otpResendIp:' + ip, RESEND_PER_IP, SEND_WINDOW)) throw new HttpError(429, 'محاولات كثيرة، حاول بعد شوية');
    const row = await db.one('SELECT * FROM login_otps WHERE challenge_hash=?', [challengeHash(challenge)]);
    if (!row) throw gone();
    if (row.used_at) throw new HttpError(400, 'المحاولة دي خلصت. سجّل الدخول من جديد.', null, { otpDead: true });
    if (limited('otpResendU:' + row.user_id, RESEND_PER_USER, SEND_WINDOW)) throw new HttpError(429, 'طلبت كود جديد كتير. استنى شوية وحاول تاني');
    if (row.sends >= MAX_SENDS) throw new HttpError(429, 'طلبت الكود مرات كتيرة للمحاولة دي. سجّل الدخول من جديد.', null, { otpDead: true });
    const wait = row.last_sent_at + RESEND_WAIT_MS - now();
    if (wait > 0) throw new HttpError(429, 'استنى شوية قبل ما تطلب كود جديد', null, { retryIn: Math.ceil(wait / 1000) });
    const u = await db.one('SELECT id,name,email,status FROM users WHERE id=?', [row.user_id]);
    if (!u || u.status !== 'active') throw new HttpError(403, 'تم إيقاف هذا الحساب، تواصل مع إدارة المنصة');
    const code = newCode(), exp = now() + TTL_MS;
    const upd = await db.run('UPDATE login_otps SET code_hash=?, attempts=0, sends=sends+1, expires_at=?, last_sent_at=? WHERE id=? AND used_at IS NULL',
      [codeHash(challenge, code), exp, now(), row.id]);
    if (upd.changes !== 1) throw gone();
    try { await deliver(u, code); }
    catch (e) {
      /* فشل الإرسال: نرجّع الكود القديم زي ما كان بدل ما نحرق المحاولة على الفاضي */
      await db.run('UPDATE login_otps SET attempts=?, sends=sends-1, expires_at=?, last_sent_at=? WHERE id=?',
        [row.attempts, row.expires_at, row.last_sent_at, row.id]);
      throw e;
    }
    return { challenge, expiresAt: exp, email: u.email, resendIn: Math.round(RESEND_WAIT_MS / 1000) };
  }

  /* سطر واحد في سجل التشغيل: أي مزوّد بريد شغّال، وهل خطوة الكود مفعّلة — الحاجتين مع بعض */
  function status() {
    const mailLine = mail.status();
    if (!on()) {
      if (mail.configured()) return 'كود التحقق بالبريد متوقف (OTP_REQUIRED=0) — الدخول بكلمة المرور فقط — البريد: ' + mailLine;
      return 'كود التحقق بالبريد متوقف: إرسال البريد مش مضبوط على الموقع، فالخطوة متخطّاة والدخول بكلمة المرور فقط — البريد: ' + mailLine;
    }
    return 'كود التحقق بالبريد مفعّل (5 أرقام، ' + (TTL_MS / 60000) + ' دقائق، ' + MAX_TRIES + ' محاولات) — البريد: ' + mailLine;
  }

  return { enabled: on, start, verify, resend, status, TTL_MS, MAX_TRIES, RESEND_WAIT_MS, MAX_SENDS };
};
