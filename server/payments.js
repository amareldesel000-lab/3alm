'use strict';
/* نظام الدفع عبر Paymob (Unified Checkout / Intention API) — بدون أي حزم خارجية.
   - مبلغ الدفع يُحسب على الخادم فقط من سعر الحجز المحفوظ في قاعدة البيانات.
   - العميل يُحوَّل لصفحة Paymob المستضافة؛ لا تمر بيانات البطاقة بموقعنا إطلاقًا ولا تُخزَّن.
   - الحجز لا يصبح "confirmed" إلا بعد التحقق على الخادم: توقيع HMAC-SHA512 للـ webhook (أو استعلام مباشر من Paymob)،
     مع مطابقة رقم العملية والمبلغ والعملة. زيارة صفحة النجاح لا تُغيّر أي حالة.
   - الدفع مفعّل فقط عند PAYMENTS_ENABLED=1؛ غير ذلك يعمل النظام القديم (تأكيد فوري) كما كان.
   كل الاستعلامات async (MySQL). جداول payments / payment_events تُنشأ في db.migrate(). */
const crypto = require('crypto');

const HOLD_GRACE_MS = 120000;   // مهلة سماح بعد انتهاء الحجز المؤقت قبل تحرير الموعد (لتأخر الـ webhook)

module.exports = function createPayments(d) {
  const { db, now, HttpError, bad, send, readBody, needRole, limited, cairoNow, wall, BOOKING_SQL, bookingOut, stadiumOut } = d;
  const checkoutGuard = d.checkoutGuard || (() => {});   // يمنع Paymob لملعب أوقفه صاحبه أو لحجز أُرسل تحويله اليدوي
  const env = process.env;

  /* ---------- الإعدادات ---------- */
  const cfg = { enabled: env.PAYMENTS_ENABLED === '1', currency: 'EGP' };
  if (cfg.enabled) {
    const need = ['PAYMOB_SECRET_KEY', 'PAYMOB_PUBLIC_KEY', 'PAYMOB_INTEGRATION_ID', 'PAYMOB_HMAC_SECRET', 'APP_URL'].filter(k => !String(env[k] || '').trim());
    if (need.length) { console.error('\n[الدفع] PAYMENTS_ENABLED=1 لكن هذه المتغيرات ناقصة: ' + need.join(', ') + '\nراجع .env.example. تم إيقاف الخادم حتى لا تُقبل حجوزات بدون دفع.\n'); process.exit(1); }
    cfg.secretKey = env.PAYMOB_SECRET_KEY.trim(); cfg.publicKey = env.PAYMOB_PUBLIC_KEY.trim(); cfg.hmacSecret = env.PAYMOB_HMAC_SECRET.trim();
    cfg.apiKey = (env.PAYMOB_API_KEY || '').trim();   // اختياري: للاستعلام المباشر عن العملية
    cfg.base = (env.PAYMOB_BASE_URL || 'https://accept.paymob.com').replace(/\/+$/, '');
    cfg.integrationIds = String(env.PAYMOB_INTEGRATION_ID).split(',').map(s => +s.trim()).filter(n => Number.isInteger(n) && n > 0);
    if (!cfg.integrationIds.length) { console.error('[الدفع] PAYMOB_INTEGRATION_ID يجب أن يكون رقمًا (Integration ID لبطاقات الاختبار).'); process.exit(1); }
    cfg.appUrl = env.APP_URL.trim().replace(/\/+$/, '');
    cfg.webhookBase = (env.WEBHOOK_BASE_URL || env.APP_URL).trim().replace(/\/+$/, '');
    const live = k => /_live_/i.test(k);
    cfg.mode = live(cfg.secretKey) ? 'live' : 'test';
    if (live(cfg.secretKey) !== live(cfg.publicKey)) { console.error('[الدفع] مفتاحا Paymob (secret/public) من بيئتين مختلفتين (test/live).'); process.exit(1); }
    if (cfg.mode === 'live' && env.PAYMOB_ALLOW_LIVE !== '1') { console.error('[الدفع] مفاتيح الإنتاج (live) مرفوضة افتراضيًا لمنع الدفع الحقيقي بالخطأ. استخدم مفاتيح الاختبار، أو ضع PAYMOB_ALLOW_LIVE=1 عند الجاهزية.'); process.exit(1); }
    const hm = +env.PAYMENT_HOLD_MINUTES; cfg.holdMs = (Number.isInteger(hm) && hm >= 10 && hm <= 120 ? hm : 30) * 60000;
    console.log('[الدفع] Paymob مفعّل — الوضع: ' + (cfg.mode === 'test' ? 'اختبار (Sandbox)' : 'حقيقي (LIVE)') + ' — مهلة الحجز المؤقت ' + cfg.holdMs / 60000 + ' دقيقة' + (cfg.apiKey ? ' — الاستعلام المباشر مفعّل' : ' — الاستعلام المباشر غير مفعّل (PAYMOB_API_KEY غير موجود)'));
    if (!cfg.webhookBase.startsWith('https://')) console.warn('[الدفع] تنبيه: WEBHOOK_BASE_URL/APP_URL ليس HTTPS عام؛ لن يُرسَل notification_url لـ Paymob. استخدم نفقًا (ngrok) أو اضبط Callback من لوحة Paymob، أو فعّل PAYMOB_API_KEY للاستعلام المباشر.');
  }

  const newPayId = () => 'PAY-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const payOut = p => p && ({ id: p.id, bookingId: p.booking_id, status: p.status, amount: p.amount_cents / 100, currency: p.currency, mode: p.mode, createdAt: p.created_at, paidAt: p.paid_at || null, needsReview: !!p.review_note });
  const checkoutPage = bookingId => (cfg.appUrl || '') + '/checkout/' + bookingId;

  /* ---------- انتهاء الحجوزات غير المدفوعة ---------- */
  /* يتنادى دوريًا كل دقيقة (تحت) ومن مسارات الدفع اللي بتحتاج حالة حديثة،
     مش من أول كل طلب API — ده كان بيضيف استعلامين على كل طلب في الموقع. */
  async function expireStale() {
    if (!cfg.enabled && !(await db.one("SELECT 1 x FROM bookings WHERE status='pending_payment' LIMIT 1"))) return;
    const t = now();
    const rows = await db.q("SELECT id FROM bookings WHERE status='pending_payment' AND hold_expires_at IS NOT NULL AND hold_expires_at<=?", [t - HOLD_GRACE_MS]);
    for (const r of rows) {
      try {
        await db.tx(async (x) => {
          const up = await x.run("UPDATE bookings SET status='expired' WHERE id=? AND status='pending_payment'", [r.id]);
          if (up.changes) {
            await x.run('DELETE FROM booking_slots WHERE booking_id=?', [r.id]);
            await x.run("UPDATE payments SET status='expired', updated_at=? WHERE booking_id=? AND status='pending'", [t, r.id]);
          }
        });
      } catch (e) { console.error(e); }
    }
  }
  setInterval(() => { expireStale().catch(e => console.error('[الدفع] تنظيف المهل:', e && e.message)); }, 60000).unref();

  /* ---------- Paymob: إنشاء Intention ---------- */
  function billingFor(user, booking) {
    const parts = String(booking.name || user.name || '').trim().split(/\s+/).filter(Boolean);
    const first = parts[0] || 'Customer', last = parts.slice(1).join(' ') || 'NA';
    let ph = String(booking.phone || user.phone || '').replace(/[\s-]/g, '');
    ph = ph.startsWith('+20') ? ph : ph.startsWith('20') ? '+' + ph : ph.startsWith('0') ? '+20' + ph.slice(1) : '+20' + ph;
    return { first_name: first.slice(0, 50), last_name: last.slice(0, 50), email: user.email, phone_number: ph, country: 'EG' };
  }
  async function paymobFetch(url, opts) {
    let r; try { r = await fetch(url, Object.assign({ signal: AbortSignal.timeout(15000) }, opts)); } catch (e) { throw new Error('network: ' + e.message); }
    let j = null; try { j = await r.json(); } catch (e) { /* ليس JSON */ }
    return { ok: r.ok, status: r.status, body: j };
  }
  async function createIntention(payment, booking, stadium, user) {
    const amt = payment.amount_cents;
    return createCheckout({
      amountCents: amt, name: stadium.name, description: 'Stadium booking ' + booking.id + ' ' + booking.date + ' ' + booking.hour + ':00 x' + booking.duration + 'h',
      reference: payment.id, extras: { booking_id: booking.id, payment_id: payment.id },
      redirectPath: '/payment/result/' + payment.id, billing: billingFor(user, booking)
    });
  }
  /* إنشاء Intention عام: الحجز واشتراك Premium بيمروا من نفس البوابة ونفس التحقق (نفس المفتاح والتوقيع). */
  async function createCheckout(o) {
    const body = {
      amount: o.amountCents, currency: cfg.currency, payment_methods: cfg.integrationIds,
      items: [{ name: String(o.name).slice(0, 50), amount: o.amountCents, description: String(o.description).slice(0, 250), quantity: 1 }],
      billing_data: o.billing, customer: { first_name: o.billing.first_name, last_name: o.billing.last_name, email: o.billing.email },
      extras: o.extras || {}, special_reference: o.reference,
      redirection_url: cfg.appUrl + o.redirectPath, expiration: Math.round(cfg.holdMs / 1000)
    };
    if (cfg.webhookBase.startsWith('https://')) body.notification_url = cfg.webhookBase + '/api/payments/paymob/webhook';
    const r = await paymobFetch(cfg.base + '/v1/intention/', { method: 'POST', headers: { Authorization: 'Token ' + cfg.secretKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok || !r.body || typeof r.body.client_secret !== 'string') throw new Error('paymob intention failed: HTTP ' + r.status + ' ' + JSON.stringify(r.body || {}).slice(0, 300));
    return r.body;
  }
  const checkoutUrl = cs => cfg.base + '/unifiedcheckout/?publicKey=' + encodeURIComponent(cfg.publicKey) + '&clientSecret=' + encodeURIComponent(cs);

  /* ---------- التحقق من التوقيع (Transaction Processed Callback) ---------- */
  const HMAC_FIELDS = ['amount_cents', 'created_at', 'currency', 'error_occured', 'has_parent_transaction', 'id', 'integration_id', 'is_3d_secure', 'is_auth', 'is_capture', 'is_refunded',
    'is_standalone_payment', 'is_voided', 'order.id', 'owner', 'pending', 'source_data.pan', 'source_data.sub_type', 'source_data.type', 'success'];
  function hmacOf(obj, secret) {
    const get = path => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
    const s = HMAC_FIELDS.map(f => { const v = get(f); return v == null ? '' : String(v); }).join('');
    return crypto.createHmac('sha512', secret).update(s).digest('hex');
  }
  function hmacValid(obj, given) {
    if (typeof given !== 'string' || !/^[a-f0-9]{128}$/i.test(given)) return false;
    return crypto.timingSafeEqual(Buffer.from(hmacOf(obj, cfg.hmacSecret), 'hex'), Buffer.from(given.toLowerCase(), 'hex'));
  }
  const bool = v => v === true || v === 'true';
  function normalizeTx(o, fallbackMerchantId) {
    const ord = o.order && typeof o.order === 'object' ? o.order : {};
    return {
      txnId: Number.isInteger(+o.id) ? +o.id : null, orderId: ord.id != null ? +ord.id : (o.order_id != null ? +o.order_id : null),
      merchantOrderId: ord.merchant_order_id != null ? String(ord.merchant_order_id) : (fallbackMerchantId || null),
      amountCents: Number.isInteger(+o.amount_cents) ? +o.amount_cents : null, currency: String(o.currency || ''),
      success: bool(o.success), pending: bool(o.pending), voided: bool(o.is_voided), refunded: bool(o.is_refunded), auth: bool(o.is_auth) && !bool(o.is_capture),
      integrationId: o.integration_id != null ? +o.integration_id : null, reason: String((o.data && o.data.message) || o.txn_response_code || '').replace(/[^\w .,:()-]/g, '').slice(0, 120)
    };
  }

  /* ---------- تطبيق نتيجة عملية مُتحقَّق منها على الدفعة والحجز (ذرّي + بدون تكرار) ---------- */
  /* اشتراك Premium بيتم تسجيل معالجه من plans.js بعد إنشاء الوحدة (تفادي دورة استيراد) */
  let subHandler = null;
  const setSubscriptionHandler = fn => { subHandler = fn; };
  async function applyTransaction(tx, source) {
    /* Paymob بتوقّع order.id ومش بتوقّع order.merchant_order_id، فأي حد يقدر يغيّر التاني
       في جسم العملية والتوقيع يفضل صح. عشان كده:
       1) الصف اللي رقم طلبه هو اللي في العملية (order.id) هو الأساس.
       2) merchant_order_id بيستخدم للمقارنة والرفض بس: لو بيشاور على دفعة تانية، أو على دفعة
          ليها رقم طلب مختلف، العملية بترفض — مش بتتحوّل. */
    const byOrder = tx.orderId != null ? await db.one('SELECT * FROM payments WHERE paymob_order_id=?', [tx.orderId]) : null;
    const byMerchant = tx.merchantOrderId && /^PAY-[A-F0-9]{8}$/.test(tx.merchantOrderId) ? await db.one('SELECT * FROM payments WHERE id=?', [tx.merchantOrderId]) : null;
    if (byMerchant && byOrder && byMerchant.id !== byOrder.id) { console.error('[الدفع] العملية محوّلة على دفعة تانية: ' + byMerchant.id); return { matched: true, outcome: 'order_mismatch' }; }
    if (byMerchant && !byOrder && byMerchant.paymob_order_id != null) { console.error('[الدفع] رقم الطلب لا يطابق: ' + byMerchant.id); return { matched: true, outcome: 'order_mismatch' }; }
    let p = byOrder || byMerchant;
    /* مش دفعة حجز؟ يمكن دفعة اشتراك Premium (نفس البوابة، معرّف مختلف) */
    if (!p && subHandler && tx.merchantOrderId && /^PSUB-[A-F0-9]{8}$/.test(tx.merchantOrderId)) return subHandler(tx, source);
    if (!p) { console.warn('[الدفع] عملية بلا دفعة مطابقة (txn ' + tx.txnId + ')'); return { matched: false }; }
    if (p.paymob_order_id != null && tx.orderId != null && +p.paymob_order_id !== +tx.orderId) { console.error('[الدفع] رقم الطلب لا يطابق: ' + p.id); return { matched: true, outcome: 'order_mismatch' }; }
    if (tx.integrationId != null && !cfg.integrationIds.includes(tx.integrationId)) { console.error('[الدفع] Integration غير متوقع: ' + p.id); return { matched: true, outcome: 'integration_mismatch' }; }
    const key = [tx.txnId, +tx.success, +tx.pending, +tx.voided, +tx.refunded].join(':'), t = now();
    const res = await db.tx(async (x) => {
      const cur = await x.one('SELECT * FROM payments WHERE id=?', [p.id]);
      const bk = await x.one('SELECT * FROM bookings WHERE id=?', [cur.booking_id]);
      if (await x.one('SELECT 1 y FROM payment_events WHERE event_key=?', [key])) return { matched: true, outcome: 'duplicate', payment: cur };
      const note = n => x.run('UPDATE payments SET review_note=?, updated_at=? WHERE id=?', [n, t, cur.id]);
      let outcome;
      if (tx.success && !tx.pending && !tx.voided && !tx.refunded && !tx.auth) {
        if (tx.amountCents !== cur.amount_cents || tx.currency !== cur.currency) { await note('amount_mismatch: paid ' + tx.amountCents + ' ' + tx.currency + ' expected ' + cur.amount_cents + ' ' + cur.currency); outcome = 'amount_mismatch'; console.error('[الدفع] مبلغ غير مطابق ' + cur.id); }
        else if (cur.status === 'paid') { if (cur.paymob_txn_id !== tx.txnId) await note('duplicate_payment_needs_refund: txn ' + tx.txnId); outcome = 'already_paid'; }
        else {
          await x.run("UPDATE payments SET status='paid', paid_at=?, paymob_txn_id=?, failure_reason='', updated_at=? WHERE id=? AND status<>'paid'", [t, tx.txnId, t, cur.id]);
          outcome = 'paid';
          if (bk.status === 'pending_payment') await x.run("UPDATE bookings SET status='confirmed', hold_expires_at=NULL WHERE id=? AND status='pending_payment'", [bk.id]);
          else if (bk.status === 'expired') {   // دفع متأخر بعد تحرير الموعد: نعيد الحجز فقط إن كان الموعد ما زال متاحًا
            const free = !(await x.one('SELECT 1 y FROM booking_slots WHERE stadium_id=? AND date=? AND hour>=? AND hour<?', [bk.stadium_id, bk.date, bk.hour, bk.hour + bk.duration]))
              && !(await x.one('SELECT 1 y FROM stadium_blocks WHERE stadium_id=? AND date=? AND hour_from<? AND hour_to>?', [bk.stadium_id, bk.date, bk.hour + bk.duration, bk.hour]))
              && wall(bk.date, bk.hour) > cairoNow().wall;
            if (free) {
              for (let k = 0; k < bk.duration; k++) await x.run('INSERT INTO booking_slots(stadium_id,date,hour,booking_id) VALUES(?,?,?,?)', [bk.stadium_id, bk.date, bk.hour + k, bk.id]);
              await x.run("UPDATE bookings SET status='confirmed', hold_expires_at=NULL WHERE id=?", [bk.id]); outcome = 'paid_after_expiry_restored';
            } else { await note('paid_after_expiry_slot_unavailable_REFUND_NEEDED'); outcome = 'paid_after_expiry_conflict'; console.error('[الدفع] دفع متأخر والموعد غير متاح — يلزم استرداد ' + cur.id); }
          } else if (bk.status === 'cancelled') { await note('paid_after_cancel_REFUND_NEEDED'); outcome = 'paid_after_cancel'; console.error('[الدفع] دفع بعد إلغاء الحجز — يلزم استرداد ' + cur.id); }
          else if (bk.status === 'confirmed') { await note('duplicate_payment_needs_refund: booking already confirmed'); outcome = 'duplicate_payment'; console.error('[الدفع] دفعة مكررة لحجز مؤكد ' + cur.id); }
        }
      } else if (tx.pending) outcome = 'pending';
      else if (tx.voided || tx.refunded) {
        if (cur.status === 'paid') { await x.run('UPDATE payments SET status=?, review_note=?, updated_at=? WHERE id=?', ['refunded', 'refunded_or_voided_in_paymob: review booking manually', t, cur.id]); outcome = 'refunded'; } else outcome = 'ignored_void';
      } else if (!tx.success) {
        if (cur.status === 'pending') { await x.run("UPDATE payments SET status='failed', failure_reason=?, updated_at=? WHERE id=? AND status='pending'", [tx.reason || 'declined', t, cur.id]); outcome = 'failed'; } else outcome = 'ignored_failure';
      } else outcome = 'ignored';
      await x.run('INSERT IGNORE INTO payment_events(payment_id,event_key,source,paymob_txn_id,success,amount_cents,outcome,created_at) VALUES(?,?,?,?,?,?,?,?)', [cur.id, key, source, tx.txnId, +tx.success, tx.amountCents, outcome, t]);
      return { matched: true, outcome };
    });
    const out = { matched: res.matched, outcome: res.outcome, payment: await db.one('SELECT * FROM payments WHERE id=?', [p.id]) };
    /* إشعار اللاعب عند وصول الدفع (خارج المعاملة، ولا يوقف أي شيء لو فشل) */
    try {
      if (d.notify && (out.outcome === 'paid' || out.outcome === 'paid_after_expiry_restored')) {
        const info = await db.one('SELECT b.user_id,b.date,b.hour,s.name FROM bookings b JOIN stadiums s ON s.id=b.stadium_id WHERE b.id=?', [p.booking_id]);
        if (info) {
          const when = info.date + ' الساعة ' + info.hour + ':00';
          await d.notify.add({ userId: info.user_id, type: 'payment_paid', title: 'تم استلام الدفع وتأكيد حجزك', body: 'ملعب ' + info.name + ' — ' + when, link: '/my-booking', ref: 'pay:' + p.id });
          await d.notify.emailTo(info.user_id, { title: 'تم استلام الدفع وتأكيد حجزك', lines: ['ملعب ' + info.name + ' — ' + when + '.', 'رقم الحجز: ' + p.booking_id], cta: 'افتح حجوزاتي', link: (d.appUrl ? d.appUrl() : '') + '/my-booking' });
        }
      }
    } catch (e) { console.error('[إشعارات] دفع:', e && e.message); }
    return out;
  }

  /* ---------- الاستعلام المباشر من Paymob (اختياري، يتطلب PAYMOB_API_KEY) ---------- */
  let tokenCache = { v: '', exp: 0 };
  async function authToken() {
    if (tokenCache.v && tokenCache.exp > now()) return tokenCache.v;
    const r = await paymobFetch(cfg.base + '/api/auth/tokens', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ api_key: cfg.apiKey }) });
    if (!r.ok || !r.body || !r.body.token) throw new Error('paymob auth failed: HTTP ' + r.status);
    tokenCache = { v: r.body.token, exp: now() + 50 * 60000 }; return tokenCache.v;
  }
  const lastInquiry = new Map();
  /* استعلام مباشر عام عن عملية بمعرّف التاجر (booking payment أو اشتراك Premium) */
  async function inquiryFor(merchantId, orderId) {
    if (!cfg.enabled || !cfg.apiKey) return null;
    const token = await authToken();
    const body = { auth_token: token, merchant_order_id: merchantId }; if (orderId != null) body.order_id = String(orderId);
    const r = await paymobFetch(cfg.base + '/api/ecommerce/orders/transaction_inquiry', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
    if (!r.ok || !r.body || typeof r.body !== 'object' || r.body.id == null) return null;
    const tx = normalizeTx(r.body, merchantId);
    if (tx.merchantOrderId !== merchantId) return null;   // الرد يجب أن يخص نفس الدفعة
    return tx;
  }
  async function inquire(p) {
    if (!cfg.enabled || !cfg.apiKey || p.status === 'paid') return false;
    if (now() - (lastInquiry.get(p.id) || 0) < 3000) return false; lastInquiry.set(p.id, now());
    try {
      const tx = await inquiryFor(p.id, p.paymob_order_id);
      if (!tx) return false;
      await applyTransaction(tx, 'inquiry'); return true;
    } catch (e) { console.error('[الدفع] فشل الاستعلام:', e.message); return false; }
  }

  /* ---------- مساعدات المسارات ---------- */
  const latestPayment = bid => db.one('SELECT * FROM payments WHERE booking_id=? ORDER BY created_at DESC, id DESC LIMIT 1', [bid]);
  async function ownBooking(user, id) {
    const b = await db.one(BOOKING_SQL + ' WHERE b.id=?', [id]);
    if (!b || (b.user_id !== user.id && user.role !== 'admin')) throw new HttpError(404, 'الحجز غير موجود');
    return b;
  }
  async function detail(user, bookingRow, payRow) {
    const st = await db.one('SELECT * FROM stadiums WHERE id=?', [bookingRow.stadium_id]), s = stadiumOut(st);
    const holdLeft = bookingRow.status === 'pending_payment' && bookingRow.hold_expires_at ? Math.max(0, bookingRow.hold_expires_at - now()) : 0;
    return {
      enabled: cfg.enabled, mode: cfg.mode || null, booking: bookingOut(bookingRow), payment: payOut(payRow),
      stadium: { id: s.id, name: s.name, location: s.location, locationAr: s.locationAr, image: s.image, price: s.price },
      holdSecondsLeft: Math.ceil(holdLeft / 1000),
      canPay: cfg.enabled && bookingRow.status === 'pending_payment' && holdLeft > 0 && (!payRow || payRow.status !== 'paid')
    };
  }
  async function cancelUnpaid(user, bookingId) {   // إلغاء حجز لم يُدفع بعد (لا توجد أموال لاسترجاعها)
    const b = await db.one('SELECT * FROM bookings WHERE id=?', [bookingId]);
    if (!b || (b.user_id !== user.id && user.role !== 'admin')) throw new HttpError(404, 'الحجز غير موجود');
    if (b.status !== 'pending_payment') throw bad('هذا الحجز ليس بانتظار الدفع');
    await db.tx(async (x) => {
      if (await x.one("SELECT 1 y FROM payments WHERE booking_id=? AND status='paid'", [b.id])) throw bad('تم الدفع لهذا الحجز بالفعل');
      await x.run("UPDATE bookings SET status='cancelled', cancelled_at=?, cancelled_by='user', hold_expires_at=NULL WHERE id=? AND status='pending_payment'", [now(), b.id]);
      await x.run('DELETE FROM booking_slots WHERE booking_id=?', [b.id]);
      await x.run("UPDATE payments SET status='cancelled', updated_at=? WHERE booking_id=? AND status='pending'", [now(), b.id]);
    });
  }

  const inflight = new Set();
  /* ---------- المسارات ---------- */
  async function route(req, res, url, user) {
    const m = req.method, p = url.pathname; let mm;
    if (m === 'GET' && p === '/api/payments/config') return send(res, 200, { enabled: cfg.enabled, demo: !cfg.enabled && process.env.PAYMENT_DEMO !== '0', currency: cfg.currency, mode: cfg.mode || null, holdMinutes: cfg.enabled ? cfg.holdMs / 60000 : 0 });

    /* Webhook من Paymob: بلا جلسة؛ الأمان كله من التوقيع */
    if (m === 'POST' && p === '/api/payments/paymob/webhook') {
      if (!cfg.enabled) throw new HttpError(404, 'غير موجود');
      const body = await readBody(req, 200000), obj = body && body.obj;
      if (!obj || typeof obj !== 'object' || !hmacValid(obj, url.searchParams.get('hmac'))) { console.warn('[الدفع] webhook بتوقيع غير صالح مرفوض'); throw new HttpError(401, 'invalid signature'); }
      const r = await applyTransaction(normalizeTx(obj), 'webhook');
      return send(res, 200, { ok: true, outcome: r.outcome || 'unmatched' });   // 200 دائمًا لتوقيع صحيح كي لا يعيد Paymob الإرسال بلا فائدة
    }

    needRole(user, 'user', 'owner', 'admin');
    if (!cfg.enabled) throw new HttpError(404, 'الدفع الإلكتروني غير مفعّل');

    if (m === 'POST' && p === '/api/payments/checkout') {
      if (limited('pay:' + user.id, 20, 600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
      const b = await readBody(req, 2000);
      if (typeof b.bookingId !== 'string' || !/^BK-[A-F0-9]+$/.test(b.bookingId)) throw bad('رقم الحجز غير صحيح');
      const bk = await db.one('SELECT * FROM bookings WHERE id=? AND user_id=?', [b.bookingId, user.id]);   // الدفع لصاحب الحجز فقط
      if (!bk) throw new HttpError(404, 'الحجز غير موجود');
      if (bk.status === 'confirmed') throw bad('هذا الحجز مدفوع ومؤكد بالفعل');
      if (bk.status !== 'pending_payment') throw new HttpError(409, 'انتهت مهلة الدفع أو تم إلغاء الحجز. احجز موعدًا جديدًا');
      if (!bk.hold_expires_at || bk.hold_expires_at <= now()) throw new HttpError(409, 'انتهت مهلة الدفع لهذا الحجز. احجز موعدًا جديدًا');
      if (await db.one("SELECT 1 y FROM payments WHERE booking_id=? AND status='paid'", [bk.id])) throw bad('تم دفع هذا الحجز بالفعل');
      await checkoutGuard(bk);
      const amountCents = bk.price * 100;   // المبلغ من الخادم فقط
      if (!Number.isInteger(amountCents) || amountCents <= 0) throw bad('مبلغ الحجز غير صحيح');
      if (inflight.has(bk.id)) throw new HttpError(409, 'جاري تجهيز صفحة الدفع، انتظر لحظة');
      inflight.add(bk.id);
      try {
        let pay = await latestPayment(bk.id);
        if (pay && pay.status === 'pending' && pay.client_secret) return send(res, 200, { payment: payOut(pay), checkoutUrl: checkoutUrl(pay.client_secret) });   // نفس الجلسة المعلّقة
        /* صف «معلّق» من غير جلسة دفع: يعني المحاولة اتقطعت قبل ما البوابة ترد (إعادة تشغيل أو
           فشل كتابة). من غير ده الحجز كان بيتقفل للأبد على 409 ومش بيتدفع تاني. */
        if (pay && pay.status === 'pending') await db.run("UPDATE payments SET status='failed', failure_reason='no_checkout_session', updated_at=? WHERE id=? AND status='pending' AND client_secret IS NULL", [now(), pay.id]);
        const id = newPayId(), t = now();
        await db.run('INSERT INTO payments(id,booking_id,user_id,amount_cents,currency,status,mode,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)', [id, bk.id, user.id, amountCents, cfg.currency, 'pending', cfg.mode, t, t]);
        pay = await db.one('SELECT * FROM payments WHERE id=?', [id]);
        const stadium = await db.one('SELECT name FROM stadiums WHERE id=?', [bk.stadium_id]), u = await db.one('SELECT name,email,phone FROM users WHERE id=?', [user.id]);
        let it;
        try { it = await createIntention(pay, bk, stadium, u); }
        catch (e) { console.error('[الدفع]', e.message); await db.run("UPDATE payments SET status='failed', failure_reason='gateway_error', updated_at=? WHERE id=?", [now(), id]); throw new HttpError(502, 'تعذّر الاتصال ببوابة الدفع حاليًا. حاول مرة أخرى بعد قليل'); }
        await db.run('UPDATE payments SET intention_id=?, paymob_order_id=?, client_secret=?, updated_at=? WHERE id=?', [String(it.id || ''), Number.isInteger(+it.intention_order_id) ? +it.intention_order_id : null, it.client_secret, now(), id]);
        return send(res, 201, { payment: payOut(Object.assign(pay, { status: 'pending' })), checkoutUrl: checkoutUrl(it.client_secret) });
      } finally { inflight.delete(bk.id); }
    }
    if (m === 'GET' && (mm = p.match(/^\/api\/payments\/booking\/(BK-[A-F0-9]+)$/))) { const b = await ownBooking(user, mm[1]); return send(res, 200, await detail(user, b, await latestPayment(b.id))); }
    if ((mm = p.match(/^\/api\/payments\/(PAY-[A-F0-9]{8})(?:\/(refresh|cancel))?$/))) {
      let pay = await db.one('SELECT * FROM payments WHERE id=?', [mm[1]]);
      if (!pay || (pay.user_id !== user.id && user.role !== 'admin')) throw new HttpError(404, 'الدفعة غير موجودة');
      if (m === 'GET' && !mm[2]) return send(res, 200, await detail(user, await ownBooking(user, pay.booking_id), pay));
      if (m === 'POST' && mm[2] === 'refresh') {   // يسأل Paymob مباشرة (إن كان مفعّلًا) ثم يعيد الحالة المتحقَّق منها من قاعدة البيانات
        if (limited('payref:' + user.id, 60, 600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
        await inquire(pay); await expireStale(); pay = await db.one('SELECT * FROM payments WHERE id=?', [pay.id]);
        return send(res, 200, await detail(user, await ownBooking(user, pay.booking_id), pay));
      }
      if (m === 'POST' && mm[2] === 'cancel') {
        if (pay.status === 'pending') await inquire(pay);   // قد يكون الدفع تم فعلًا
        pay = await db.one('SELECT * FROM payments WHERE id=?', [pay.id]);
        if (pay.status === 'paid') throw bad('تم الدفع بالفعل ولا يمكن إلغاء الدفعة');
        await cancelUnpaid(user, pay.booking_id);
        pay = await db.one('SELECT * FROM payments WHERE id=?', [pay.id]);
        return send(res, 200, await detail(user, await ownBooking(user, pay.booking_id), pay));
      }
    }
    throw new HttpError(404, 'غير موجود');
  }

  return {
    enabled: cfg.enabled, holdMs: cfg.holdMs, mode: cfg.mode || null, currency: cfg.currency, integrationIds: cfg.integrationIds || [],
    route, detail, latestPayment, expireStale, cancelUnpaid, checkoutPage,
    createCheckout, checkoutUrl, inquiryFor, setSubscriptionHandler, billingFor,
    adminList: async (o = {}) => {
      const lim = o.limit ? ' LIMIT ' + (+o.limit) + ' OFFSET ' + (+o.offset || 0) : ' LIMIT 300';   // من غير صفحة: نفس السلوك القديم (آخر 300)
      const rows = await db.q('SELECT p.*, u.email user_email FROM payments p LEFT JOIN users u ON u.id=p.user_id ORDER BY p.created_at DESC' + lim);
      return rows.map(p => Object.assign(payOut(p), { userEmail: p.user_email, reviewNote: p.review_note, failureReason: p.failure_reason }));
    },
    adminCount: async () => (await db.one('SELECT COUNT(*) n FROM payments')).n
  };
};
module.exports._test = {};
