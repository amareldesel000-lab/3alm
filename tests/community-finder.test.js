/* المرحلة 4: البحث عن لاعب أو فريق (المنشورات والتقديم).
   يثبت: منشور واحد مفتوح لكل لاعب/فريق، النشر بعد الإغلاق، صلاحية نشر «محتاج لاعبين»
   للكابتن فقط، الفلاتر، استبعاد المحظور، والتقديم اللي بينشئ طلب انضمام حقيقي
   بيمر من نفس مسار قرار الفريق.
   التشغيل: node --no-warnings tests/community-finder.test.js */
const { ok, summary, boot, player } = require('./community-helpers');

(async () => {
  const env = await boot();
  try {
    const cap = await player(env, 'fc@t.com', 'كابتن');
    const p2 = await player(env, 'fp2@t.com', 'لاعب');
    const p3 = await player(env, 'fp3@t.com', 'تالت');

    const team = (await cap.c.post('/api/community/teams', { name: 'فريق فيندر', location: 'سوهاج', level: 'average', format: '7', size: 7 })).body.team;

    /* ---------- 1) منشور «بدور على فريق» ---------- */
    let r = await p2.c.post('/api/community/posts', { kind: 'looking_for_team', position: 'mid', level: 'average', format: '7', location: 'سوهاج', daysMask: 0b0111110, hourFrom: 18, hourTo: 23, note: 'لاعب وسط' });
    ok('نشر «بدور على فريق»', r.status === 201 && /^PR-[A-F0-9]{8}$/.test(r.body.post.id), r.body && r.body.error);
    const post1 = r.body.post;
    ok('المنشور ظاهر بنوعه', post1.kind === 'looking_for_team' && post1.position === 'mid');
    ok('منشورين مفتوحين لنفس اللاعب مرفوض', (await p2.c.post('/api/community/posts', { kind: 'looking_for_team' })).status === 409);
    ok('نوع غلط مرفوض', (await p3.c.post('/api/community/posts', { kind: 'x' })).status === 400);
    ok('صيغة غلط مرفوضة', (await p3.c.post('/api/community/posts', { kind: 'looking_for_team', format: '9' })).status === 400);
    ok('ساعة غلط مرفوضة', (await p3.c.post('/api/community/posts', { kind: 'looking_for_team', hourFrom: 22, hourTo: 20 })).status === 400);

    /* ---------- 2) منشور «محتاج لاعبين» ---------- */
    r = await cap.c.post('/api/community/posts', { kind: 'players_needed', teamId: team.id, position: 'fwd', level: 'strong', format: '7', location: 'سوهاج', daysMask: 0b1000000, note: 'محتاج مهاجم' });
    ok('نشر «محتاج لاعبين»', r.status === 201 && r.body.post.teamId === team.id, r.body && r.body.error);
    const post2 = r.body.post;
    ok('غير الكابتن ماينشرش باسم الفريق', (await p3.c.post('/api/community/posts', { kind: 'players_needed', teamId: team.id })).status === 403);
    ok('منشور تاني مفتوح لنفس الفريق مرفوض', (await cap.c.post('/api/community/posts', { kind: 'players_needed', teamId: team.id })).status === 409);

    /* ---------- 3) الفلاتر ---------- */
    const list = async q => (await p3.c.get('/api/community/posts' + q)).body;
    ok('القائمة فيها المنشورين', (await list('')).posts.length >= 2);
    ok('فلتر النوع', (await list('?kind=players_needed')).posts.every(p => p.kind === 'players_needed'));
    ok('فلتر المركز', (await list('?position=mid')).posts.some(p => p.id === post1.id) && !(await list('?position=mid')).posts.some(p => p.id === post2.id));
    ok('فلتر المستوى', (await list('?level=strong')).posts.some(p => p.id === post2.id));
    ok('فلتر المنطقة', (await list('?area=سوهاج')).posts.length >= 2);
    ok('فلتر اليوم', (await list('?day=1')).posts.some(p => p.id === post1.id) && !(await list('?day=1')).posts.some(p => p.id === post2.id));
    ok('«منشوراتي»', (await p2.c.get('/api/community/posts/mine')).body.posts.length === 1);

    /* ---------- 4) التقديم على منشور فريق ---------- */
    r = await p3.c.post('/api/community/posts/' + post2.id + '/apply', { message: 'أنا مهاجم' });
    ok('التقديم على منشور فريق', r.status === 201 && /^JR-/.test(r.body.id), r.body && r.body.error);
    const jr = r.body.id;
    ok('الطلب مربوط بالمنشور', env.db.one('SELECT request_id FROM team_join_requests WHERE id=?', jr).request_id === post2.id);
    ok('تقديم مكرر مرفوض', (await p3.c.post('/api/community/posts/' + post2.id + '/apply', {})).status === 409);
    ok('صاحب المنشور مايقدمش على نفسه', (await cap.c.post('/api/community/posts/' + post2.id + '/apply', {})).status === 409);
    const reqs = (await cap.c.get('/api/community/teams/' + team.id + '/requests')).body.requests;
    ok('الطلب ظاهر للكابتن', reqs.some(x => x.id === jr && x.userId === p3.id));
    ok('قبول الطلب بيضيف عضو', (await cap.c.post('/api/community/requests/' + jr + '/decide', { approve: true })).status === 200);
    ok('العضو اتضاف فعلاً', (await cap.c.get('/api/community/teams/' + team.id)).body.team.members.some(m => m.userId === p3.id));

    /* ---------- 5) دعوة كابتن من منشور لاعب ---------- */
    r = await cap.c.post('/api/community/posts/' + post1.id + '/apply', { teamId: team.id, message: 'تعالى عندنا' });
    ok('دعوة من منشور اللاعب', r.status === 201 && /^JR-/.test(r.body.id), r.body && r.body.error);
    const jr2 = r.body.id;
    ok('اللاعب يقبل الدعوة', (await p2.c.post('/api/community/requests/' + jr2 + '/decide', { approve: true })).status === 200);
    ok('اللاعب بقى عضو', (await cap.c.get('/api/community/teams/' + team.id)).body.team.members.some(m => m.userId === p2.id));
    ok('غير الكابتن مايدعوش من منشور', (await p3.c.post('/api/community/posts/' + post1.id + '/apply', { teamId: team.id })).status === 403);

    /* ---------- 6) الحظر ---------- */
    env.db.exec(`INSERT INTO user_blocks(blocker_id,blocked_id,created_at) VALUES(${p2.id},${p3.id},${Date.now()})`);
    ok('منشور المحظور مش في القائمة', !(await list('')).posts.some(p => p.user_id === p3.id || p.userId === p3.id));

    /* ---------- 7) الإغلاق والحذف ---------- */
    ok('غير صاحب المنشور مايقفلوش', (await p3.c.post('/api/community/posts/' + post1.id + '/close')).status === 403);
    ok('صاحب المنشور يقفله', (await p2.c.post('/api/community/posts/' + post1.id + '/close')).status === 200);
    ok('المنشور المقفول مش في القائمة', !(await list('')).posts.some(p => p.id === post1.id));
    ok('النشر تاني بعد الإغلاق مسموح', (await p2.c.post('/api/community/posts', { kind: 'looking_for_team' })).status === 201);
    ok('التقديم على منشور مقفول مرفوض', (await p3.c.post('/api/community/posts/' + post1.id + '/apply', {})).status === 409);
    ok('الحذف لصاحبه', (await p2.c.del('/api/community/posts/' + post2.id)).status === 403);
    ok('الكابتن يحذف منشور فريقه', (await cap.c.del('/api/community/posts/' + post2.id)).status === 200);
    ok('المنشور اتحذف', env.db.one('SELECT COUNT(*) n FROM player_requests WHERE id=?', post2.id).n === 0);
  } finally { await env.stop(); }
  summary();
})().catch(e => { console.error('ERR', e); process.exit(1); });
