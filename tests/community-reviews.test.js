/* المرحلة 10: تقييمات الملاعب.
   يثبت: التقييم بعد حجز مؤكد انتهى موعده بس، مرة واحدة لكل حجز، المتوسط والتوزيع
   بيتحسبوا صح، الإخفاء الإشرافي بيشيله من العرض العام، وصاحب الملعب بيشوف تقييمات
   ملاعبه هو بس.
   التشغيل: node --no-warnings tests/community-reviews.test.js */
const { ok, summary, boot, player, owner, admin, client } = require('./community-helpers');

const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

(async () => {
  const env = await boot();
  try {
    const o = await owner(env, 'own-rv@t.com', 'Reviews Arena');
    const o2 = await owner(env, 'own-rv2@t.com', 'Other Arena');
    const p = await player(env, 'pl-rv@t.com', 'أحمد محمد');
    const p2 = await player(env, 'pl-rv2@t.com', 'محمود علي');

    const book = async (c, date, hour) => (await c.post('/api/bookings', { stadiumId: o.stadium.id, date, hour, duration: 1, name: 'لاعب', phone: '01011112222' })).body.booking;
    const past = async (c, date, hour) => { const b = await book(c, date, hour); env.db.run('UPDATE bookings SET date=?, hour=? WHERE id=?', day(-3), 18, b.id); return b; };

    /* ---------- 1) من غير حجز ---------- */
    ok('تقييم من غير تسجيل دخول مرفوض', (await client(env.port).post('/api/stadiums/' + o.stadium.id + '/reviews', { bookingId: 'BK-XXXXXXXX', rating: 5 })).status === 401);
    let r = await p.c.post('/api/stadiums/' + o.stadium.id + '/reviews', { rating: 5, comment: 'حلو' });
    ok('تقييم بدون حجز مرفوض', r.status === 400 && r.body.field === 'bookingId', r.body);
    r = await p.c.post('/api/stadiums/' + o.stadium.id + '/reviews', { bookingId: 'BK-NOPE1234', rating: 5 });
    ok('حجز مش موجود مرفوض', r.status === 404, r.body);

    /* ---------- 2) حجز مستقبلي ---------- */
    const fut = await book(p.c, day(3), 19);
    r = await p.c.post('/api/stadiums/' + o.stadium.id + '/reviews', { bookingId: fut.id, rating: 4 });
    ok('تقييم حجز لسه ماجاش مرفوض', r.status === 409, r.body);

    /* ---------- 3) حجز لاعب تاني ---------- */
    const other = await past(p2.c, day(2), 20);
    r = await p.c.post('/api/stadiums/' + o.stadium.id + '/reviews', { bookingId: other.id, rating: 5 });
    ok('تقييم حجز لاعب تاني مرفوض', r.status === 404, r.body);

    /* ---------- 4) قيم غير صالحة ---------- */
    const mine = await past(p.c, day(2), 21);
    for (const bad of [0, 6, 3.5, 'x']) {
      r = await p.c.post('/api/stadiums/' + o.stadium.id + '/reviews', { bookingId: mine.id, rating: bad });
      ok('تقييم غير صالح مرفوض (' + bad + ')', r.status === 400, r.body);
    }

    /* ---------- 5) تقييم صحيح ---------- */
    r = await p.c.post('/api/stadiums/' + o.stadium.id + '/reviews', { bookingId: mine.id, rating: 5, comment: 'أرضية ممتازة <script>alert(1)</script> والنور كويس' });
    ok('التقييم اتسجل', r.status === 201 && r.body.summary.count === 1 && r.body.summary.avg === 5, r.body);
    ok('التقييم اتخزن مربوط بالحجز', env.db.one('SELECT booking_id,rating FROM stadium_reviews WHERE stadium_id=?', o.stadium.id).booking_id === mine.id);
    ok('الوسوم اتشالت من التعليق', !/<script/i.test(env.db.one('SELECT comment FROM stadium_reviews WHERE booking_id=?', mine.id).comment));
    r = await p.c.post('/api/stadiums/' + o.stadium.id + '/reviews', { bookingId: mine.id, rating: 3 });
    ok('تقييم تاني لنفس الحجز مرفوض', r.status === 409, r.body);

    /* ---------- 6) القراءة العامة ---------- */
    const mine2 = await past(p2.c, day(2), 22);
    await p2.c.post('/api/stadiums/' + o.stadium.id + '/reviews', { bookingId: mine2.id, rating: 3, comment: 'متوسطة' });
    const pub = await client(env.port).get('/api/stadiums/' + o.stadium.id + '/reviews');
    ok('القراءة العامة شغالة بدون تسجيل دخول', pub.status === 200 && pub.body.reviews.length === 2, pub.body && pub.body.reviews && pub.body.reviews.length);
    ok('المتوسط = 4', pub.body.summary.avg === 4 && pub.body.summary.count === 2, pub.body.summary);
    ok('التوزيع صح', pub.body.summary.dist['5'] === 1 && pub.body.summary.dist['3'] === 1, pub.body.summary.dist);
    ok('الاسم الأول بس بيظهر', pub.body.reviews.every(x => !x.name.includes(' ')), pub.body.reviews.map(x => x.name));
    ok('مفيش بيانات تواصل في الرد', !JSON.stringify(pub.body).match(/@t\.com|0101/));
    ok('ملعب غير موجود 404', (await client(env.port).get('/api/stadiums/sdoesnotexist/reviews')).status === 404);

    /* ---------- 7) صاحب الملعب ---------- */
    r = await o.c.get('/api/owner/reviews');
    ok('صاحب الملعب بيشوف تقييمات ملاعبه', r.status === 200 && r.body.total === 2 && r.body.avg === 4, r.body && r.body.avg);
    ok('التقييمات مربوطة بالملعب الصح', r.body.stadiums.length === 1 && r.body.stadiums[0].stadiumName === 'Reviews Arena');
    ok('اللاعب ممنوع من مسار صاحب الملعب', (await p.c.get('/api/owner/reviews')).status === 403);
    const r2 = await o2.c.get('/api/owner/reviews');
    ok('صاحب ملعب تاني مابيشوفش تقييمات غير ملاعبه', r2.status === 200 && r2.body.total === 0, r2.body && r2.body.total);

    /* ---------- 8) الإخفاء الإشرافي ---------- */
    const rid = env.db.one('SELECT id FROM stadium_reviews WHERE booking_id=?', mine.id).id;
    ok('اللاعب ممنوع من الإخفاء', (await p.c.post('/api/admin/reviews/' + rid + '/hide')).status === 403);
    const adm = await admin(env.port);
    ok('المسؤول أخفى التقييم', (await adm.post('/api/admin/reviews/' + rid + '/hide')).status === 200);
    const pub2 = await client(env.port).get('/api/stadiums/' + o.stadium.id + '/reviews');
    ok('المخفي مش في العرض العام', pub2.body.reviews.length === 1 && pub2.body.summary.count === 1 && pub2.body.summary.avg === 3, pub2.body.summary);
    const own2 = await o.c.get('/api/owner/reviews');
    ok('صاحب الملعب لسه شايفه ومعلّم مخفي', own2.body.stadiums[0].reviews.some(x => x.id === rid && x.hidden === true));
    ok('الإجراء اتسجل في سجل النشاط', env.db.one("SELECT COUNT(*) n FROM activity_log WHERE action='review.hide' AND target_id=?", o.stadium.id).n === 1);
    ok('المسؤول رجّع التقييم', (await adm.post('/api/admin/reviews/' + rid + '/unhide')).status === 200);
    ok('رجع للعرض العام', (await client(env.port).get('/api/stadiums/' + o.stadium.id + '/reviews')).body.summary.count === 2);
  } catch (e) { console.error('FAIL خطأ غير متوقع:', e && e.stack); process.exitCode = 1; }
  finally { await env.stop(); }
  summary();
})();
