/* المرحلة 2: صلاحيات المجتمع وملف اللاعب.
   يثبت: منع غير المسجل ومنع حساب صاحب الملعب، حفظ الملف والتحقق من حقوله،
   الفلاتر (مركز/مستوى/صيغة/منطقة/يوم/اسم)، إخفاء الملف، استبعاد المحظور،
   إن مفيش بريد ولا تليفون في أي استجابة لغيره، ورفع الصورة.
   التشغيل: node --no-warnings tests/community-players.test.js */
const { ok, summary, dbApi, client, boot, admin, player } = require('./community-helpers');

(async () => {
  const env = await boot();
  try {
    /* ---------- 1) منع غير المسجل ---------- */
    const anon = client(env.port);
    ok('زائر: /community/me بيرجع 401', (await anon.get('/api/community/me')).status === 401);
    ok('زائر: قائمة اللاعبين 401', (await anon.get('/api/community/players')).status === 401);

    /* ---------- 2) حساب صاحب ملعب ممنوع ---------- */
    const adm = await admin(env.port);
    const code = (await adm.post('/api/admin/codes', { label: 'owner for community test', days: 7 })).body.code;
    const own = client(env.port);
    const reg = await own.post('/api/owner/register', { name: 'Owner C', phone: '01012345678', email: 'ownc@t.com', password: 'Passw0rdX', code, stadiumName: 'Arena C', address: 'Sohag' });
    ok('تسجيل صاحب ملعب للمقارنة', reg.status === 201, reg.body && reg.body.error);
    ok('صاحب الملعب: 403 على ملف المجتمع', (await own.get('/api/community/me')).status === 403);
    ok('صاحب الملعب: 403 على قائمة اللاعبين', (await own.get('/api/community/players')).status === 403);

    /* ---------- 3) لاعب جديد: ملف افتراضي ---------- */
    const a = await player(env, 'pl1@t.com', 'أحمد');
    const b = await player(env, 'pl2@t.com', 'باسم');
    const c = await player(env, 'pl3@t.com', 'كريم');
    let me = (await a.c.get('/api/community/me')).body.player;
    ok('ملف افتراضي من بيانات الحساب', me.name === 'أحمد' && me.level === 'average' && me.format === '7' && me.daysMask === 127, me);
    ok('ملف اللاعب فيه معرّفه', me.userId === a.id);
    ok('ملف اللاعب مافيهوش بريد ولا تليفون', me.email === undefined && me.phone === undefined, Object.keys(me));
    ok('/api/me فيه عدّاد المجتمع', (await a.c.get('/api/me')).body.user.communityUnread === 0);

    /* ---------- 4) حفظ الملف ---------- */
    let r = await a.c.put('/api/community/me', { position: 'mid', level: 'strong', format: '11', location: 'سوهاج', daysMask: 0b0011111, hourFrom: 18, hourTo: 23, bio: 'لاعب وسط', looking: true });
    ok('حفظ الملف', r.status === 200 && r.body.player.position === 'mid' && r.body.player.level === 'strong', r.body && r.body.error);
    ok('الملف اتحفظ في القاعدة', env.db.one('SELECT COUNT(*) n FROM players WHERE user_id=?', a.id).n === 1);
    ok('«بدور على فريق» اتحفظ', r.body.player.looking === true);
    r = await a.c.put('/api/community/me', { location: 'أسيوط' });
    ok('تعديل جزئي مايمسحش الباقي', r.body.player.location === 'أسيوط' && r.body.player.position === 'mid');

    /* ---------- 5) التحقق من الحقول ---------- */
    const badCases = [
      [{ position: 'striker' }, 'position'],
      [{ level: 'pro' }, 'level'],
      [{ format: '9' }, 'format'],
      [{ daysMask: 200 }, 'daysMask'],
      [{ hourFrom: 22, hourTo: 20 }, 'hourFrom'],
      [{ bio: 'x'.repeat(601) }, 'bio'],
      [{ visibility: 'secret' }, 'visibility']
    ];
    for (const [body, field] of badCases) {
      const res = await a.c.put('/api/community/me', body);
      ok('رفض قيمة غلط: ' + JSON.stringify(body).slice(0, 40), res.status === 400 && res.body.field === field, { status: res.status, body: res.body });
    }

    /* ---------- 6) الفلاتر ---------- */
    await b.c.put('/api/community/me', { position: 'fwd', level: 'beginner', format: '7', location: 'سوهاج', daysMask: 0b1000000, hourFrom: 20, hourTo: 23 });
    await c.c.put('/api/community/me', { position: 'gk', level: 'average', format: '5', location: 'قنا', daysMask: 0b0000001, hourFrom: 16, hourTo: 19 });

    const list = async (q) => (await a.c.get('/api/community/players' + q)).body;
    ok('القائمة فيها كل اللاعبين', (await list('')).total >= 3);
    ok('فلتر المركز', (await list('?position=fwd')).players.every(x => x.position === 'fwd') && (await list('?position=fwd')).players.some(x => x.userId === b.id));
    ok('فلتر المستوى', (await list('?level=beginner')).players.some(x => x.userId === b.id) && !(await list('?level=beginner')).players.some(x => x.userId === a.id));
    ok('فلتر الصيغة', (await list('?format=5')).players.some(x => x.userId === c.id) && !(await list('?format=5')).players.some(x => x.userId === b.id));
    ok('فلتر المنطقة', (await list('?area=قنا')).players.some(x => x.userId === c.id) && !(await list('?area=قنا')).players.some(x => x.userId === b.id));
    ok('فلتر اليوم (الجمعة = 6)', (await list('?day=6')).players.some(x => x.userId === b.id) && !(await list('?day=6')).players.some(x => x.userId === c.id));
    ok('فلتر الاسم', (await list('?q=باسم')).players.length === 1 && (await list('?q=باسم')).players[0].userId === b.id);
    ok('فلاتر مجتمعة', (await list('?position=fwd&level=beginner&format=7&area=سوهاج&day=6')).players.length === 1);
    ok('ترقيم الصفحات', (await list('?limit=1')).players.length === 1 && (await list('?limit=1')).total >= 3);

    /* ---------- 7) ملف لاعب واحد ---------- */
    const one = await a.c.get('/api/community/players/' + b.id);
    ok('ملف لاعب تاني متاح', one.status === 200 && one.body.player.name === 'باسم');
    ok('ملف لاعب تاني بدون بريد وتليفون', one.body.player.email === undefined && one.body.player.phone === undefined);
    ok('ملف لاعب مش موجود 404', (await a.c.get('/api/community/players/999999')).status === 404);
    const ownerId = env.db.one("SELECT id FROM users WHERE email='ownc@t.com'").id;
    ok('حساب صاحب ملعب مش لاعب: 404', (await a.c.get('/api/community/players/' + ownerId)).status === 404);

    /* ---------- 8) الإخفاء ---------- */
    await c.c.put('/api/community/me', { visibility: 'hidden' });
    ok('الملف المخفي مش في القائمة', !(await list('')).players.some(x => x.userId === c.id));
    ok('الملف المخفي 404 لغيره', (await a.c.get('/api/community/players/' + c.id)).status === 404);
    ok('الملف المخفي متاح لصاحبه', (await c.c.get('/api/community/me')).body.player.userId === c.id);
    await c.c.put('/api/community/me', { visibility: 'public' });

    /* ---------- 9) الحظر ---------- */
    env.db.exec(`INSERT INTO user_blocks(blocker_id,blocked_id,created_at) VALUES(${a.id},${b.id},${Date.now()})`);
    ok('المحظور مش في القائمة', !(await list('')).players.some(x => x.userId === b.id));
    ok('المحظور: ملفه 404', (await a.c.get('/api/community/players/' + b.id)).status === 404);

    /* ---------- 10) الصورة ---------- */
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    r = await a.c.post('/api/community/me/photo', { dataUrl: 'data:image/png;base64,' + png });
    ok('رفع صورة اللاعب', r.status === 201 && /^uploads\/[a-f0-9]+\.png$/.test(r.body.player.avatar || ''), r.body && r.body.error);
    const img = await fetch('http://localhost:' + env.port + '/' + r.body.player.avatar);
    ok('الصورة بتتقدم من /uploads', img.status === 200 && (img.headers.get('content-type') || '').includes('image/png'));
    ok('صورة غير صالحة مرفوضة', (await a.c.post('/api/community/me/photo', { dataUrl: 'data:image/gif;base64,R0lGOD' })).status === 400);
    ok('صورة كبيرة مرفوضة', (await a.c.post('/api/community/me/photo', { dataUrl: 'data:image/png;base64,' + Buffer.alloc(1900000, 1).toString('base64') })).status === 400);

    /* ---------- 11) الحساب موقوف ---------- */
    await adm.post('/api/admin/users/' + c.id + '/suspend', {});
    ok('الحساب الموقوف مرفوض', (await c.c.get('/api/community/me')).status === 401);
    ok('الحساب الموقوف مش في القائمة', !(await list('')).players.some(x => x.userId === c.id));
  } finally { await env.stop(); }
  summary();
})().catch(e => { console.error('ERR', e); process.exit(1); });
