/* المرحلة 10: إحصائيات صاحب الملعب (الإيرادات والحجوزات والإشغال).
   الإيراد بيتحسب على تاريخ اللعب داخل الفترة، والحجوزات القادمة ليها رقم منفصل.
   يثبت: الأرقام من ملاعب المالك بس، المؤكد بس بيدخل الإيراد، الملغي بيتعد لوحده،
   نسبة الإشغال على ساعات العمل، السلسلة اليومية كاملة، وكل مالك معزول عن غيره.
   التشغيل: node --no-warnings tests/owner-stats.test.js */
const { ok, summary, boot, player, owner, client } = require('./community-helpers');

const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

(async () => {
  const env = await boot();
  try {
    const o = await owner(env, 'own-st@t.com', 'Stats Arena');
    const o2 = await owner(env, 'own-st2@t.com', 'Stats Arena 2');
    const p = await player(env, 'pl-st@t.com', 'لاعب إحصائيات');
    const p2 = await player(env, 'pl-st2@t.com', 'لاعب تاني');

    const mk = async (c, stadium, date, hour, duration) => (await c.post('/api/bookings', { stadiumId: stadium.id, date, hour, duration: duration || 1, name: 'لاعب', phone: '01011112222' })).body.booking;
    const back = (b, n, hour) => env.db.run('UPDATE bookings SET date=?, hour=? WHERE id=?', day(n), hour, b.id);

    /* ماضي الفترة: 150 + 300 + 150 مؤكدة، وواحد ملغي، وواحد برّه الفترة */
    const b1 = await mk(p.c, o.stadium, day(1), 18, 1); back(b1, -1, 18);
    const b2 = await mk(p.c, o.stadium, day(2), 19, 2); back(b2, -2, 19);
    const b3 = await mk(p2.c, o.stadium, day(3), 20, 1); back(b3, -3, 20);
    const b4 = await mk(p2.c, o.stadium, day(4), 21, 1);
    const cancel4 = await p2.c.post('/api/bookings/' + b4.id + '/cancel');   // الإلغاء قبل ما نرجّع التاريخ للماضي
    ok('الحجز الرابع اتلغى', cancel4.status === 200, cancel4.body);
    back(b4, -1, 21);
    const bOld = await mk(p.c, o.stadium, day(5), 22, 1); back(bOld, -40, 22);

    /* قادم: واحد على ملعب o وواحد على ملعب مالك تاني */
    await mk(p.c, o.stadium, day(6), 18, 1);
    await mk(p.c, o2.stadium, day(1), 18, 1);

    let r = await o.c.get('/api/owner/stats?days=30');
    ok('الإحصائيات متاحة لصاحب الملعب', r.status === 200, r.body);
    ok('الإيراد = مجموع المؤكدة في الفترة (150+300+150)', r.body.totals.revenue === 600, r.body.totals);
    ok('عدد الحجوزات المؤكدة 3', r.body.totals.bookings === 3, r.body.totals.bookings);
    ok('الحجوزات الملغية 1', r.body.totals.cancelled === 1, r.body.totals.cancelled);
    ok('متوسط الحجز 200', r.body.totals.avgTicket === 200, r.body.totals.avgTicket);
    ok('الحجوزات القادمة 1 وقيمتها 150', r.body.totals.upcoming === 1 && r.body.totals.upcomingRevenue === 150, r.body.totals);
    ok('ساعات الحجز = 4', r.body.occupancy.bookedHours === 4, r.body.occupancy);
    ok('الساعات المتاحة = 16 × 30 يوم', r.body.occupancy.availableHours === 480, r.body.occupancy.availableHours);
    ok('نسبة الإشغال محسوبة', r.body.occupancy.pct === 0.8, r.body.occupancy.pct);
    ok('السلسلة اليومية 30 يوم', r.body.daily.length === 30, r.body.daily.length);
    ok('إجمالي السلسلة = إجمالي الإيراد', r.body.daily.reduce((n, x) => n + x.revenue, 0) === 600);
    ok('يوم أمس فيه حجز مؤكد واحد', (r.body.daily.find(x => x.date === day(-1)) || {}).bookings === 1, r.body.daily.find(x => x.date === day(-1)));
    ok('الحجز برّه الفترة مش محسوب', !r.body.daily.some(x => x.date === day(-40)));
    ok('ملعب واحد في التقسيم بـ3 حجوزات', r.body.byStadium.length === 1 && r.body.byStadium[0].bookings === 3, r.body.byStadium);
    ok('أكتر ساعة حجزًا موجودة', r.body.topHours.length > 0 && typeof r.body.topHours[0].hour === 'number', r.body.topHours);
    ok('التقييمات صفر لسه', r.body.reviews.count === 0 && r.body.reviews.avg === 0, r.body.reviews);

    /* فترات غير صالحة أو متطرفة */
    r = await o.c.get('/api/owner/stats?days=1');
    ok('أقل مدة 7 أيام', r.body.days === 7 && r.body.daily.length === 7, r.body.days);
    r = await o.c.get('/api/owner/stats?days=999');
    ok('أقصى مدة 180 يوم', r.body.days === 180, r.body.days);
    r = await o.c.get('/api/owner/stats?days=abc');
    ok('مدة غير صالحة → 30 يوم', r.body.days === 30, r.body.days);
    r = await o.c.get('/api/owner/stats?days=7');
    ok('فترة 7 أيام بتشمل الإيراد القريب', r.body.totals.revenue === 600, r.body.totals.revenue);

    /* العزل بين المالكين */
    r = await o2.c.get('/api/owner/stats?days=30');
    ok('مالك تاني بيشوف حجوزات ملاعبه بس', r.body.totals.revenue === 0 && r.body.totals.upcoming === 1 && r.body.byStadium.length === 1, r.body.totals);
    ok('اللاعب ممنوع من إحصائيات المالكين', (await p.c.get('/api/owner/stats')).status === 403);
    ok('بدون تسجيل دخول ممنوع', (await client(env.port).get('/api/owner/stats')).status === 401);

    /* ملعب بلا حجوزات */
    const o3 = await owner(env, 'own-st3@t.com', 'Empty Arena');
    r = await o3.c.get('/api/owner/stats');
    ok('مالك جديد: أصفار بدون أخطاء', r.status === 200 && r.body.totals.revenue === 0 && r.body.occupancy.pct === 0 && r.body.byStadium.length === 1, r.body.totals);

    /* الإحصائيات بتشمل تقييمات الملاعب */
    const pb = await mk(p.c, o.stadium, day(1), 23, 1); back(pb, -5, 23);
    await p.c.post('/api/stadiums/' + o.stadium.id + '/reviews', { bookingId: pb.id, rating: 4, comment: 'حلو' });
    r = await o.c.get('/api/owner/stats?days=30');
    ok('متوسط التقييم ظاهر في الإحصائيات', r.body.reviews.count === 1 && r.body.reviews.avg === 4, r.body.reviews);
    ok('تقييم الملعب ظاهر في التقسيم', r.body.byStadium[0].reviews.count === 1 && r.body.byStadium[0].reviews.avg === 4, r.body.byStadium[0].reviews);
  } catch (e) { console.error('FAIL خطأ غير متوقع:', e && e.stack); process.exitCode = 1; }
  finally { await env.stop(); }
  summary();
})();
