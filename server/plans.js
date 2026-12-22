'use strict';
/* ============================================================================
   خطط أصحاب الملاعب — Premium و Pay As You Go
   ----------------------------------------------------------------------------
   الأرقام المتفق عليها (المصدر الوحيد في الكود هو الثوابت اللي تحت):
   • Premium: 500 جنيه كل 90 يوم، من غير أي عمولة على الحجوزات المؤهلة.
   • Pay As You Go: من غير اشتراك دوري، وعمولة 10% على الحجوزات المؤهلة.

   «الحجز المؤهل» (تعريف واحد مكتوب كمان في PLANS-AR.md ومطبَّق في isEligible/accrue):
   حجز على ملعب تابع لصاحب الملعب، اتأكد وخلص موعده فعلاً، ودفعته اتحصّلت فعليًا
   (paid_at أو صف دفع بحالة paid)، ومااتلغاش ومااتردّش. الحجز اللي موعده لسه ماجاش،
   أو اتلغى، أو ماتدفعش، أو اتردّ — مش مؤهل ومفيش عليه عمولة.

   ليه الحساب وقت التمرير (accrue) مش وقت العرض؟
   - العمولة صف في قاعدة البيانات، فالإدارة تقدر تسوّيها وتفضل مسجّلة.
   - القرار بيتاخد بالخطة السارية وقت الموعد نفسه (مش وقت العرض ولا وقت الحجز)،
     فصاحب ملعب Premium مايتحسبش عليه عمولة جوّه فترته المدفوعة، وأول ما تنتهي
     الفترة ترجع العمولة تتحسب من غير أي خطوة يدوية.
   - صف الإعفاء (status='waived') بيتسجل كمان، عشان الحجز مايتفحصش كل مرة،
     ويبقى فيه أثر واضح إنه كان معفى بسبب Premium.

   الدفع في 3.6.0: اشتراك Premium بيتدفع بالبطاقة عبر نفس بوابة Paymob بتاعة الحجوزات
   (server/payments.js)، والتأكيد بييجي من الـ webhook المتحقَّق من توقيعه — مش من زيارة
   صفحة النجاح. الإدارة لسه تقدر تفعّل اشتراكًا يدويًا لو الفلوس وصلت بطريق تاني
   (تحويل خارج البوابة) أو لو البوابة مش متظبطة.
   ========================================================================== */
const crypto = require('crypto');
const path = require('path');

const PREMIUM_PRICE = 500;      // جنيه لكل فترة
const PREMIUM_DAYS = 90;        // طول الفترة بالأيام
const PAYG_RATE = 0.10;         // نسبة العمولة على الحجز المؤهل
const DAY = 86400000;
const LOOKBACK_DAYS = 90;       // أقصى مدة بين إنشاء الحجز وخلاص موعده (أبعد من أقصى حجز مسموح)
/* أسماء للعرض فقط: صفوف الاشتراك القديمة (تحويل يدوي) لسه بتظهر بلابلها الصح */
const LEGACY_METHODS = { paymob: 'بطاقة / محفظة (Paymob)', instapay: 'InstaPay', vodafone: 'محفظة موبايل (فودافون / اتصالات / أورنج / WE كاش)' };
const SUB_PAY_OPEN = 30 * 60000;   // صلاحية جلسة الدفع المعلّقة (نفس مهلة الحجز الافتراضية)

module.exports = function createPlans(d) {
  const { db, now, HttpError, bad, send, readBody, needRole, limited, cairoNow, wall, notify, storage, pay } = d;

  /* ---------- أدوات ---------- */
  const newSubId = () => 'SB-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const newSubPayId = () => 'PSUB-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  /* بداية الموعد كتوقيت حقيقي (زي manual.js بالحرف): wall() بيرجّع ساعة القاهرة كأنها UTC */
  const slotEpoch = (date, hour) => now() + (wall(date, hour) - cairoNow().wall);
  const monthKey = () => cairoNow().date.slice(0, 7);
  const egp = cents => Math.round(+cents || 0) / 100;
  const subOut = s => s && ({
    id: s.id, status: s.status, method: s.method, methodLabel: LEGACY_METHODS[s.method] || '', amount: +s.amount, days: +s.days,
    reference: s.sender_ref || '', hasReceipt: !!s.receipt_file, rejectReason: s.reject_reason || '',
    submittedAt: s.submitted_at || null, startsAt: s.starts_at || null, endsAt: s.ends_at || null,
    createdAt: s.created_at || null, decidedAt: s.decided_at || null
  });
  /* دفعة اشتراك عبر البوابة: الحالة من الخادم فقط، ومفيش أي بيانات بطاقة */
  const subPayOut = p => p && ({
    id: p.id, status: p.status, mode: p.mode, amount: (+p.amount_cents || 0) / 100, currency: p.currency,
    paidAt: p.paid_at ? +p.paid_at : null, createdAt: +p.created_at, reviewNote: p.review_note || '', failureReason: p.failure_reason || ''
  });

  /* ---------- الخطة والفترات ---------- */
  /* صف الخطة بيتعمل عند أول قراءة، فالملّاك القدام كلهم يبقوا على Pay As You Go افتراضيًا */
  async function planOf(ownerId, create) {
    let r = await db.one('SELECT * FROM owner_plans WHERE user_id=?', [ownerId]);
    if (!r && create !== false) {
      await db.run('INSERT IGNORE INTO owner_plans(user_id,plan_code,created_at,updated_at) VALUES(?,?,?,?)', [ownerId, 'payg', now(), now()]);
      r = await db.one('SELECT * FROM owner_plans WHERE user_id=?', [ownerId]);
    }
    return r;
  }
  const activeSub = ownerId => db.one("SELECT * FROM owner_subscriptions WHERE owner_id=? AND status='paid' AND ends_at>? ORDER BY ends_at DESC LIMIT 1", [ownerId, now()]);
  const pendingSub = ownerId => db.one("SELECT * FROM owner_subscriptions WHERE owner_id=? AND status IN('awaiting','submitted') ORDER BY created_at DESC, id DESC LIMIT 1", [ownerId]);
  const lastSub = ownerId => db.one('SELECT * FROM owner_subscriptions WHERE owner_id=? ORDER BY created_at DESC, id DESC LIMIT 1', [ownerId]);
  const lastSubPay = subId => db.one('SELECT * FROM owner_sub_payments WHERE subscription_id=? ORDER BY created_at DESC, id DESC LIMIT 1', [subId]);
  /* الفترة المدفوعة اللي بتغطي لحظة معيّنة (الموعد نفسه) — هي اللي بتقرر الإعفاء */
  const coveringSub = (ownerId, atMs) => db.one("SELECT * FROM owner_subscriptions WHERE owner_id=? AND status='paid' AND starts_at IS NOT NULL AND starts_at<=? AND ends_at>? ORDER BY ends_at DESC LIMIT 1", [ownerId, atMs, atMs]);

  /* ---------- العمولة ---------- */
  /* شروط الأهلية — كلها في مكان واحد، ومستخدمة في استعلام التمرير */
  const ELIGIBLE_SQL = `b.status='confirmed' AND b.refund_status='none' AND s.owner_id IS NOT NULL
      AND (b.paid_at IS NOT NULL
        OR EXISTS(SELECT 1 FROM manual_payments m WHERE m.booking_id=b.id AND m.status='paid')
        OR EXISTS(SELECT 1 FROM payments p WHERE p.booking_id=b.id AND p.status='paid'))`;

  /* بيمر على الحجوزات المؤهلة اللي لسه مالهاش صف، ويسجّل العمولة (أو إعفاء Premium).
     idempotent: المفتاح الفريد على booking_id بيمنع أي صف مكرر حتى لو اتنفّذ في نفس اللحظة مرتين. */
  async function accrue(ownerId) {
    const from = now() - LOOKBACK_DAYS * DAY;
    const params = [from];
    let sql = `SELECT b.id, b.price, b.date, b.hour, b.duration, s.owner_id, s.id stadium_id, s.name stadium_name
      FROM bookings b JOIN stadiums s ON s.id=b.stadium_id
      LEFT JOIN owner_commissions c ON c.booking_id=b.id
      WHERE c.id IS NULL AND b.created_at>=? AND ${ELIGIBLE_SQL}`;
    if (ownerId) { sql += ' AND s.owner_id=?'; params.push(ownerId); }
    sql += ' ORDER BY b.created_at ASC LIMIT 500';
    let rows = [];
    try { rows = await db.q(sql, params); } catch (e) { console.error('[الخطط] تعذّر فحص الحجوزات المؤهلة:', e.message); return { created: 0, waived: 0 }; }
    if (!rows.length) return { created: 0, waived: 0 };
    /* فترات Premium المدفوعة بتتقري مرة واحدة لكل صاحب ملعب ونحلّها في الذاكرة،
       بدل استعلام لكل حجز (كان لحد 500 استعلام في التمريرة الواحدة). */
    const ownerIds = [...new Set(rows.map(b => b.owner_id).filter(x => x != null))];
    const subsByOwner = new Map();
    if (ownerIds.length) {
      const subs = await db.q("SELECT owner_id, id, starts_at, ends_at FROM owner_subscriptions WHERE status='paid' AND starts_at IS NOT NULL AND ends_at>? AND owner_id IN (" + ownerIds.map(() => '?').join(',') + ') ORDER BY ends_at DESC', [from].concat(ownerIds));
      for (const s of subs) { const a = subsByOwner.get(s.owner_id) || []; a.push(s); subsByOwner.set(s.owner_id, a); }
    }
    const covering = (owner, atMs) => (subsByOwner.get(owner) || []).find(s => +s.starts_at <= atMs && +s.ends_at > atMs) || null;
    let created = 0, waived = 0;
    for (const b of rows) {
      const duration = +b.duration || 1;
      const at = slotEpoch(b.date, +b.hour);
      if (at + duration * 3600000 > now()) continue;        // الموعد لسه ماخلصش
      const cov = covering(b.owner_id, at);
      const amount = cov ? 0 : Math.round(+b.price * PAYG_RATE * 100);
      try {
        const r = await db.run('INSERT IGNORE INTO owner_commissions(owner_id,booking_id,stadium_id,stadium_name,booking_price,amount_cents,rate,plan_at,status,period_key,subscription_id,slot_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
          [b.owner_id, b.id, b.stadium_id, b.stadium_name, +b.price, amount, Math.round(PAYG_RATE * 100), cov ? 'premium' : 'payg', cov ? 'waived' : 'owed', b.date.slice(0, 7), cov ? cov.id : null, at, now()]);
        if (r.changes) { created++; if (cov) waived++; }
      } catch (e) {
        if (!/DUP|UNIQUE/i.test(String(e.code || '') + ' ' + String(e.message || ''))) console.error('[الخطط] تعذّر تسجيل العمولة:', e.message);
      }
    }
    return { created, waived };
  }
  /* تمرير دوري: أول ما الموعد يخلص، العمولة تظهر من غير ما حد يفتح الصفحة */
  setInterval(() => { accrue().catch(e => console.error('[الخطط]', e && e.message)); }, 300000).unref();

  async function commission(ownerId) {
    const rows = await db.q('SELECT status, COUNT(*) n, COALESCE(SUM(amount_cents),0) cents FROM owner_commissions WHERE owner_id=? GROUP BY status', [ownerId]);
    const t = { owedCents: 0, settledCents: 0, waivedCents: 0, owedCount: 0, settledCount: 0, waivedCount: 0 };
    for (const r of rows) {
      if (r.status === 'owed') { t.owedCents = +r.cents; t.owedCount = +r.n; }
      else if (r.status === 'settled') { t.settledCents = +r.cents; t.settledCount = +r.n; }
      else { t.waivedCents = +r.cents; t.waivedCount = +r.n; }
    }
    const key = monthKey();
    const per = await db.q("SELECT period_key k, COALESCE(SUM(CASE WHEN status='owed' THEN amount_cents ELSE 0 END),0) owed, COUNT(*) n FROM owner_commissions WHERE owner_id=? AND status<>'waived' GROUP BY period_key ORDER BY period_key DESC LIMIT 12", [ownerId]);
    const list = await db.q("SELECT id,booking_id,stadium_name,booking_price,amount_cents,status,period_key,slot_at,created_at,settled_at FROM owner_commissions WHERE owner_id=? AND status<>'waived' ORDER BY slot_at DESC, id DESC LIMIT 30", [ownerId]);
    return {
      owedCents: t.owedCents, settledCents: t.settledCents, waivedCount: t.waivedCount,
      owedCount: t.owedCount, settledCount: t.settledCount,
      owed: egp(t.owedCents), settled: egp(t.settledCents),
      rate: Math.round(PAYG_RATE * 100),
      thisPeriod: { key, owedCents: +(per.find(p => p.k === key) || {}).owed || 0, count: +(per.find(p => p.k === key) || {}).n || 0 },
      periods: per.map(p => ({ key: p.k, owedCents: +p.owed, count: +p.n })),
      rows: list.map(r => ({ id: r.id, bookingId: r.booking_id, stadiumName: r.stadium_name, bookingPrice: +r.booking_price, amountCents: +r.amount_cents, amount: egp(r.amount_cents), status: r.status, periodKey: r.period_key, slotAt: +r.slot_at, createdAt: +r.created_at, settledAt: r.settled_at ? +r.settled_at : null }))
    };
  }

  /* ---------- حالة الخطة لصاحب الملعب ---------- */
  async function state(ownerId) {
    const p = await planOf(ownerId), act = await activeSub(ownerId), pend = await pendingSub(ownerId), last = await lastSub(ownerId);
    const lastPaid = last && last.status === 'paid' ? last : null;
    const pendPay = pend ? await lastSubPay(pend.id) : null;
    return {
      plan: p ? p.plan_code : 'payg',
      plans: {
        premium: { price: PREMIUM_PRICE, days: PREMIUM_DAYS, rate: 0 },
        payg: { price: 0, days: 0, rate: Math.round(PAYG_RATE * 100) }
      },
      premium: act
        ? { active: true, startsAt: +act.starts_at, endsAt: +act.ends_at, daysLeft: Math.max(0, Math.ceil((act.ends_at - now()) / DAY)) }
        : { active: false, startsAt: null, endsAt: lastPaid ? +lastPaid.ends_at : null, daysLeft: 0 },
      /* حالة بوابة الدفع: لو مش متظبطة، الواجهة بتقولها بوضوح بدل ما تعرض زر ميت */
      payment: { gateway: 'paymob', available: !!pay.enabled, mode: pay.mode || null, amount: PREMIUM_PRICE, currency: 'EGP', holdMinutes: Math.round((pay.holdMs || SUB_PAY_OPEN) / 60000) },
      subscription: pend ? Object.assign(subOut(pend), { payment: subPayOut(pendPay) }) : null,
      lastSubscription: pend ? null : subOut(lastPaid || last),
      commission: await commission(ownerId),
      terms: { eligible: 'حجز مؤكد خلص موعده واتدفع فعليًا، ومااتلغاش ومااتردّش' }
    };
  }

  /* ---------- الإيصال (خاص — للصفوف القديمة) ---------- */
  async function sendReceipt(res, sub) {
    if (!sub || !sub.receipt_file) throw new HttpError(404, 'غير موجود');
    const got = await storage.get('receipts/' + path.basename(sub.receipt_file));
    if (!got) throw new HttpError(404, 'غير موجود');
    res.writeHead(200, { 'Content-Type': got.contentType || 'image/jpeg', 'Content-Length': got.body.length, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" });
    res.end(got.body);
  }

  /* ---------- تفعيل فترة Premium (يستخدمه المسؤول ودفع البوابة) ----------
     لازم يتنادى جوّه معاملة (t) عشان الدفع والتفعيل يبقوا حاجة واحدة.
     التجديد بيبدأ بعد نهاية الفترة الحالية، فمفيش أيام بتضيع على صاحب الملعب. */
  async function activateIn(t, subId, byId) {
    const s = await t.one('SELECT * FROM owner_subscriptions WHERE id=?', [subId]);
    if (!s) throw new HttpError(404, 'طلب الاشتراك غير موجود');
    if (s.status === 'paid') return { already: true, ownerId: s.owner_id, endsAt: +s.ends_at };
    if (s.status !== 'awaiting' && s.status !== 'submitted') throw new HttpError(409, 'لا يمكن تأكيد هذا الطلب في حالته الحالية');
    const cur = await t.one("SELECT * FROM owner_subscriptions WHERE owner_id=? AND status='paid' AND ends_at>? ORDER BY ends_at DESC LIMIT 1", [s.owner_id, now()]);
    const starts = cur ? +cur.ends_at : now(), ends = starts + (+s.days || PREMIUM_DAYS) * DAY;
    await t.run("UPDATE owner_subscriptions SET status='paid', method=COALESCE(method,'paymob'), starts_at=?, ends_at=?, decided_by=?, decided_at=?, updated_at=? WHERE id=?", [starts, ends, byId || null, now(), now(), s.id]);
    await t.run('INSERT IGNORE INTO owner_plans(user_id,plan_code,created_at,updated_at) VALUES(?,?,?,?)', [s.owner_id, 'premium', now(), now()]);
    await t.run("UPDATE owner_plans SET plan_code='premium', updated_at=? WHERE user_id=?", [now(), s.owner_id]);
    return { already: false, ownerId: s.owner_id, startsAt: starts, endsAt: ends };
  }
  async function notifyActive(subId, out) {
    if (!notify || !out || out.already) return;
    try {
      const when = new Date(out.endsAt).toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Cairo' });
      await notify.add({ userId: out.ownerId, type: 'plan_active', title: 'تم تفعيل اشتراك Premium', body: 'اشتراكك ساري حتى ' + when + ' — من غير أي عمولة على الحجوزات المؤهلة.', link: '/owner-dashboard', ref: 'plan:' + subId + ':active' });
    } catch (e) { console.error('[الخطط] إشعار التفعيل:', e && e.message); }
  }

  /* ---------- تطبيق عملية دفع اشتراك جاية من Paymob (webhook أو استعلام مباشر) ---------- */
  /* نفس قواعد دفعات الحجز: توقيع متحقَّق منه قبل الوصول هنا، مبلغ وعملة مطابقين، ومفتاح حدث فريد
     يمنع تفعيل الاشتراك مرتين لو الـ webhook اتكرر. */
  async function applyGatewayTx(tx, source) {
    /* نفس قاعدة payments.js: order.id (داخل التوقيع) هو الأساس، وmerchant_order_id
       (مش داخل التوقيع) للمقارنة والرفض بس. */
    const byOrder = tx.orderId != null ? await db.one('SELECT * FROM owner_sub_payments WHERE paymob_order_id=?', [tx.orderId]) : null;
    const byMerchant = tx.merchantOrderId && /^PSUB-[A-F0-9]{8}$/.test(tx.merchantOrderId) ? await db.one('SELECT * FROM owner_sub_payments WHERE id=?', [tx.merchantOrderId]) : null;
    if (byMerchant && byOrder && byMerchant.id !== byOrder.id) { console.error('[الخطط] العملية محوّلة على دفعة تانية: ' + byMerchant.id); return { matched: true, outcome: 'order_mismatch' }; }
    if (byMerchant && !byOrder && byMerchant.paymob_order_id != null) { console.error('[الخطط] رقم الطلب لا يطابق: ' + byMerchant.id); return { matched: true, outcome: 'order_mismatch' }; }
    let p = byOrder || byMerchant;
    if (!p) { console.warn('[الخطط] عملية بلا دفعة اشتراك مطابقة (txn ' + tx.txnId + ')'); return { matched: false }; }
    if (tx.integrationId != null && Array.isArray(pay.integrationIds) && pay.integrationIds.length && !pay.integrationIds.includes(tx.integrationId)) {
      console.error('[الخطط] Integration غير متوقع: ' + p.id); return { matched: true, outcome: 'integration_mismatch' };
    }
    if (p.paymob_order_id != null && tx.orderId != null && +p.paymob_order_id !== +tx.orderId) { console.error('[الخطط] رقم الطلب لا يطابق: ' + p.id); return { matched: true, outcome: 'order_mismatch' }; }
    const key = [tx.txnId, +tx.success, +tx.pending, +tx.voided, +tx.refunded].join(':'), t = now();
    const res = await db.tx(async (x) => {
      const cur = await x.one('SELECT * FROM owner_sub_payments WHERE id=?', [p.id]);
      if (await x.one('SELECT 1 y FROM owner_sub_payment_events WHERE payment_id=? AND event_key=?', [cur.id, key])) return { outcome: 'duplicate' };
      const note = n => x.run('UPDATE owner_sub_payments SET review_note=?, updated_at=? WHERE id=?', [n, t, cur.id]);
      let outcome, act = null;
      if (tx.success && !tx.pending && !tx.voided && !tx.refunded && !tx.auth) {
        if (tx.amountCents !== +cur.amount_cents || tx.currency !== cur.currency) { await note('amount_mismatch: paid ' + tx.amountCents + ' ' + tx.currency + ' expected ' + cur.amount_cents + ' ' + cur.currency); outcome = 'amount_mismatch'; console.error('[الخطط] مبلغ اشتراك غير مطابق ' + cur.id); }
        else if (cur.status === 'paid') { if (cur.paymob_txn_id !== tx.txnId) await note('duplicate_payment_needs_refund: txn ' + tx.txnId); outcome = 'already_paid'; }
        else {
          await x.run("UPDATE owner_sub_payments SET status='paid', paid_at=?, paymob_txn_id=?, failure_reason='', updated_at=? WHERE id=? AND status<>'paid'", [t, tx.txnId, t, cur.id]);
          const s = await x.one('SELECT * FROM owner_subscriptions WHERE id=?', [cur.subscription_id]);
          if (!s) { await note('paid_without_subscription_REFUND_NEEDED'); outcome = 'orphan_payment'; console.error('[الخطط] دفعة اشتراك بلا طلب — يلزم استرداد ' + cur.id); }
          else if (s.status === 'paid') outcome = 'paid_but_already_active';
          else if (s.status === 'awaiting' || s.status === 'submitted') { act = await activateIn(x, s.id, null); outcome = 'paid'; }
          else { await note('paid_after_cancel_REFUND_NEEDED'); outcome = 'paid_after_cancel'; console.error('[الخطط] دفع اشتراك بعد إلغاء الطلب — يلزم استرداد ' + cur.id); }
        }
      } else if (tx.pending) outcome = 'pending';
      else if (tx.voided || tx.refunded) {
        if (cur.status === 'paid') { await x.run('UPDATE owner_sub_payments SET status=?, review_note=?, updated_at=? WHERE id=?', ['refunded', 'refunded_or_voided_in_paymob: review subscription manually', t, cur.id]); outcome = 'refunded'; } else outcome = 'ignored_void';
      } else if (!tx.success) {
        if (cur.status === 'pending') { await x.run("UPDATE owner_sub_payments SET status='failed', failure_reason=?, updated_at=? WHERE id=? AND status='pending'", [tx.reason || 'declined', t, cur.id]); outcome = 'failed'; } else outcome = 'ignored_failure';
      } else outcome = 'ignored';
      await x.run('INSERT IGNORE INTO owner_sub_payment_events(payment_id,event_key,source,paymob_txn_id,success,amount_cents,outcome,created_at) VALUES(?,?,?,?,?,?,?,?)', [cur.id, key, source, tx.txnId, +tx.success, tx.amountCents, outcome, t]);
      return { outcome, act, subscriptionId: cur.subscription_id };
    });
    if (res.outcome === 'paid') await notifyActive(res.subscriptionId, res.act);
    return { matched: true, outcome: res.outcome };
  }

  /* ---------- مسارات صاحب الملعب ---------- */
  async function route(req, res, url, user) {
    const m = req.method, p = url.pathname; let mm;
    if (p !== '/api/owner/plan' && !p.startsWith('/api/owner/plan/')) return false;
    needRole(user, 'owner');
    await accrue(user.id).catch(() => {});
    if (m === 'GET' && p === '/api/owner/plan') return send(res, 200, await state(user.id)), true;
    if (m === 'GET' && p === '/api/owner/plan/receipt') {   // إيصال صاحب الملعب نفسه فقط (صف قديم)
      const sub = await db.one('SELECT * FROM owner_subscriptions WHERE owner_id=? AND receipt_file IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1', [user.id]);
      await sendReceipt(res, sub); return true;
    }
    if (m === 'POST' && p === '/api/owner/plan/choose') {
      const body = await readBody(req, 1000), plan = String(body.plan || '');
      if (plan !== 'premium' && plan !== 'payg') throw bad('اختر خطة: Premium أو Pay As You Go', 'plan');
      await planOf(user.id);   // الصف لازم يكون موجود قبل التحديث
      if (plan === 'payg') {
        await db.run("UPDATE owner_subscriptions SET status='cancelled', updated_at=? WHERE owner_id=? AND status IN('awaiting','submitted')", [now(), user.id]);
        await db.run("UPDATE owner_sub_payments SET status='cancelled', updated_at=? WHERE owner_id=? AND status='pending'", [now(), user.id]);
        await db.run('UPDATE owner_plans SET plan_code=?, updated_at=? WHERE user_id=?', ['payg', now(), user.id]);
      } else {
        if (!(await pendingSub(user.id))) await db.run('INSERT INTO owner_subscriptions(id,owner_id,plan_code,amount,days,status,method,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
          [newSubId(), user.id, 'premium', PREMIUM_PRICE, PREMIUM_DAYS, 'awaiting', 'paymob', now(), now()]);
        await db.run('UPDATE owner_plans SET plan_code=?, updated_at=? WHERE user_id=?', ['premium', now(), user.id]);
      }
      return send(res, 200, await state(user.id)), true;
    }
    /* فتح صفحة الدفع بالبطاقة لطلب الاشتراك المعلّق */
    if (m === 'POST' && p === '/api/owner/plan/checkout') {
      await readBody(req, 1000);
      if (!pay.enabled) throw new HttpError(503, 'الدفع بالبطاقة غير مفعّل على الخادم حاليًا. طلبك محفوظ والإدارة تقدر تفعّله يدويًا.');
      if (limited('planpay:' + user.id, 20, 600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
      const pend = await pendingSub(user.id);
      if (!pend) throw new HttpError(409, 'ابدأ طلب اشتراك Premium الأول');
      if (pend.status === 'submitted') throw new HttpError(409, 'طلبك بانتظار تأكيد الإدارة');
      const amountCents = Math.round(+pend.amount) * 100;
      if (!Number.isInteger(amountCents) || amountCents <= 0) throw new HttpError(409, 'مبلغ الاشتراك غير صحيح');
      let sp = await db.one("SELECT * FROM owner_sub_payments WHERE subscription_id=? AND status='pending' ORDER BY created_at DESC, id DESC LIMIT 1", [pend.id]);
      if (sp && sp.client_secret && now() - sp.created_at < SUB_PAY_OPEN) return send(res, 200, { payment: subPayOut(sp), checkoutUrl: pay.checkoutUrl(sp.client_secret) }), true;
      if (sp) await db.run("UPDATE owner_sub_payments SET status='expired', updated_at=? WHERE id=? AND status='pending'", [now(), sp.id]);
      const id = newSubPayId(), t = now();
      await db.run('INSERT INTO owner_sub_payments(id,subscription_id,owner_id,amount_cents,currency,status,mode,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
        [id, pend.id, user.id, amountCents, pay.currency, 'pending', pay.mode || 'test', t, t]);
      const u = await db.one('SELECT name,email,phone FROM users WHERE id=?', [user.id]);
      let it;
      try {
        it = await pay.createCheckout({
          amountCents, name: 'Premium ' + (+pend.days) + ' days', description: '3alm owner Premium — ' + (+pend.days) + ' days, no commission',
          reference: id, extras: { owner_id: user.id, subscription_id: pend.id },
          redirectPath: '/owner-dashboard?planpay=' + id, billing: pay.billingFor({ name: u.name, phone: u.phone }, u)
        });
      } catch (e) {
        console.error('[الخطط] فشل إنشاء جلسة دفع:', e.message);
        await db.run("UPDATE owner_sub_payments SET status='failed', failure_reason='gateway_error', updated_at=? WHERE id=?", [now(), id]);
        throw new HttpError(502, 'تعذّر الاتصال ببوابة الدفع حاليًا. حاول مرة أخرى بعد قليل');
      }
      await db.run('UPDATE owner_sub_payments SET intention_id=?, paymob_order_id=?, client_secret=?, updated_at=? WHERE id=?', [String(it.id || ''), Number.isInteger(+it.intention_order_id) ? +it.intention_order_id : null, it.client_secret, now(), id]);
      const row = await db.one('SELECT * FROM owner_sub_payments WHERE id=?', [id]);
      return send(res, 201, { payment: subPayOut(row), checkoutUrl: pay.checkoutUrl(it.client_secret) }), true;
    }
    /* رجوع العميل من Paymob: نسأل البوابة (لو الاستعلام مفعّل) وبنعرض الحالة المتحقَّقة من قاعدة البيانات */
    if (m === 'POST' && (mm = p.match(/^\/api\/owner\/plan\/payments\/(PSUB-[A-F0-9]{8})\/refresh$/))) {
      await readBody(req, 1000);
      const sp = await db.one('SELECT * FROM owner_sub_payments WHERE id=? AND owner_id=?', [mm[1], user.id]);
      if (!sp) throw new HttpError(404, 'الدفعة غير موجودة');
      if (limited('planref:' + user.id, 60, 600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
      if (sp.status === 'pending' && pay.enabled) {
        try { const tx = await pay.inquiryFor(sp.id, sp.paymob_order_id); if (tx) await applyGatewayTx(tx, 'inquiry'); }
        catch (e) { console.error('[الخطط] فشل الاستعلام:', e && e.message); }
      }
      return send(res, 200, await state(user.id)), true;
    }
    if (m === 'POST' && p === '/api/owner/plan/cancel') {
      await readBody(req, 1000);
      const pend = await pendingSub(user.id);
      if (pend) {
        await db.run("UPDATE owner_subscriptions SET status='cancelled', updated_at=? WHERE id=? AND status IN('awaiting','submitted')", [now(), pend.id]);
        await db.run("UPDATE owner_sub_payments SET status='cancelled', updated_at=? WHERE subscription_id=? AND status='pending'", [now(), pend.id]);
      }
      if (!(await activeSub(user.id))) await db.run("UPDATE owner_plans SET plan_code='payg', updated_at=? WHERE user_id=?", [now(), user.id]);
      return send(res, 200, await state(user.id)), true;
    }
    throw new HttpError(404, 'غير موجود');
  }

  /* ---------- مسارات المسؤول ---------- */
  async function adminState() {
    await accrue().catch(() => {});
    const owners = await db.q("SELECT u.id,u.name,u.email,u.phone,u.status,p.plan_code FROM users u LEFT JOIN owner_plans p ON p.user_id=u.id WHERE u.role='owner' ORDER BY u.id");
    const active = await db.q("SELECT * FROM owner_subscriptions WHERE status='paid' AND ends_at>?", [now()]);
    const actMap = new Map(active.map(s => [s.owner_id, s]));
    const comm = await db.q('SELECT owner_id, status, COUNT(*) n, COALESCE(SUM(amount_cents),0) cents FROM owner_commissions GROUP BY owner_id, status');
    const cMap = new Map();
    for (const r of comm) {
      const o = cMap.get(r.owner_id) || { owedCents: 0, settledCents: 0, waivedCount: 0 };
      if (r.status === 'owed') o.owedCents = +r.cents;
      else if (r.status === 'settled') o.settledCents = +r.cents;
      else o.waivedCount = +r.n;
      cMap.set(r.owner_id, o);
    }
    const queue = await db.q("SELECT s.*, u.name owner_name, u.email owner_email FROM owner_subscriptions s JOIN users u ON u.id=s.owner_id WHERE s.status IN('awaiting','submitted') ORDER BY COALESCE(s.submitted_at, s.created_at) ASC");
    const recent = await db.q("SELECT s.*, u.name owner_name, u.email owner_email FROM owner_subscriptions s JOIN users u ON u.id=s.owner_id WHERE s.status IN('paid','rejected','cancelled') ORDER BY COALESCE(s.decided_at, s.updated_at) DESC LIMIT 30");
    /* آخر دفعة بوابة لكل طلب معروض: المسؤول يشوف إن الفلوس جت من Paymob ولا محتاجة تسوية يدوية */
    const ids = queue.map(s => s.id).concat(recent.map(s => s.id));
    const pays = ids.length ? await db.q('SELECT * FROM owner_sub_payments WHERE subscription_id IN (' + ids.map(() => '?').join(',') + ') ORDER BY created_at DESC, id DESC', ids) : [];
    const payMap = new Map(); for (const r of pays) if (!payMap.has(r.subscription_id)) payMap.set(r.subscription_id, r);
    const rows = owners.map(o => {
      const a = actMap.get(o.id), c = cMap.get(o.id) || { owedCents: 0, settledCents: 0, waivedCount: 0 };
      return {
        id: o.id, name: o.name, email: o.email, phone: o.phone, status: o.status, plan: o.plan_code || 'payg',
        premiumActive: !!a, premiumEndsAt: a ? +a.ends_at : null, premiumDaysLeft: a ? Math.max(0, Math.ceil((a.ends_at - now()) / DAY)) : 0,
        owedCents: c.owedCents, owed: egp(c.owedCents), settledCents: c.settledCents, settled: egp(c.settledCents), waivedCount: c.waivedCount
      };
    });
    return {
      plans: { premium: { price: PREMIUM_PRICE, days: PREMIUM_DAYS, rate: 0 }, payg: { price: 0, days: 0, rate: Math.round(PAYG_RATE * 100) } },
      gateway: { available: !!pay.enabled, mode: pay.mode || null },
      owners: rows,
      queue: queue.map(s => Object.assign(subOut(s), { ownerId: s.owner_id, ownerName: s.owner_name, ownerEmail: s.owner_email, payment: subPayOut(payMap.get(s.id)) })),
      recent: recent.map(s => Object.assign(subOut(s), { ownerId: s.owner_id, ownerName: s.owner_name, ownerEmail: s.owner_email, payment: subPayOut(payMap.get(s.id)) })),
      totals: {
        owedCents: rows.reduce((n, r) => n + r.owedCents, 0), settledCents: rows.reduce((n, r) => n + r.settledCents, 0),
        premium: rows.filter(r => r.premiumActive).length, payg: rows.filter(r => !r.premiumActive).length, owners: rows.length
      }
    };
  }

  /* تفعيل يدوي من المسؤول: لفلوس وصلت خارج البوابة (أو البوابة مش متظبطة) */
  async function confirmSub(admin, id) {
    const out = await db.tx(t => activateIn(t, id, admin.id));
    await notifyActive(id, out);
    return { ok: true, already: !!out.already };
  }

  async function rejectSub(admin, id, reasonRaw) {
    const reason = typeof reasonRaw === 'string' ? reasonRaw.trim().slice(0, 200) : '';
    if (reason.length < 3) throw bad('اكتب سبب الرفض', 'reason');
    const s = await db.one('SELECT * FROM owner_subscriptions WHERE id=?', [id]);
    if (!s) throw new HttpError(404, 'طلب الاشتراك غير موجود');
    if (s.status !== 'awaiting' && s.status !== 'submitted') throw new HttpError(409, 'لا يمكن رفض هذا الطلب في حالته الحالية');
    await db.tx(async (t) => {
      await t.run("UPDATE owner_subscriptions SET status='rejected', reject_reason=?, decided_by=?, decided_at=?, updated_at=? WHERE id=?", [reason, admin.id, now(), now(), s.id]);
      await t.run("UPDATE owner_sub_payments SET status='cancelled', updated_at=? WHERE subscription_id=? AND status='pending'", [now(), s.id]);
      const act = await t.one("SELECT * FROM owner_subscriptions WHERE owner_id=? AND status='paid' AND ends_at>? LIMIT 1", [s.owner_id, now()]);
      if (!act) await t.run("UPDATE owner_plans SET plan_code='payg', updated_at=? WHERE user_id=?", [now(), s.owner_id]);
    });
    if (notify) {
      try {
        await notify.add({ userId: s.owner_id, type: 'plan_rejected', title: 'تم رفض طلب اشتراك Premium', body: 'السبب: ' + reason + ' — تقدر تدفع بالبطاقة تاني أو تفضل على Pay As You Go.', link: '/owner-dashboard', ref: 'plan:' + id + ':rejected' });
      } catch (e) { console.error('[الخطط] إشعار الرفض:', e && e.message); }
    }
    return { ok: true };
  }

  async function settle(body, admin) {
    const ownerId = +body.ownerId;
    if (!ownerId) throw bad('حدّد صاحب الملعب', 'ownerId');
    const period = typeof body.period === 'string' && /^\d{4}-\d{2}$/.test(body.period) ? body.period : null;
    const ids = Array.isArray(body.ids) ? body.ids.map(x => +x).filter(x => Number.isInteger(x) && x > 0) : [];
    let sql = "UPDATE owner_commissions SET status='settled', settled_at=?, settled_by=? WHERE owner_id=? AND status='owed'";
    const params = [now(), admin ? admin.id : null, ownerId];
    if (ids.length) { sql += ' AND id IN (' + ids.map(() => '?').join(',') + ')'; params.push(...ids); }
    if (period) { sql += ' AND period_key=?'; params.push(period); }
    const before = await db.one("SELECT COALESCE(SUM(amount_cents),0) cents, COUNT(*) n FROM owner_commissions WHERE owner_id=? AND status='owed'" + (period ? ' AND period_key=?' : ''), period ? [ownerId, period] : [ownerId]);
    const r = await db.run(sql, params);
    const after = await db.one("SELECT COALESCE(SUM(amount_cents),0) cents, COUNT(*) n FROM owner_commissions WHERE owner_id=? AND status='owed'" + (period ? ' AND period_key=?' : ''), period ? [ownerId, period] : [ownerId]);
    const settledCents = (+before.cents || 0) - (+after.cents || 0);
    if (r.changes && notify && settledCents > 0) {
      try {
        await notify.add({ userId: ownerId, type: 'plan_settled', title: 'تمت تسوية عمولة', body: 'تم تسجيل ' + egp(settledCents) + ' جنيه عمولة كمدفوعة للمنصة.', link: '/owner-dashboard', ref: 'plan:' + ownerId + ':settle:' + now() });
      } catch (e) { console.error('[الخطط] إشعار التسوية:', e && e.message); }
    }
    return { ok: true, changed: r.changes, settledCents };
  }

  async function adminRoute(req, res, url, user) {
    const m = req.method, p = url.pathname;
    if (p !== '/api/admin/plans' && !p.startsWith('/api/admin/plans/')) return false;
    needRole(user, 'admin');
    if (m === 'GET' && p === '/api/admin/plans') return send(res, 200, await adminState()), true;
    if (m === 'POST' && p === '/api/admin/plans/commissions/settle') {
      const body = await readBody(req, 2000);
      const out = await settle(body, user);
      return send(res, 200, Object.assign(out, { state: await adminState() })), true;
    }
    let mm;
    if (m === 'POST' && (mm = p.match(/^\/api\/admin\/plans\/subscriptions\/(SB-[A-F0-9]+)\/(confirm|reject)$/))) {
      if (mm[2] === 'confirm') { await readBody(req, 1000); return send(res, 200, Object.assign(await confirmSub(user, mm[1]), { state: await adminState() })), true; }
      const b = await readBody(req, 2000);
      return send(res, 200, Object.assign(await rejectSub(user, mm[1], b.reason), { state: await adminState() })), true;
    }
    if (m === 'GET' && (mm = p.match(/^\/api\/admin\/plans\/subscriptions\/(SB-[A-F0-9]+)\/receipt$/))) {
      const s = await db.one('SELECT * FROM owner_subscriptions WHERE id=?', [mm[1]]);
      if (!s) throw new HttpError(404, 'غير موجود');
      await sendReceipt(res, s); return true;
    }
    throw new HttpError(404, 'غير موجود');
  }

  return { route, adminRoute, accrue, state, adminState, applyGatewayTx, activateIn, PREMIUM_PRICE, PREMIUM_DAYS, PAYG_RATE };
};
