/* المرحلة 10: إشراف الإدارة — الفرق واللاعبين، البلاغات، إحصائيات المنصة، وسجل النشاط.
   يثبت: المسؤول بس، إيقاف فريق بيمنعه فعلاً من التحديات، إخفاء لاعب بيشيله من البحث،
   قرار البلاغ بيتسجل في السجل، والإحصائيات بتعد صح.
   التشغيل: node --no-warnings tests/admin-community.test.js */
const { ok, summary, boot, player, owner, admin, client } = require('./community-helpers');

const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

(async () => {
  const env = await boot();
  try {
    const adm = await admin(env.port);
    const o = await owner(env, 'own-adm@t.com', 'Admin Arena');
    const a = await player(env, 'pa@t.com', 'كابتن أ');
    const b = await player(env, 'pb@t.com', 'كابتن ب');
    const tA = (await a.c.post('/api/community/teams', { name: 'Adm Team A', location: 'سوهاج', level: 'average', format: '7', size: 7 })).body.team;
    const tB = (await b.c.post('/api/community/teams', { name: 'Adm Team B', location: 'قنا', level: 'strong', format: '7', size: 7 })).body.team;
    await a.c.put('/api/community/me', { position: 'mid', level: 'average', format: '7', location: 'سوهاج', daysMask: 127, hourFrom: 16, hourTo: 23, bio: 'لاعب وسط', visibility: 'public' });

    /* ---------- 1) الصلاحيات ---------- */
    for (const [who, c] of [['لاعب', a.c], ['صاحب ملعب', o.c]]) {
      ok('غير المسؤول ممنوع من إشراف الفرق (' + who + ')', (await c.get('/api/admin/community/teams')).status === 403);
      ok('غير المسؤول ممنوع من سجل النشاط (' + who + ')', (await c.get('/api/admin/activity')).status === 403);
      ok('غير المسؤول ممنوع من إيقاف فريق (' + who + ')', (await c.post('/api/admin/community/teams/' + tB.id + '/ban')).status === 403);
    }
    ok('بدون تسجيل دخول ممنوع', (await client(env.port).get('/api/admin/community/stats')).status === 401);

    /* ---------- 2) قوائم الفرق والبحث ---------- */
    let r = await adm.get('/api/admin/community/teams?limit=10');
    ok('قائمة الفرق للمسؤول', r.status === 200 && r.body.total === 2 && r.body.teams.length === 2, r.body && r.body.total);
    const rowA = r.body.teams.find(x => x.id === tA.id);
    ok('بيانات الفريق كاملة', rowA && rowA.captainName && rowA.members === 1 && rowA.matches === 0 && rowA.openReports === 0, rowA);
    r = await adm.get('/api/admin/community/teams?q=' + encodeURIComponent('Adm Team B'));
    ok('البحث بالاسم', r.body.total === 1 && r.body.teams[0].id === tB.id, r.body.total);
    r = await adm.get('/api/admin/community/teams?q=' + encodeURIComponent('قنا'));
    ok('البحث بالمنطقة', r.body.total === 1 && r.body.teams[0].id === tB.id, r.body.total);
    r = await adm.get('/api/admin/community/teams?status=banned');
    ok('الفلترة بالحالة', r.body.total === 0, r.body.total);

    /* ---------- 3) إيقاف فريق وإرجاعه ---------- */
    r = await adm.post('/api/admin/community/teams/' + tB.id + '/ban', { reason: 'سلوك غير رياضي' });
    ok('إيقاف الفريق', r.status === 200 && r.body.status === 'banned', r.body);
    ok('حالة الفريق في القاعدة banned', env.db.one('SELECT status FROM teams WHERE id=?', tB.id).status === 'banned');
    ok('الكابتن وصله إشعار', env.db.one("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='community_moderation'", b.id).n === 1);
    ok('الفريق الموقوف مايتحداش', (await b.c.post('/api/community/challenges', { fromTeamId: tB.id, toTeamId: tA.id, format: '7', date: day(3), hour: 19 })).status === 409);
    ok('الفريق الموقوف مايتقبلش تحديات', (await a.c.post('/api/community/challenges', { fromTeamId: tA.id, toTeamId: tB.id, format: '7', date: day(3), hour: 19 })).status === 409);
    ok('السجل اتسجل بمن عمله', env.db.one("SELECT COUNT(*) n FROM activity_log WHERE action='team.ban' AND target_id=? AND actor_id=?", tB.id, 1).n === 1);
    r = await adm.post('/api/admin/community/teams/' + tB.id + '/unban');
    ok('إرجاع الفريق', r.status === 200 && env.db.one('SELECT status FROM teams WHERE id=?', tB.id).status === 'active');
    ok('الفريق رجع يتحدى', (await b.c.post('/api/community/challenges', { fromTeamId: tB.id, toTeamId: tA.id, format: '7', date: day(4), hour: 20 })).status === 201);

    /* ---------- 4) اللاعبون والإخفاء ---------- */
    r = await adm.get('/api/admin/community/players?limit=10');
    ok('قائمة اللاعبين للمسؤول', r.status === 200 && r.body.players.length >= 2, r.body && r.body.total);
    const prow = r.body.players.find(x => x.id === a.id);
    ok('ملف اللاعب ظاهر مع المركز', prow && prow.position === 'mid' && prow.hidden === false, prow);
    ok('بحث بالبريد', (await adm.get('/api/admin/community/players?q=pa@t.com')).body.total === 1);
    ok('البحث مش بيرجّع حساب صاحب الملعب', (await adm.get('/api/admin/community/players?q=own-adm@t.com')).body.total === 0);
    r = await adm.post('/api/admin/community/players/' + a.id + '/hide');
    ok('إخفاء اللاعب', r.status === 200 && env.db.one('SELECT visibility FROM players WHERE user_id=?', a.id).visibility === 'hidden', r.body);
    ok('الملف المخفي مش في بحث اللاعبين', (await b.c.get('/api/community/players?q=' + encodeURIComponent('كابتن أ'))).body.players.every(x => x.userId !== a.id));
    ok('اللاعب وصله إشعار الإخفاء', env.db.one("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='community_moderation'", a.id).n === 1);
    ok('إرجاع اللاعب', (await adm.post('/api/admin/community/players/' + a.id + '/show')).status === 200 && env.db.one('SELECT visibility FROM players WHERE user_id=?', a.id).visibility === 'public');

    /* ---------- 5) البلاغات والقرار ---------- */
    ok('بلاغ من لاعب على فريق', (await a.c.post('/api/community/reports', { targetType: 'team', targetId: tB.id, reason: 'fake', details: 'فريق وهمي' })).status === 201);
    r = await adm.get('/api/admin/community/reports?status=open');
    ok('البلاغ ظاهر في الطابور', r.status === 200 && r.body.reports.length === 1 && r.body.reports[0].reason === 'fake', r.body);
    const repId = r.body.reports[0].id;
    ok('قرار البلاغ', (await adm.post('/api/admin/community/reports/' + repId + '/decide', { status: 'actioned' })).status === 200);
    ok('حالة البلاغ اتغيرت', env.db.one('SELECT status FROM reports WHERE id=?', repId).status === 'actioned');
    ok('قرار البلاغ في سجل النشاط', env.db.one("SELECT COUNT(*) n FROM activity_log WHERE action='report.decide' AND target_id=?", String(repId)).n === 1);
    ok('طابور المفتوح بقى فاضي', (await adm.get('/api/admin/community/reports?status=open')).body.reports.length === 0);
    ok('قرار غير صالح مرفوض', (await adm.post('/api/admin/community/reports/' + repId + '/decide', { status: 'whatever' })).status === 400);

    /* ---------- 6) إحصائيات المنصة ---------- */
    r = await adm.get('/api/admin/community/stats');
    ok('إحصائيات المنصة', r.status === 200 && r.body.players >= 2 && r.body.teams === 2 && r.body.reportsTotal === 1 && r.body.challenges >= 1, r.body);
    ok('العدّادات الرقمية سليمة', typeof r.body.jobsPending === 'number' && typeof r.body.bannedTeams === 'number', r.body);

    /* ---------- 7) سجل النشاط ---------- */
    r = await adm.get('/api/admin/activity?limit=50');
    ok('سجل النشاط بيرجّع إجراءات', r.status === 200 && r.body.total >= 4 && r.body.items.length >= 4, r.body && r.body.total);
    ok('السجل مرتّب من الأحدث', r.body.items[0].createdAt >= r.body.items[r.body.items.length - 1].createdAt);
    ok('اسم المنفّذ ظاهر', r.body.items.every(x => x.actorName), r.body.items.map(x => x.actorName));
    r = await adm.get('/api/admin/activity?action=team.ban');
    ok('فلترة السجل بالإجراء', r.body.total === 1 && r.body.items[0].action === 'team.ban', r.body.total);
    r = await adm.get('/api/admin/activity?limit=1');
    ok('ترقيم السجل', r.body.items.length === 1 && r.body.limit === 1, r.body.limit);

    /* ---------- 8) الإيقاف والحذف بيتسجلوا في السجل ---------- */
    const target = await player(env, 'pc@t.com', 'لاعب ج');
    ok('إيقاف حساب', (await adm.post('/api/admin/users/' + target.id + '/suspend')).status === 200);
    ok('الإيقاف في السجل', env.db.one("SELECT COUNT(*) n FROM activity_log WHERE action='user.suspend' AND target_id=?", String(target.id)).n === 1);
    ok('تفعيل الحساب', (await adm.post('/api/admin/users/' + target.id + '/unsuspend')).status === 200);
    ok('التفعيل في السجل', env.db.one("SELECT COUNT(*) n FROM activity_log WHERE action='user.unsuspend' AND target_id=?", String(target.id)).n === 1);
    ok('حذف حساب مسجّل في السجل', (await adm.del('/api/admin/users/' + target.id)).status === 200);
    ok('الحذف في السجل', env.db.one("SELECT COUNT(*) n FROM activity_log WHERE action='user.delete' AND target_id=?", String(target.id)).n === 1);
    ok('سجل المنفذ لسه موجود بعد حذف المنفّذ عليه', env.db.one("SELECT COUNT(*) n FROM activity_log WHERE action='user.delete'").n === 1);
  } catch (e) { console.error('FAIL خطأ غير متوقع:', e && e.stack); process.exitCode = 1; }
  finally { await env.stop(); }
  summary();
})();
