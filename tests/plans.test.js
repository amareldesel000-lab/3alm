/* ============================================================================
   اختبار خطط أصحاب الملاعب (3.4.0): Premium 500 جنيه / 90 يوم و Pay As You Go بعمولة 10%.
   ----------------------------------------------------------------------------
   بيشتغل على خادم حقيقي وقاعدة MySQL حقيقية (نفس نمط باقي اختبارات المجتمع).
   بيتحقق من:
     1. الخطة الافتراضية لصاحب ملعب جديد = Pay As You Go، وحدود الوصول للمسارات.
     2. طلب اشتراك Premium: المبلغ والمدة، والدفع بالبطاقة (Paymob) أو التفعيل اليدوي من المسؤول.
     3. إن الفترة بتبدأ وقت الدفع وبتنتهي لوحدها، والتجديد بيبدأ بعد نهاية الفترة الحالية.
     4. إن صاحب ملعب Premium مش بيتحسب عليه عمولة جوّه فترته المدفوعة (بيتسجل إعفاء).
     5. إن عمولة Pay As You Go = 10% بالظبط على الحجز المؤهل، وصفر على الملغي/غير المدفوع/اللي لسه ماجاش.
     6. إن الحساب مش بيتكرر (idempotent)، وإن المسؤول بيسوّي العمولة ويشوف المستحق.
     7. خصوصية الإيصال: صاحب الملعب بس والمسؤول.
   التشغيل: node --no-warnings tests/plans.test.js
   ========================================================================== */
const { ok, summary, client, boot, admin, player, owner } = require('./community-helpers');

const DAY = 86400000;
const pastDate = d => new Date(Date.now() - d * DAY).toISOString().slice(0, 10);
const tomorrow = () => new Date(Date.now() + DAY).toISOString().slice(0, 10);
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

(async () => {
  const env = await boot({ STORAGE_DRIVER: 'local' });   // عشان نقدر نحط إيصالًا قديمًا على القرص
  try {
    const adm = await admin(env.port);
    const A = await owner(env, 'plan-a@t.com', 'Plan Arena A');
    const B = await owner(env, 'plan-b@t.com', 'Plan Arena B');
    const P = await player(env, 'pl-plan@t.com');
    await A.c.put('/api/owner/stadiums/' + A.stadium.id + '/payment', { paymob: { on: true } });   // الملعب ده بياخد دفع إلكتروني

    /* حجز مدفوع مؤكد. الدفع بالبطاقة بيتأكد من البوابة (webhook)، والاختبار ده عن العمولة مش عن البوابة،
       فبنحط حالة الدفع مباشرة في القاعدة بنفس الشكل اللي البوابة بتسيبه. */
    async function paidBooking(ow, hour) {
      const b = await P.c.post('/api/bookings', { stadiumId: ow.stadium.id, date: tomorrow(), hour, duration: 1, name: 'Plan Player', phone: '01011112222' });
      if (b.status !== 201) throw new Error('booking failed: ' + JSON.stringify(b.body));
      const id = b.body.booking.id;
      env.db.run("UPDATE bookings SET status='confirmed', paid_at=?, hold_expires_at=NULL WHERE id=?", Date.now(), id);
      return env.db.one('SELECT * FROM bookings WHERE id=?', id);
    }
    const backdate = id => env.db.run('UPDATE bookings SET date=?, hour=? WHERE id=?', pastDate(2), 10, id);
    const commissionOf = id => env.db.one('SELECT * FROM owner_commissions WHERE booking_id=?', id);

    /* ---------- 1) الافتراضي والوصول ---------- */
    let r = await A.c.get('/api/owner/plan');
    ok('خطة صاحب الملعب الجديد Pay As You Go افتراضيًا', r.status === 200 && r.body.plan === 'payg', r.body && r.body.plan);
    ok('مفيش فترة Premium نشطة', r.body.premium && r.body.premium.active === false);
    ok('سعر Premium 500 جنيه لكل 90 يوم', r.body.plans.premium.price === 500 && r.body.plans.premium.days === 90);
    ok('عمولة Pay As You Go 10%', r.body.plans.payg.rate === 10);
    ok('مفيش عمولات قبل أي حجز', r.body.commission.owedCents === 0 && r.body.commission.rows.length === 0);
    ok('لاعب ممنوع من مسار الخطة', (await P.c.get('/api/owner/plan')).status === 403);
    ok('صاحب ملعب ممنوع من مسار المسؤول', (await A.c.get('/api/admin/plans')).status === 403);
    ok('زائر غير مسجّل مرفوض', (await client(env.port).get('/api/owner/plan')).status === 401);

    /* ---------- 2) طلب اشتراك Premium ---------- */
    r = await A.c.post('/api/owner/plan/choose', { plan: 'premium' });
    ok('اختيار Premium بيفتح طلب اشتراك', r.status === 200 && r.body.plan === 'premium' && r.body.subscription && r.body.subscription.status === 'awaiting', r.body && r.body.subscription);
    ok('مبلغ الطلب 500 جنيه ومدته 90 يوم', r.body.subscription.amount === 500 && r.body.subscription.days === 90);
    ok('خطة غير معروفة مرفوضة', (await A.c.post('/api/owner/plan/choose', { plan: 'gold' })).status === 400);
    ok('الطلب بيفتح على الدفع بالبطاقة', r.body.subscription.method === 'paymob', r.body.subscription);
    ok('الاشتراك مش مفعّل قبل الدفع', r.body.premium.active === false);
    ok('الدفع بالبطاقة مش متاح على الخادم في هذا الاختبار (503، مفيش زر ميت)', (await A.c.post('/api/owner/plan/checkout', {})).status === 503);
    ok('الطلب بيفضل محفوظًا للإدارة', (await A.c.get('/api/owner/plan')).body.subscription.status === 'awaiting');
    ok('مسارات التحويل اليدوي القديمة اتشالت', (await A.c.post('/api/owner/plan/submit', { reference: 'TRX10001' })).status === 404 && (await A.c.post('/api/owner/plan/method', { method: 'instapay' })).status === 404);

    let ad = await adm.get('/api/admin/plans');
    const subA = ad.body.queue.find(x => x.ownerEmail === 'plan-a@t.com');
    ok('طلب الاشتراك ظاهر عند المسؤول', !!subA && subA.status === 'awaiting', ad.body.queue);
    ok('المسؤول شايف خطة صاحب الملعب', (ad.body.owners.find(o => o.email === 'plan-a@t.com') || {}).plan === 'premium');
    ok('صاحب الملعب مايقدرش يأكد اشتراكه بنفسه', (await A.c.post('/api/admin/plans/subscriptions/' + subA.id + '/confirm', {})).status === 403);

    r = await adm.post('/api/admin/plans/subscriptions/' + subA.id + '/confirm', {});
    ok('تأكيد المسؤول بيفعّل الاشتراك', r.status === 200 && r.body.ok === true && r.body.already === false, r.body);
    r = await A.c.get('/api/owner/plan');
    ok('الفترة نشطة 90 يوم من لحظة التأكيد', r.body.premium.active === true && r.body.premium.daysLeft >= 89 && r.body.premium.daysLeft <= 90, r.body.premium);
    ok('بداية الفترة قريبة من وقت الدفع', Math.abs(r.body.premium.startsAt - Date.now()) < 120000);
    ok('مفيش طلب معلّق بعد التفعيل', r.body.subscription === null);

    /* ---------- 3) Premium: مفيش عمولة جوّه الفترة ---------- */
    env.db.run('UPDATE owner_subscriptions SET starts_at=?, ends_at=? WHERE owner_id=?', Date.now() - 10 * DAY, Date.now() + 80 * DAY, A.id);
    const bk1 = await paidBooking(A, 10);
    ok('الحجز المدفوع اتأكد', bk1.status === 'confirmed' && !!bk1.paid_at, bk1.status);
    backdate(bk1.id);
    r = await A.c.get('/api/owner/plan');
    const c1 = commissionOf(bk1.id);
    ok('Premium: الحجز جوّه الفترة اتسجل إعفاء مش عمولة', c1 && c1.status === 'waived' && c1.amount_cents === 0, c1);
    ok('Premium: مفيش عمولة مستحقة', r.body.commission.owedCents === 0, r.body.commission);
    ok('Premium: الإعفاء بيظهر في العدّاد', r.body.commission.waivedCount === 1);

    /* ---------- 4) الفترة بتخلص لوحدها، والعمولة ترجع ---------- */
    /* الفترة اتقفلت من 5 أيام: الحجز اللي موعده من يومين بقى بره الفترة ← عمولة 10% */
    env.db.run('UPDATE owner_subscriptions SET ends_at=? WHERE owner_id=?', Date.now() - 5 * DAY, A.id);
    r = await A.c.get('/api/owner/plan');
    ok('الفترة بتنتهي لوحدها من غير أي إجراء', r.body.premium.active === false && r.body.premium.daysLeft === 0);
    const bk2 = await paidBooking(A, 11);
    backdate(bk2.id);
    r = await A.c.get('/api/owner/plan');
    const c2 = commissionOf(bk2.id);
    ok('Pay As You Go: عمولة 10% بالظبط (150 جنيه ← 15 جنيه)', c2 && c2.status === 'owed' && c2.amount_cents === 1500 && c2.booking_price === 150, c2);
    ok('العمولة المستحقة ظاهرة في الخطة', r.body.commission.owedCents === 1500 && r.body.commission.owed === 15, r.body.commission);
    ok('عمولة الشهر الحالي بتتحسب', r.body.commission.thisPeriod.owedCents === 1500, r.body.commission.thisPeriod);

    /* ---------- 5) الحجز الملغي واللي لسه ماجاش ---------- */
    const bk3 = await paidBooking(A, 12);
    await A.c.post('/api/owner/bookings/' + bk3.id + '/cancel', { reason: 'صيانة' });
    env.db.run('UPDATE bookings SET date=?, hour=? WHERE id=?', pastDate(2), 12, bk3.id);
    await A.c.get('/api/owner/plan');
    ok('الحجز الملغي مش عليه عمولة', !commissionOf(bk3.id));

    const un = await P.c.post('/api/bookings', { stadiumId: A.stadium.id, date: tomorrow(), hour: 13, duration: 1, name: 'Plan Player', phone: '01011112222' });
    ok('حجز غير مدفوع بيفضل بانتظار الدفع', un.status === 201 && un.body.booking.status === 'pending_payment', un.body && un.body.booking && un.body.booking.status);
    env.db.run('UPDATE bookings SET date=?, hour=? WHERE id=?', pastDate(2), 13, un.body.booking.id);
    await A.c.get('/api/owner/plan');
    ok('الحجز غير المدفوع مش عليه عمولة', !commissionOf(un.body.booking.id));

    const bk5 = await paidBooking(A, 14);
    await A.c.get('/api/owner/plan');
    ok('الحجز اللي موعده لسه ماجاش مش عليه عمولة', !commissionOf(bk5.id));

    /* ---------- 6) العمولة على سعر مختلف + مفيش حساب مكرر ---------- */
    env.db.run('UPDATE stadiums SET price=? WHERE id=?', 200, A.stadium.id);
    const bk6 = await paidBooking(A, 15);
    ok('سعر الحجز الجديد 200', bk6.price === 200, bk6.price);
    backdate(bk6.id);
    r = await A.c.get('/api/owner/plan');
    const c6 = commissionOf(bk6.id);
    ok('العمولة 10% من السعر الجديد (200 ← 20 جنيه)', c6 && c6.amount_cents === 2000, c6);
    const before = env.db.one('SELECT COUNT(*) n FROM owner_commissions WHERE owner_id=?', A.id).n;
    await A.c.get('/api/owner/plan');
    await A.c.get('/api/owner/plan');
    ok('الحساب مش بيتكرر مهما اتفتح الصفحة', env.db.one('SELECT COUNT(*) n FROM owner_commissions WHERE owner_id=?', A.id).n === before);
    ok('الإجمالي المستحق 35 جنيه', (await A.c.get('/api/owner/plan')).body.commission.owedCents === 3500);

    /* ---------- 7) المسؤول بيسوّي العمولة ---------- */
    ad = await adm.get('/api/admin/plans');
    const rowA = ad.body.owners.find(o => o.email === 'plan-a@t.com');
    ok('المسؤول شايف عمولة صاحب الملعب', rowA && rowA.owedCents === 3500, rowA);
    ok('المسؤول شايف عدد الحجوزات المعفاة', rowA && rowA.waivedCount === 1, rowA && rowA.waivedCount);
    r = await adm.post('/api/admin/plans/commissions/settle', { ownerId: A.id });
    ok('تسوية العمولة', r.status === 200 && r.body.changed === 2 && r.body.settledCents === 3500, r.body);
    r = await A.c.get('/api/owner/plan');
    ok('بعد التسوية: مستحق صفر ومسوّى 35', r.body.commission.owedCents === 0 && r.body.commission.settledCents === 3500, r.body.commission);
    r = await adm.post('/api/admin/plans/commissions/settle', { ownerId: A.id });
    ok('تسوية تانية مش بتغيّر حاجة', r.body.changed === 0);

    /* ---------- 8) الإيصال القديم: خاص بصاحبه (صف تحويل يدوي من قبل 3.6.0) ---------- */
    await B.c.post('/api/owner/plan/choose', { plan: 'premium' });
    const legacySub = (await B.c.get('/api/owner/plan')).body.subscription;
    const fsx = require('fs');
    fsx.mkdirSync(env.dir + '/receipts', { recursive: true });
    fsx.writeFileSync(env.dir + '/receipts/legacyplan.png', Buffer.from(PNG, 'base64'));
    env.db.run("UPDATE owner_subscriptions SET status='submitted', method='vodafone', sender_ref='TRX20002', receipt_file='legacyplan.png', submitted_at=? WHERE id=?", Date.now(), legacySub.id);
    r = await B.c.get('/api/owner/plan');
    ok('الإيصال القديم لسه معروض لصاحبه', r.body.subscription.hasReceipt === true && r.body.subscription.reference === 'TRX20002', r.body.subscription);
    ok('إيصال صاحب ملعب تاني مش متاح', (await A.c.get('/api/owner/plan/receipt')).status === 404);
    const own = await fetch('http://localhost:' + env.port + '/api/owner/plan/receipt', { headers: { Cookie: 'sid=' + B.c.sid } });
    ok('صاحب الملعب بيفتح إيصاله', own.status === 200 && String(own.headers.get('content-type') || '').startsWith('image/'), own.status);
    ad = await adm.get('/api/admin/plans');
    const subB = ad.body.queue.find(x => x.ownerEmail === 'plan-b@t.com');
    const adminReceipt = await fetch('http://localhost:' + env.port + '/api/admin/plans/subscriptions/' + subB.id + '/receipt', { headers: { Cookie: 'sid=' + adm.sid } });
    ok('المسؤول بيفتح إيصال الاشتراك', adminReceipt.status === 200 && String(adminReceipt.headers.get('content-type') || '').startsWith('image/'), adminReceipt.status);
    ok('إيصال الاشتراك مش متاح لغير المسؤول', (await fetch('http://localhost:' + env.port + '/api/admin/plans/subscriptions/' + subB.id + '/receipt', { headers: { Cookie: 'sid=' + A.c.sid } })).status === 403);

    /* ---------- 9) رفض الطلب وإلغاؤه ---------- */
    ok('رفض بدون سبب مرفوض', (await adm.post('/api/admin/plans/subscriptions/' + subB.id + '/reject', { reason: '' })).status === 400);
    r = await adm.post('/api/admin/plans/subscriptions/' + subB.id + '/reject', { reason: 'المبلغ مش واصل' });
    ok('رفض طلب الاشتراك', r.status === 200);
    r = await B.c.get('/api/owner/plan');
    ok('الرفض بيرجّع الخطة لـ Pay As You Go', r.body.plan === 'payg', r.body.plan);
    ok('صاحب الملعب شايف سبب الرفض', r.body.lastSubscription && r.body.lastSubscription.status === 'rejected' && r.body.lastSubscription.rejectReason === 'المبلغ مش واصل', r.body.lastSubscription);
    ok('مفيش فترة Premium بعد الرفض', r.body.premium.active === false);
    await B.c.post('/api/owner/plan/choose', { plan: 'premium' });
    r = await B.c.post('/api/owner/plan/cancel', {});
    ok('إلغاء الطلب بيرجّع الخطة Pay As You Go', r.status === 200 && r.body.plan === 'payg' && r.body.subscription === null);

    /* ---------- 10) التجديد بيبدأ بعد نهاية الفترة الحالية ---------- */
    async function buyPremium(ow) {
      const st = (await ow.c.post('/api/owner/plan/choose', { plan: 'premium' })).body;
      const c = await adm.post('/api/admin/plans/subscriptions/' + st.subscription.id + '/confirm', {});
      return c.status === 200 ? st.subscription.id : null;
    }
    ok('اشتراك أول', (await buyPremium(A)) !== null);
    const firstEnd = (await A.c.get('/api/owner/plan')).body.premium.endsAt;
    ok('اشتراك تجديد', (await buyPremium(A)) !== null);
    r = await A.c.get('/api/owner/plan');
    ok('التجديد بيبدأ بعد نهاية الفترة الحالية (مفيش أيام بتضيع)', r.body.premium.endsAt === firstEnd + 90 * DAY, { ends: r.body.premium.endsAt, want: firstEnd + 90 * DAY });
    ok('الفترة النشطة بعد التجديد 180 يوم', r.body.premium.daysLeft > 179 && r.body.premium.daysLeft <= 180, r.body.premium.daysLeft);

    /* ---------- 11) حالة البوابة (مفيش أرقام تحويل ولا إيصالات جديدة) ---------- */
    r = await A.c.get('/api/owner/plan');
    ok('صاحب الملعب شايف إن الدفع بالبطاقة مش متاح على الخادم', r.body.payment && r.body.payment.available === false && r.body.payment.amount === 500, r.body.payment);
    ad = await adm.get('/api/admin/plans');
    ok('المسؤول شايف حالة البوابة', ad.body.gateway && ad.body.gateway.available === false);
    ok('إعدادات أرقام المنصة اتشالت', (await adm.put('/api/admin/plans/settings', { instapay: 'x@instapay' })).status === 404);
    ok('صاحب الملعب مايقدرش يعدّل أي حاجة إدارية', (await A.c.put('/api/admin/plans/settings', { instapay: 'x@instapay' })).status === 403);

    /* ---------- 12) فصل الحسابات ---------- */
    r = await B.c.get('/api/owner/plan');
    ok('عمولات كل صاحب ملعب منفصلة', r.body.commission.owedCents === 0 && r.body.commission.rows.length === 0, r.body.commission);
  } finally {
    await env.stop();
  }
  summary();
})().catch(e => { console.error('ERR', e); process.exit(1); });
