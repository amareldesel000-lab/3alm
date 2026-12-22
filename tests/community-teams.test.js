/* المرحلة 3: الفرق والعضوية.
   يثبت: إنشاء الفريق بضبط الكابتن في نفس المعاملة، منع تكرار الاسم، تعديل
   الكابتن فقط، طلب الانضمام والدعوة والقرار في الاتجاهين، منع الطلب المكرر،
   منع المحظور، سقف الفرق والعضويات، خروج العضو ومنع خروج الكابتن، إخراج عضو،
   الأرشفة، الشعار، والفلاتر، وإن كل حدث بيسجّل إشعار واحد.
   التشغيل: node --no-warnings tests/community-teams.test.js */
const { ok, summary, client, boot, player } = require('./community-helpers');

(async () => {
  const env = await boot();
  try {
    const cap = await player(env, 'cap@t.com', 'الكابتن');
    const p2 = await player(env, 'p2@t.com', 'لاعب تاني');
    const p3 = await player(env, 'p3@t.com', 'لاعب تالت');
    const stranger = await player(env, 'st@t.com', 'غريب');

    /* ---------- 1) الإنشاء ---------- */
    let r = await cap.c.post('/api/community/teams', { name: 'نسور سوهاج', location: 'سوهاج', level: 'average', format: '7', size: 7, description: 'فريق خماسي' });
    ok('إنشاء فريق', r.status === 201 && /^TM-[A-F0-9]{8}$/.test(r.body.team.id), r.body && r.body.error);
    const team = r.body.team;
    ok('المنشئ كابتن تلقائيًا', team.members.length === 1 && team.members[0].userId === cap.id && team.members[0].role === 'captain');
    ok('الفريق بيبدأ 1000 نقطة', team.rating === 1000 && team.level === 'average');
    ok('المراكز المتاحة محسوبة', team.openPositions === 6, team.openPositions);
    ok('ملف اللاعب بيوري فريقه', (await cap.c.get('/api/community/me')).body.player.teams.length === 1);

    ok('اسم مكرر مرفوض', (await p2.c.post('/api/community/teams', { name: 'نسور سوهاج' })).status === 409);
    ok('اسم قصير مرفوض', (await p2.c.post('/api/community/teams', { name: 'ab' })).status === 400);
    ok('صيغة غلط مرفوضة', (await p2.c.post('/api/community/teams', { name: 'فريق تاني', format: '9' })).status === 400);

    r = await p2.c.post('/api/community/teams', { name: 'صقور قنا', location: 'قنا', level: 'strong', format: '5', size: 5 });
    const team2 = r.body.team;
    ok('فريق تاني لصاحب مختلف', r.status === 201 && team2.id !== team.id);

    /* ---------- 2) التعديل ---------- */
    ok('كابتن يعدّل فريقه', (await cap.c.put('/api/community/teams/' + team.id, { description: 'وصف جديد', size: 9 })).body.team.description === 'وصف جديد');
    ok('غير الكابتن مايعدلش', (await p3.c.put('/api/community/teams/' + team.id, { description: 'x' })).status === 403);
    ok('اسم فريق لاسم موجود مرفوض', (await cap.c.put('/api/community/teams/' + team.id, { name: 'صقور قنا' })).status === 409);

    /* ---------- 3) طلب انضمام من لاعب ---------- */
    r = await p3.c.post('/api/community/teams/' + team.id + '/requests', { message: 'أنا حارس' });
    ok('طلب انضمام', r.status === 201 && /^JR-[A-F0-9]{8}$/.test(r.body.id), r.body && r.body.error);
    const jr1 = r.body.id;
    ok('طلب مكرر مرفوض', (await p3.c.post('/api/community/teams/' + team.id + '/requests', {})).status === 409);
    ok('العضو الحالي مايقدمش', (await cap.c.post('/api/community/teams/' + team.id + '/requests', {})).status === 409);
    ok('غير الكابتن مايشوفش الطلبات', (await p3.c.get('/api/community/teams/' + team.id + '/requests')).status === 403);
    const reqs = (await cap.c.get('/api/community/teams/' + team.id + '/requests')).body.requests;
    ok('الكابتن شايف الطلب', reqs.length === 1 && reqs[0].userId === p3.id && reqs[0].initiatedBy === 'player');
    ok('الطلب سجّل إشعار للكابتن', env.db.one("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='join_request'", cap.id).n === 1);

    ok('غير الكابتن مايقبلش', (await p2.c.post('/api/community/requests/' + jr1 + '/decide', { approve: true })).status === 403);
    ok('الكابتن يقبل', (await cap.c.post('/api/community/requests/' + jr1 + '/decide', { approve: true })).status === 200);
    const det = (await cap.c.get('/api/community/teams/' + team.id)).body.team;
    ok('العضو اتضاف', det.members.some(m => m.userId === p3.id && m.role === 'player') && det.members.length === 2);
    ok('القرار التاني مرفوض', (await cap.c.post('/api/community/requests/' + jr1 + '/decide', { approve: true })).status === 409);
    ok('اللاعب شايف فريقه الجديد', (await p3.c.get('/api/community/me/teams')).body.teams.some(t => t.id === team.id));
    ok('قرار القبول سجّل إشعار', env.db.one("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='join_decided'", p3.id).n === 1);

    /* ---------- 4) دعوة من الكابتن ---------- */
    r = await cap.c.post('/api/community/teams/' + team.id + '/invites', { userId: stranger.id });
    ok('دعوة لاعب', r.status === 201 && /^JR-/.test(r.body.id), r.body && r.body.error);
    const jr2 = r.body.id;
    ok('دعوة مكررة مرفوضة', (await cap.c.post('/api/community/teams/' + team.id + '/invites', { userId: stranger.id })).status === 409);
    ok('غير الكابتن مايدعوش', (await p3.c.post('/api/community/teams/' + team.id + '/invites', { userId: p2.id })).status === 403);
    ok('اللاعب شايف الدعوة', (await stranger.c.get('/api/community/me/teams')).body.invites.some(i => i.id === jr2));
    ok('عدّاد المجتمع فيه الدعوة', (await stranger.c.get('/api/me')).body.user.communityUnread === 1);
    ok('حد تاني مايردش على الدعوة', (await p3.c.post('/api/community/requests/' + jr2 + '/decide', { approve: true })).status === 403);
    ok('اللاعب يقبل الدعوة', (await stranger.c.post('/api/community/requests/' + jr2 + '/decide', { approve: true })).status === 200);
    ok('اللاعب بقى عضو', (await cap.c.get('/api/community/teams/' + team.id)).body.team.members.some(m => m.userId === stranger.id));

    /* ---------- 5) الحظر ---------- */
    env.db.exec(`INSERT INTO user_blocks(blocker_id,blocked_id,created_at) VALUES(${cap.id},${p2.id},${Date.now()})`);
    ok('المحظور مايقدمش طلب', (await p2.c.post('/api/community/teams/' + team.id + '/requests', {})).status === 403);
    ok('الكابتن مايدعوش محظور', (await cap.c.post('/api/community/teams/' + team.id + '/invites', { userId: p2.id })).status === 403);

    /* ---------- 6) الخروج والإخراج ---------- */
    ok('الكابتن مايسيبش الفريق', (await cap.c.post('/api/community/teams/' + team.id + '/leave')).status === 409);
    ok('العضو يسيب الفريق', (await p3.c.post('/api/community/teams/' + team.id + '/leave')).status === 200);
    ok('العضوية بقت left', env.db.one("SELECT status FROM team_members WHERE team_id=? AND user_id=?", [team.id, p3.id]).status === 'left');
    ok('مش عضو بعد الخروج', !(await p3.c.get('/api/community/me/teams')).body.teams.some(t => t.id === team.id));
    ok('الكابتن يشيل عضو', (await cap.c.del('/api/community/teams/' + team.id + '/members/' + stranger.id)).status === 200);
    ok('المشال مش عضو', !(await cap.c.get('/api/community/teams/' + team.id)).body.team.members.some(m => m.userId === stranger.id));
    ok('غير الكابتن مايشيلش', (await stranger.c.del('/api/community/teams/' + team2.id + '/members/' + cap.id)).status === 403);

    /* ---------- 7) الشعار والأرشفة ---------- */
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    r = await cap.c.post('/api/community/teams/' + team.id + '/logo', { dataUrl: 'data:image/png;base64,' + png });
    ok('رفع شعار', r.status === 201 && /^uploads\/[a-f0-9]+\.png$/.test(r.body.team.logo || ''), r.body && r.body.error);
    ok('غير الكابتن مايرفعش شعار', (await stranger.c.post('/api/community/teams/' + team.id + '/logo', { dataUrl: 'data:image/png;base64,' + png })).status === 403);
    ok('الأرشفة', (await cap.c.post('/api/community/teams/' + team.id + '/archive')).status === 200);
    ok('الفريق المؤرشف مش في القائمة', !(await cap.c.get('/api/community/teams')).body.teams.some(t => t.id === team.id));
    ok('مش ممكن تقدم لفريق مؤرشف', (await p2.c.post('/api/community/teams/' + team.id + '/requests', {})).status === 409);
    ok('التاريخ بيفضل بعد الأرشفة', env.db.one('SELECT status FROM teams WHERE id=?', team.id).status === 'archived');

    /* ---------- 8) السقف ---------- */
    const solo = await player(env, 'solo@t.com', 'لوحده');
    const made = [];
    for (let i = 1; i <= 3; i++) made.push((await solo.c.post('/api/community/teams', { name: 'فريق رقم ' + i })).status);
    ok('يقدر ينشئ 3 فرق', made.every(s => s === 201), made);
    const fourth = await solo.c.post('/api/community/teams', { name: 'فريق رقم 4' });
    ok('الفريق الرابع مرفوض (سقف العضويات)', fourth.status === 400, fourth.body);

    /* ---------- 9) الفلاتر ---------- */
    const all = (await p2.c.get('/api/community/teams')).body;
    ok('قائمة الفرق', all.teams.some(t => t.id === team2.id) && all.total >= 4, all.total);
    ok('فلتر المستوى', (await p2.c.get('/api/community/teams?level=strong')).body.teams.every(t => t.level === 'strong'));
    ok('فلتر المنطقة', (await p2.c.get('/api/community/teams?area=قنا')).body.teams.some(t => t.id === team2.id));
    ok('فلتر الاسم', (await p2.c.get('/api/community/teams?q=صقور')).body.teams.length === 1);
    ok('ترتيب بالنقاط', all.teams[0].rating >= all.teams[all.teams.length - 1].rating);
    ok('فريق مش موجود 404', (await p2.c.get('/api/community/teams/TM-00000000')).status === 404);
  } finally { await env.stop(); }
  summary();
})().catch(e => { console.error('ERR', e); process.exit(1); });
