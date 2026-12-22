'use strict';
/* البريد الإلكتروني — يعمل بمجرد ضبط متغيرات SMTP (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM).
   بدونها لا يفشل الموقع: الرسالة تُطبع في سجل الخادم فقط، ويظهر سطر واضح عند التشغيل بأن البريد غير مُهيأ.
   nodemailer حزمة اختيارية (في dependencies): لو لم يُشغَّل npm install نطبع تحذيرًا ونكمل بدون إرسال. */
let nodemailer = null;
try { nodemailer = require('nodemailer'); } catch (e) { nodemailer = null; }

const HOST = () => (process.env.SMTP_HOST || '').trim();
const PORT = () => +process.env.SMTP_PORT || 587;
const FROM = () => (process.env.MAIL_FROM || process.env.SMTP_USER || '').trim();
/* ---------- المزوّدون ----------
   1) Resend   (RESEND_API_KEY)   — HTTPS، يعمل على Railway وغيره لأن المنفذ 443 مفتوح دائمًا.
   2) Brevo    (BREVO_API_KEY)    — HTTPS كذلك، ويسمح بمرسل واحد موثّق بدون دومين خاص.
   3) SendGrid (SENDGRID_API_KEY) — HTTPS عبر v3 HTTP API، ويرسل من مرسل واحد موثّق.
   4) SMTP     (SMTP_HOST + MAIL_FROM [+ SMTP_USER/SMTP_PASS]) — يبقى كخيار احتياطي.
   المفتاح الفاضي ('' أو مسافات) لا يُحسب مضبوطًا، فينزل المزوّد للتالي في الترتيب.
   بدون أي منها: الرسائل تُطبع في سجل الخادم فقط. */
const RESEND_KEY = () => (process.env.RESEND_API_KEY || '').trim();
const BREVO_KEY = () => (process.env.BREVO_API_KEY || '').trim();
const SENDGRID_KEY = () => (process.env.SENDGRID_API_KEY || '').trim();
const RESEND_URL = () => (process.env.RESEND_API_URL || 'https://api.resend.com/emails').trim();
const BREVO_URL = () => (process.env.BREVO_API_URL || 'https://api.brevo.com/v3/smtp/email').trim();
const SENDGRID_URL = () => (process.env.SENDGRID_API_URL || 'https://api.sendgrid.com/v3/mail/send').trim();
const HTTP_TIMEOUT = 15000;

function provider() {
  if (RESEND_KEY()) return 'resend';
  if (BREVO_KEY()) return 'brevo';
  if (SENDGRID_KEY()) return 'sendgrid';
  if (HOST() && FROM()) return 'smtp';
  return '';
}
const configured = () => !!provider();

/* يفصل "الاسم <البريد>" إلى اسم وبريد (Brevo وSendGrid يحتاجهما منفصلين) */
function sender() {
  const f = FROM();
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(f);
  if (m) return { name: m[1] || '3ALM ELSHABAB', email: m[2] };
  return { name: '3ALM ELSHABAB', email: f };
}

let tx = null;
function transporter() {
  if (tx) return tx;
  const port = PORT();
  tx = nodemailer.createTransport({
    host: HOST(), port,
    secure: port === 465 || process.env.SMTP_SECURE === '1',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' } : undefined,
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000
  });
  return tx;
}

/* رموز الدخول (تأكيد بريد، استعادة كلمة مرور) كانت بتتطبع كاملة في السجل مع نص الرسالة،
   وأي حد عنده وصول للسجلات (Railway أو أي استضافة) يقدر يفتح بيها حساب المستخدم.
   بنطبع نص الرسالة برموز مُخفّاة: موضعهم باين للتشخيص، والقيمة نفسها لأ. */
const TOKEN_RE = /([?&](?:token|code|key)=|\/(?:verify-email|reset|auth\/reset|auth\/verify)\/)([A-Za-z0-9_\-.]{6,})/g;
function redact(s) {
  return String(s == null ? '' : s)
    .replace(TOKEN_RE, (m, pre) => pre + '••••••')
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, '••••••')
    .replace(/\b[A-Za-z0-9_\-]{24,}\b/g, '••••••');
}
/* MAIL_LOG_TOKENS=1 بيرجّع الطباعة الكاملة (للتجربة المحلية ولاختبارات المشروع اللي
   بتقرأ الرابط من السجل). الافتراضي في أي نشر: مُخفّى. */
const showTokens = () => String(process.env.MAIL_LOG_TOKENS || '') === '1';
function logMessage(msg, why) {
  /* الأكواد القصيرة (كود الدخول 5 أرقام) مش بتقع تحت قواعد redact العادية،
     فبنسجّلها كـ secret في الرسالة ونشيلها هنا بالاسم. تظهر كاملة بس مع MAIL_LOG_TOKENS=1. */
  const secret = msg && msg.secret ? String(msg.secret) : '';
  const hide = v => { const s = redact(v); return secret ? s.split(secret).join('•••••') : s; };
  const out = showTokens() ? (v => String(v == null ? '' : v)) : hide;
  console.log('\n===== بريد لم يُرسَل (' + why + ') =====\nإلى: ' + out(msg.to) + '\nالموضوع: ' + out(msg.subject) + '\n' + out(msg.text || '') + '\n=====================================\n');
}

/* يرسل رسالة. لا يرمي استثناءً أبدًا حتى لا يتعطل أي مسار في الموقع بسبب البريد. */
function logFailure(to, via, reason) {
  console.error('[البريد] فشل الإرسال إلى ' + to + ' عبر ' + via + ': ' + reason);
}

/* يرجّع نص الرد ورؤوسه. أي رد غير 2xx يتحول لخطأ واحد يحمل الكود ونص الرد كاملًا
   (SendGrid بالذات بيقول في نص الرد بالظبط إيه المشكلة في المفتاح أو المرسل). */
async function postJson(url, headers, body) {
  const r = await fetch(url, {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(HTTP_TIMEOUT)
  });
  const text = await r.text();
  if (!r.ok) throw new Error('HTTP ' + r.status + ' — ' + String(text).replace(/\s+/g, ' ').slice(0, 400));
  return { text, headers: r.headers };
}

async function sendResend(msg) {
  const { text } = await postJson(RESEND_URL(), { Authorization: 'Bearer ' + RESEND_KEY() },
    { from: FROM(), to: [msg.to], subject: msg.subject, html: msg.html, text: msg.text });
  let id = ''; try { id = JSON.parse(text).id || ''; } catch (e) {}
  return { ok: true, via: 'resend', id };
}

async function sendBrevo(msg) {
  const { text } = await postJson(BREVO_URL(), { 'api-key': BREVO_KEY() },
    { sender: sender(), to: [{ email: msg.to }], subject: msg.subject, htmlContent: msg.html, textContent: msg.text });
  let id = ''; try { id = JSON.parse(text).messageId || ''; } catch (e) {}
  return { ok: true, via: 'brevo', id };
}

/* SendGrid v3 HTTP API: بيرجع 202 بجسم فاضي، ومعرّف الرسالة في رأس X-Message-Id. */
async function sendSendGrid(msg) {
  const from = sender();
  const { headers } = await postJson(SENDGRID_URL(), { Authorization: 'Bearer ' + SENDGRID_KEY() }, {
    personalizations: [{ to: [{ email: msg.to }] }],
    from: { email: from.email, name: from.name },
    subject: msg.subject,
    content: [
      { type: 'text/plain', value: msg.text || '' },
      { type: 'text/html', value: msg.html || '' }
    ].filter(c => c.value)
  });
  return { ok: true, via: 'sendgrid', id: headers.get('x-message-id') || '' };
}

async function send(msg) {
  if (!msg || !msg.to) return { skipped: true, reason: 'no-recipient' };
  const via = provider();
  if (!via) { logMessage(msg, 'البريد غير مُهيأ'); return { skipped: true, reason: 'not-configured' }; }
  if (via === 'smtp' && !nodemailer) { logMessage(msg, 'nodemailer غير مثبت — شغّل npm install'); return { skipped: true, reason: 'nodemailer-missing' }; }
  try {
    if (via === 'resend') return await sendResend(msg);
    if (via === 'brevo') return await sendBrevo(msg);
    if (via === 'sendgrid') return await sendSendGrid(msg);
    const r = await transporter().sendMail({ from: FROM(), to: msg.to, subject: msg.subject, html: msg.html, text: msg.text });
    return { ok: true, via: 'smtp', id: r && r.messageId };
  } catch (e) {
    logFailure(msg.to, via, e.message);
    logMessage(msg, 'فشل الإرسال');
    return { ok: false, via, error: e.message };
  }
}

function status() {
  const via = provider();
  if (!via) return 'غير مُهيأ — الرسائل تُطبع في سجل الخادم فقط. أضف RESEND_API_KEY أو BREVO_API_KEY أو SENDGRID_API_KEY (تعمل عبر HTTPS على Railway) أو SMTP_HOST وSMTP_PORT وSMTP_USER وSMTP_PASS وMAIL_FROM.';
  if (via === 'resend') return 'مفعّل عبر Resend (HTTPS) — المرسل: ' + FROM();
  if (via === 'brevo') return 'مفعّل عبر Brevo (HTTPS) — المرسل: ' + FROM();
  if (via === 'sendgrid') return 'مفعّل عبر SendGrid (HTTPS) — المرسل: ' + FROM();
  if (!nodemailer) return 'المتغيرات موجودة لكن nodemailer غير مثبت — شغّل npm install ثم أعد التشغيل.';
  return 'مفعّل عبر ' + HOST() + ':' + PORT() + ' — المرسل: ' + FROM();
}

const SITE = '3ALM ELSHABAB';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function shell({ title, lines, cta, link, expiry, note }) {
  const body = lines.map(l => '<p style="margin:0 0 12px;font-size:15px;line-height:1.9;color:#d7e8de">' + l + '</p>').join('');
  return `<!doctype html>
<html dir="rtl" lang="ar"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:24px 12px;background:#07120d;font-family:'Segoe UI',Tahoma,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#0d1f17;border:1px solid #1d3a2c;border-radius:16px">
<tr><td style="padding:26px 26px 8px;text-align:right">
  <div style="font-size:13px;letter-spacing:1px;color:#00e676;font-weight:700">${SITE}</div>
  <h1 style="margin:8px 0 18px;font-size:21px;line-height:1.5;color:#ffffff">${esc(title)}</h1>
  ${body}
  ${link && cta ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0"><tr><td style="border-radius:10px;background:#00e676">
    <a href="${esc(link)}" style="display:inline-block;padding:14px 26px;font-size:15px;font-weight:700;color:#07120d;text-decoration:none;border-radius:10px">${esc(cta)}</a>
  </td></tr></table>` : ''}
  <p style="margin:0 0 8px;font-size:13px;line-height:1.8;color:#8fb3a2">${esc(expiry)}</p>
  ${link ? `<p style="margin:0 0 8px;font-size:12px;line-height:1.8;color:#7d9c8d;word-break:break-all">لو الزر مش شغال، افتح الرابط ده:<br><a href="${esc(link)}" style="color:#00e676">${esc(link)}</a></p>` : ''}
  <p style="margin:14px 0 0;font-size:12px;line-height:1.8;color:#7d9c8d">${esc(note)}</p>
</td></tr>
<tr><td style="padding:14px 26px 22px;border-top:1px solid #1d3a2c;text-align:right">
  <p style="margin:0;font-size:11px;color:#5f7d6f">${SITE} — حجز ملاعب كرة القدم في سوهاج</p>
</td></tr></table></body></html>`;
}

function verify({ name, link, hours }) {
  const title = 'أكّد بريدك الإلكتروني';
  const lines = [
    'أهلًا ' + esc(name || '') + '،',
    'تم إنشاء حسابك في ' + SITE + '. اضغط الزر التالي لتأكيد بريدك الإلكتروني.',
    'التأكيد بيخليك تستقبل رسائل الحجز وتقدر تستعيد كلمة المرور لو نسيتها. الحجز شغال عادي قبل التأكيد كمان.'
  ];
  const expiry = 'الرابط صالح لمدة ' + (hours || 24) + ' ساعة، وللاستخدام مرة واحدة.', note = 'لو مش أنت اللي عملت الحساب، تجاهل الرسالة دي.';
  return {
    subject: title + ' — ' + SITE,
    html: shell({ title, lines, cta: 'تأكيد البريد الإلكتروني', link, expiry, note }),
    text: title + '\n\n' + lines.join('\n') + '\n\n' + link + '\n\n' + expiry + '\n' + note + '\n\n' + SITE
  };
}

function reset({ name, link, minutes }) {
  const title = 'استعادة كلمة المرور';
  const lines = [
    'أهلًا ' + esc(name || '') + '،',
    'وصلنا طلب لتعيين كلمة مرور جديدة لحسابك في ' + SITE + '. اضغط الزر التالي واكتب كلمة المرور الجديدة.',
    'مش هيحصل أي تغيير قبل ما تضغط الزر وتكمّل الخطوات.'
  ];
  const expiry = 'الرابط صالح لمدة ' + (minutes || 30) + ' دقيقة، وللاستخدام مرة واحدة.', note = 'لو مش أنت اللي طلبت ده، تجاهل الرسالة وكلمة مرورك الحالية زي ما هي.';
  return {
    subject: title + ' — ' + SITE,
    html: shell({ title, lines, cta: 'تعيين كلمة مرور جديدة', link, expiry, note }),
    text: title + '\n\n' + lines.join('\n') + '\n\n' + link + '\n\n' + expiry + '\n' + note + '\n\n' + SITE
  };
}

/* كود الدخول (3.7.0): 5 أرقام، من غير أي رابط — الكود نفسه هو المطلوب.
   msg.secret بيخلّي السجل يخفي الكود لو البريد مش متظبط أو فشل إرساله. */
function loginCode({ name, code, minutes }) {
  const title = 'كود الدخول بتاعك';
  const mins = minutes || 10;
  const lines = [
    'أهلًا ' + esc(name || '') + '،',
    'ده كود الدخول لحسابك في ' + SITE + ':',
    '<span style="display:block;margin:6px 0 14px;padding:14px;border-radius:12px;background:#08281b;border:1px solid #1d5a3c;font-size:30px;letter-spacing:10px;font-weight:700;color:#00e676;text-align:center;direction:ltr">' + esc(code) + '</span>',
    'اكتبه في صفحة الدخول عشان تكمّل. الكود صالح لمدة ' + mins + ' دقائق، ولمرة واحدة.',
    'لو مش أنت اللي بتسجّل الدخول، متكتبش الكود، وغيّر كلمة المرور بتاعتك.'
  ];
  const expiry = 'الكود صالح لمدة ' + mins + ' دقائق، ولمرة واحدة.', note = 'بنبعت الكود ده على بريدك بس، ومش بنطلبه منك على التليفون.';
  return {
    subject: title + ' — ' + SITE,
    html: shell({ title, lines, expiry, note }),
    text: title + '\n\n' + 'أهلًا ' + (name || '') + '،\n' + 'ده كود الدخول لحسابك في ' + SITE + ':\n\n    ' + code + '\n\n' + expiry + '\n' + note + '\n\n' + SITE
  };
}

/* إشعار عام (تأكيد حجز، إلغاء، تذكير قبل المباراة) */
function notice({ name, title, lines, cta, link }) {
  const body = [].concat(name ? ['أهلًا ' + esc(name) + '،'] : [], (lines || []).map(l => esc(l)));
  return {
    subject: title + ' — ' + SITE,
    html: shell({ title, lines: body, cta: cta || 'افتح الموقع', link: link || '', expiry: '', note: 'وصلتك الرسالة دي لأن عندك حساب في ' + SITE + '.' }),
    text: title + '\n\n' + (lines || []).join('\n') + '\n\n' + (link || '') + '\n\n' + SITE
  };
}

module.exports = { configured, provider, send, status, templates: { verify, reset, notice, loginCode }, _logMessage: logMessage, redact };
