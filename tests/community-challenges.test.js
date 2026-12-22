/* المرحلة 5: التحديات وقبولها.
   يثبت: الكابتن فقط يتحدى، منع التحدي المكرر في أي اتجاه لنفس الموعد، القبول بينشئ
   مباراة واحدة بس، القبول المتوازي مايعملش مباراتين، فريق مايكونش في مباراتين في
   نفس الساعة، الرفض والإلغاء، قوائم الوارد والصادر، واقتراح الخصوم.
   التشغيل: node --no-warnings tests/community-challenges.test.js */
const { ok, summary, boot, player } = require('./community-helpers');

(async () => {
  const env = await boot();
  try {
    const a = await player(env, 'ca@t.com', 'كابتن A');
    const b = await player(env, 'cb@t.com', 'كابتن B');
    const c = await player(env, 'cc@t.com', 'كابتن C');
    const d = await player(env, 'cd@t.com', 'كابتن D');
    const teamA = (await a.c.post('/api/community/teams', { name: 'فريق A', location: 'سوهاج', level: 'average', format: '7', size: 7 })).body.team;
    const teamB = (await b.c.post('/api/community/teams', { name: 'فريق B', location: 'سوهاج', level: 'average', format: '7', size: 7 })).body.team;
    const teamC = (await c.c.post('/api/community/teams', { name: 'فريق C', location: 'قنا', level: 'strong', format: '7', size: 7 })).body.team;
    const teamD = (await d.c.post('/api/community/teams', { name: 'فريق D', location: 'سوهاج', level: 'average', format: '7', size: 7 })).body.team;
    const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

    /* ---------- 1) الإنشاء ---------- */
    let r = await a.c.post('/api/community/challenges', { fromTeamId: teamA.id, toTeamId: teamB.id, format: '7', date: day(3), hour: 19, duration: 1, note: 'مباراة ودية' });
    ok('إنشاء تحدي', r.status === 201 && /^CH-[A-F0-9]{8}$/.test(r.body.challenge.id), r.body && r.body.error);
    const ch1 = r.body.challenge;
    ok('التحدي pending', ch1.status === 'pending' && ch1.fromTeamId === teamA.id && ch1.toTeamId === teamB.id);
    ok('غير الكابتن مايتحداش', (await b.c.post('/api/community/challenges', { fromTeamId: teamA.id, toTeamId: teamC.id, format: '7', date: day(4), hour: 19 })).status === 403);
    ok('تحدي نفسك مرفوض', (await a.c.post('/api/community/challenges', { fromTeamId: teamA.id, toTeamId: teamA.id, format: '7', date: day(4), hour: 20 })).status === 400);
    ok('موعد في الماضي مرفوض', (await a.c.post('/api/community/challenges', { fromTeamId: teamA.id, toTeamId: teamD.id, format: '7', date: '2020-01-01', hour: 19 })).status === 400);
    ok('صيغة غلط مرفوضة', (await a.c.post('/api/community/challenges', { fromTeamId: teamA.id, toTeamId: teamD.id, format: '9', date: day(4), hour: 19 })).status === 400);
    ok('تحدي مكرر لنفس الموعد مرفوض', (await a.c.post('/api/community/challenges', { fromTeamId: teamA.id, toTeamId: teamB.id, format: '7', date: day(3), hour: 19 })).status === 409);
    ok('تحدي عكسي لنفس الموعد مرفوض', (await b.c.post('/api/community/challenges', { fromTeamId: teamB.id, toTeamId: teamA.id, format: '7', date: day(3), hour: 19 })).status === 409);
    ok('الكابتن المستهدف وصله إشعار', env.db.one("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='challenge_new'", b.id).n === 1);

    /* ---------- 2) القبول ---------- */
    ok('غير الكابتن مايقبلش', (await c.c.post('/api/community/challenges/' + ch1.id + '/accept')).status === 403);
    r = await b.c.post('/api/community/challenges/' + ch1.id + '/accept');
    ok('القبول بينشئ مباراة', r.status === 200 && /^MT-[A-F0-9]{8}$/.test(r.body.matchId || ''), r.body);
    const matchId = r.body.matchId;
    ok('التحدي بقى accepted', env.db.one('SELECT status FROM match_requests WHERE id=?', ch1.id).status === 'accepted');
    ok('المباراة مربوطة بالتحدي', env.db.one('SELECT request_id FROM matches WHERE id=?', matchId).request_id === ch1.id);
    ok('المباراة فيها قفل المواعيد للفريقين', env.db.one('SELECT home_slot, away_slot FROM matches WHERE id=?', matchId).home_slot === 't:' + teamA.id + ':' + day(3) + ':19');
    ok('قبول تاني مرفوض', (await b.c.post('/api/community/challenges/' + ch1.id + '/accept')).status === 409);
    ok('إشعار القبول وصل للطرف التاني', env.db.one("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='challenge_decided'", a.id).n === 1);

    /* ---------- 3) قبول متوازي: مباراة واحدة بس ---------- */
    const ch2 = (await c.c.post('/api/community/challenges', { fromTeamId: teamC.id, toTeamId: teamD.id, format: '7', date: day(5), hour: 20 })).body.challenge;
    const par = await Promise.all([
      d.c.post('/api/community/challenges/' + ch2.id + '/accept'),
      d.c.post('/api/community/challenges/' + ch2.id + '/accept'),
      d.c.post('/api/community/challenges/' + ch2.id + '/accept')
    ]);
    ok('قبول متوازي: واحد بس نجح', par.filter(x => x.status === 200).length === 1, par.map(x => x.status));
    ok('قبول متوازي: مباراة واحدة', env.db.one('SELECT COUNT(*) n FROM matches WHERE request_id=?', ch2.id).n === 1);

    /* ---------- 4) فريق في مباراتين في نفس الساعة ---------- */
    const ch3 = (await c.c.post('/api/community/challenges', { fromTeamId: teamC.id, toTeamId: teamA.id, format: '7', date: day(3), hour: 19 })).body.challenge;
    ok('تحدي لموعد مشغول بالفعل', ch3 && ch3.status === 'pending', ch3);
    const conflict = await a.c.post('/api/community/challenges/' + ch3.id + '/accept');
    ok('قبول موعد متعارض مرفوض', conflict.status === 409, conflict.body);
    ok('التحدي المتعارض رجع pending', env.db.one('SELECT status FROM match_requests WHERE id=?', ch3.id).status === 'pending');

    /* ---------- 5) الرفض والإلغاء ---------- */
    const ch4 = (await a.c.post('/api/community/challenges', { fromTeamId: teamA.id, toTeamId: teamD.id, format: '7', date: day(6), hour: 21 })).body.challenge;
    ok('الرفض', (await d.c.post('/api/community/challenges/' + ch4.id + '/reject')).status === 200);
    ok('حالة الرفض', env.db.one('SELECT status FROM match_requests WHERE id=?', ch4.id).status === 'rejected');
    ok('قبول بعد الرفض مرفوض', (await d.c.post('/api/community/challenges/' + ch4.id + '/accept')).status === 409);
    const ch5 = (await a.c.post('/api/community/challenges', { fromTeamId: teamA.id, toTeamId: teamD.id, format: '7', date: day(7), hour: 21 })).body.challenge;
    ok('غير المُرسِل مايلغيش', (await d.c.post('/api/community/challenges/' + ch5.id + '/cancel')).status === 403);
    ok('المُرسِل يلغي', (await a.c.post('/api/community/challenges/' + ch5.id + '/cancel')).status === 200);
    ok('الموعد اتحرر بعد الإلغاء', (await a.c.post('/api/community/challenges', { fromTeamId: teamA.id, toTeamId: teamD.id, format: '7', date: day(7), hour: 21 })).status === 201);

    /* ---------- 6) القوائم والاقتراحات ---------- */
    const inbox = (await b.c.get('/api/community/challenges?box=in')).body.challenges;
    ok('وارد الفريق', inbox.some(x => x.id === ch1.id));
    const outbox = (await a.c.get('/api/community/challenges?box=out')).body.challenges;
    ok('صادر الفريق', outbox.some(x => x.id === ch1.id));
    ok('الوارد مافيهوش تحديات فريق تاني', !inbox.some(x => x.fromTeamId === teamC.id));
    ok('القائمة كلها', (await a.c.get('/api/community/challenges')).body.challenges.length >= 4);
    const opp = (await a.c.get('/api/community/opponents?format=7')).body.teams;
    ok('اقتراح خصوم', opp.length >= 1 && !opp.some(t => t.id === teamA.id), opp.map(t => t.name));
    ok('الاقتراح مرتب بأقرب مستوى', opp[0].ratingGap <= opp[opp.length - 1].ratingGap);

    /* ---------- 7) الحظر ---------- */
    env.db.exec(`INSERT INTO user_blocks(blocker_id,blocked_id,created_at) VALUES(${a.id},${d.id},${Date.now()})`);
    ok('مايتحداش فريق محظور', (await a.c.post('/api/community/challenges', { fromTeamId: teamA.id, toTeamId: teamD.id, format: '7', date: day(9), hour: 20 })).status === 403);
    ok('المحظور مش في اقتراحات الخصوم', !(await a.c.get('/api/community/opponents')).body.teams.some(t => t.id === teamD.id));
  } finally { await env.stop(); }
  summary();
})().catch(e => { console.error('ERR', e); process.exit(1); });
