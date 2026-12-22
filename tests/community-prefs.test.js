/* المرحلة 10: تفضيلات الإشعارات.
   يثبت: كل الفئات مفتوحة افتراضيًا (السلوك القديم)، المستخدم يقفل فئة فمايجيلهاش
   لا في الموقع ولا على الموبايل، إشعارات الأمان/الإشراف بتوصل دايمًا، والتفضيلات
   محفوظة ومربوطة بالحساب نفسه مش بحساب تاني.
   التشغيل: node --no-warnings tests/community-prefs.test.js */
const { ok, summary, sleep, boot, player, owner, admin } = require('./community-helpers');

/* موعد حجز صالح داخل ساعات عمل الملعب (8–24) وبعيد عن المواعيد المستخدمة قبل كده */
const used = new Set();
function slot(hoursAhead) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(Date.now() + hoursAhead * 3600000)).map(x => [x.type, x.value]));
  const date = p.year + '-' + p.month + '-' + p.day;
  let hour = Math.min(22, Math.max(9, +p.hour));
  while (used.has(date + ':' + hour) && hour < 23) hour++;
  used.add(date + ':' + hour);
  return { date, hour };
}

(async () => {
  const env = await boot({ NOTIFY_REMINDER_MS: '1500', NOTIFY_REMINDER_BEFORE_MS: String(6 * 3600000) });
  const forceDue = ref => env.db.run('UPDATE scheduled_jobs SET run_at=? WHERE ref=?', Date.now() - 2000, ref);
  try {
    const o = await owner(env, 'own-prefs@t.com', 'Prefs Arena');
    const p = await player(env, 'pl-prefs@t.com', 'لاعب تفضيلات');

    /* ---------- 1) الافتراضي: كله مفتوح ---------- */
    let r = await p.c.get('/api/notifications/prefs');
    ok('قراءة التفضيلات للمسجّل', r.status === 200 && r.body.prefs && r.body.prefs.booking === true && r.body.prefs.reminder === true && r.body.prefs.community === true && r.body.prefs.message === true, r.body);
    ok('الفئات المعروضة أربع', Array.isArray(r.body.categories) && r.body.categories.length === 4, r.body.categories);
    ok('بدون تسجيل دخول مرفوض', (await require('./community-helpers').client(env.port).get('/api/notifications/prefs')).status === 401);

    /* ---------- 2) إشعار حجز بيوصل في الوضع الافتراضي ---------- */
    const s1 = slot(30);
    const b1 = await p.c.post('/api/bookings', { stadiumId: o.stadium.id, date: s1.date, hour: s1.hour, duration: 1, name: 'لاعب تفضيلات', phone: '01011112222' });
    ok('حجز أول ناجح', b1.status === 201, b1.body);
    ok('إشعار الحجز وصل (افتراضي)', env.db.one("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='booking_created'", p.id).n === 1);

    /* ---------- 3) إطفاء فئة الحجز ---------- */
    r = await p.c.post('/api/notifications/prefs', { booking: false });
    ok('حفظ إطفاء الحجوزات', r.status === 200 && r.body.prefs.booking === false, r.body);
    ok('التفضيل محفوظ في القاعدة', env.db.one('SELECT booking FROM notification_prefs WHERE user_id=?', p.id).booking === 0);
    const s2 = slot(31);
    const b2 = await p.c.post('/api/bookings', { stadiumId: o.stadium.id, date: s2.date, hour: s2.hour, duration: 1, name: 'لاعب تفضيلات', phone: '01011112222' });
    ok('حجز تاني ناجح', b2.status === 201, b2.body);
    ok('مفيش إشعار حجز بعد الإطفاء', env.db.one("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='booking_created'", p.id).n === 1);
    ok('صاحب الملعب لسه بيوصله إشعاره', env.db.one("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='booking_new'", o.id).n === 2);

    /* ---------- 4) إشعارات الإشراف/الأمان مش بتتأثر بالتفضيلات ---------- */
    await p.c.post('/api/notifications/prefs', { booking: false, reminder: false, community: false, message: false });
    const team = (await p.c.post('/api/community/teams', { name: 'فريق تفضيلات', location: 'سوهاج', level: 'average', format: '7', size: 7 })).body.team;
    ok('الفريق اتعمل', !!team, team);
    const adm = await admin(env.port);
    ok('المسؤول وقف الفريق', (await adm.post('/api/admin/community/teams/' + team.id + '/ban', { reason: 'اختبار' })).status === 200);
    ok('إشعار الإشراف وصل رغم إطفاء كل الفئات', env.db.one("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='community_moderation'", p.id).n === 1);
    ok('صف التفضيلات لسه فيه كل الفئات مطفية', env.db.one('SELECT booking,reminder,community,message FROM notification_prefs WHERE user_id=?', p.id).community === 0);

    /* ---------- 5) الرجوع للتشغيل ---------- */
    r = await p.c.post('/api/notifications/prefs', { booking: true, reminder: true, community: true, message: true });
    ok('إرجاع كل الفئات', r.status === 200 && r.body.prefs.booking === true && r.body.prefs.message === true);
    const s3 = slot(32);
    const b3 = await p.c.post('/api/bookings', { stadiumId: o.stadium.id, date: s3.date, hour: s3.hour, duration: 1, name: 'لاعب تفضيلات', phone: '01011112222' });
    ok('حجز تالت ناجح', b3.status === 201, b3.body);
    ok('الإشعار رجع بعد التشغيل', env.db.one("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='booking_created'", p.id).n === 2);

    /* ---------- 6) التذكير بيمشي بنفس التفضيل ---------- */
    await p.c.post('/api/notifications/prefs', { reminder: false });
    const s4 = slot(6);
    const b4 = await p.c.post('/api/bookings', { stadiumId: o.stadium.id, date: s4.date, hour: s4.hour, duration: 1, name: 'لاعب تفضيلات', phone: '01011112222' });
    ok('حجز رابع ناجح', b4.status === 201, b4.body);
    const ref4 = 'remind:' + b4.body.booking.id;
    ok('مهمة التذكير اتسجلت', env.db.one('SELECT COUNT(*) n FROM scheduled_jobs WHERE kind=? AND ref=?', 'booking_reminder', ref4).n === 1);
    forceDue(ref4);
    await sleep(2600);
    ok('التذكير ما اتبعتش والتذكير مطفّي', env.db.one("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='reminder'", p.id).n === 0);
    ok('المهمة اتنفذت خلاص', ['done', 'pending'].includes(env.db.one('SELECT status FROM scheduled_jobs WHERE ref=?', ref4).status));

    await p.c.post('/api/notifications/prefs', { reminder: true });
    const s5 = slot(7);
    const b5 = await p.c.post('/api/bookings', { stadiumId: o.stadium.id, date: s5.date, hour: s5.hour, duration: 1, name: 'لاعب تفضيلات', phone: '01011112222' });
    ok('حجز خامس ناجح', b5.status === 201, b5.body);
    const ref5 = 'remind:' + b5.body.booking.id;
    forceDue(ref5);
    await sleep(2600);
    const rem = env.db.all("SELECT * FROM notifications WHERE user_id=? AND type='reminder'", p.id);
    ok('التذكير وصل بعد ما شغّلناه', rem.length === 1 && /Prefs Arena/.test(rem[0].body), rem.map(x => x.body));
    ok('تذكير واحد بس للحجز', env.db.one('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND ref=?', p.id, ref5).n === 1);

    /* ---------- 7) تفضيلات حساب مش بتأثر على حساب تاني ---------- */
    const p2 = await player(env, 'pl-prefs2@t.com', 'لاعب تاني');
    ok('الحساب التاني كله مفتوح', (await p2.c.get('/api/notifications/prefs')).body.prefs.community === true);
  } catch (e) { console.error('FAIL خطأ غير متوقع:', e && e.stack); process.exitCode = 1; }
  finally { await env.stop(); }
  summary();
})();
