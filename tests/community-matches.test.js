/* المرحلة 6: المباريات والنتائج وتقييم الفرق.
   يثبت: الكابتن بس يدخل النتيجة، التأكيد من الطرف التاني، حساب التقييم مرة واحدة
   بس، تقدير الخصم ±10 مرة واحدة، تقييم اللاعبين للمشاركين فقط، الاعتراض،
   إلغاء المباراة وتحرير الموعد، وقاعدة «المستوى مايتغيّرش قبل 3 مباريات».
   التشغيل: node --no-warnings tests/community-matches.test.js */
const { ok, summary, boot, player } = require('./community-helpers');

(async () => {
  const env = await boot();
  try {
    const a = await player(env, 'ma@t.com', 'كابتن A');
    const b = await player(env, 'mb@t.com', 'كابتن B');
    const aMember = await player(env, 'mam@t.com', 'عضو A');
    const outsider = await player(env, 'mo@t.com', 'بره الفريق');
    const teamA = (await a.c.post('/api/community/teams', { name: 'ماتش A', location: 'سوهاج', level: 'average', format: '7', size: 7 })).body.team;
    const teamB = (await b.c.post('/api/community/teams', { name: 'ماتش B', location: 'سوهاج', level: 'average', format: '7', size: 7 })).body.team;
    /* عضو في A عشان تقييم اللاعبين */
    const inv = await a.c.post('/api/community/teams/' + teamA.id + '/invites', { userId: aMember.id });
    await aMember.c.post('/api/community/requests/' + inv.body.id + '/decide', { approve: true });
    const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

    async function mkMatch(hour, d) {
      const ch = (await a.c.post('/api/community/challenges', { fromTeamId: teamA.id, toTeamId: teamB.id, format: '7', date: day(d), hour })).body.challenge;
      const acc = await b.c.post('/api/community/challenges/' + ch.id + '/accept');
      return acc.body.matchId;
    }

    /* ---------- 1) النتيجة والتأكيد ---------- */
    const m1 = await mkMatch(18, 2);
    ok('مباراة من تحدي مقبول', /^MT-/.test(m1 || ''), m1);
    ok('غير المشارك مايشوفش المباراة', (await outsider.c.get('/api/community/matches/' + m1)).status === 403);
    ok('غير الكابتن مايدخلش نتيجة', (await aMember.c.post('/api/community/matches/' + m1 + '/result', { home: 3, away: 1 })).status === 403);
    let r = await a.c.post('/api/community/matches/' + m1 + '/result', { home: 3, away: 1 });
    ok('كابتن A يدخل النتيجة', r.status === 200 && r.body.match.resultStatus === 'home_submitted', r.body && r.body.error);
    ok('الترتيب مااتغيرش قبل التأكيد', env.db.one('SELECT rating FROM teams WHERE id=?', teamA.id).rating === 1000);
    ok('الفريق التاني مايأكدش نتيجة هو اللي أدخلها', (await a.c.post('/api/community/matches/' + m1 + '/confirm')).status === 409);
    r = await b.c.post('/api/community/matches/' + m1 + '/confirm');
    ok('كابتن B يأكد', r.status === 200 && r.body.match.resultStatus === 'confirmed', r.body && r.body.error);
    const ratingA = env.db.one('SELECT rating, rated_matches FROM teams WHERE id=?', teamA.id);
    const ratingB = env.db.one('SELECT rating, rated_matches FROM teams WHERE id=?', teamB.id);
    ok('الفايز نقاطه زادت', ratingA.rating > 1000, ratingA);
    ok('الخاسر نقاطه قلت', ratingB.rating < 1000, ratingB);
    ok('كل فريق اتقيّم مرة واحدة', ratingA.rated_matches === 1 && ratingB.rated_matches === 1);
    ok('صفوف team_ratings اتعملت', env.db.one('SELECT COUNT(*) n FROM team_ratings WHERE match_id=?', m1).n === 2);
    ok('المستوى لسه مااتغيرش (أقل من 3 مباريات)', env.db.one('SELECT level FROM teams WHERE id=?', teamA.id).level === 'average');
    ok('تأكيد مكرر مرفوض', (await b.c.post('/api/community/matches/' + m1 + '/confirm')).status === 409);
    ok('حساب النقاط مااتعملش مرتين', env.db.one('SELECT COUNT(*) n FROM team_ratings WHERE match_id=?', m1).n === 2);
    ok('إشعار التأكيد وصل', env.db.one("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='match_confirmed'", a.id).n >= 1);

    /* ---------- 2) تقدير الخصم ---------- */
    const beforeB = env.db.one('SELECT rating FROM teams WHERE id=?', teamB.id).rating;
    ok('غير الكابتن مايقيّمش', (await aMember.c.post('/api/community/matches/' + m1 + '/rate-team', { score: 5 })).status === 403);
    ok('تقدير غلط مرفوض', (await a.c.post('/api/community/matches/' + m1 + '/rate-team', { score: 9 })).status === 400);
    r = await a.c.post('/api/community/matches/' + m1 + '/rate-team', { score: 5 });
    ok('تقدير الخصم 5/5', r.status === 200 && r.body.adjusted === 10, r.body);
    ok('نقاط الخصم زادت 10', env.db.one('SELECT rating FROM teams WHERE id=?', teamB.id).rating === beforeB + 10);
    ok('التقدير مرة واحدة بس', (await a.c.post('/api/community/matches/' + m1 + '/rate-team', { score: 1 })).status === 409);
    ok('الخصم كمان بيقيّم', (await b.c.post('/api/community/matches/' + m1 + '/rate-team', { score: 1 })).body.adjusted === -10);

    /* ---------- 3) تقييم اللاعبين ---------- */
    r = await a.c.post('/api/community/matches/' + m1 + '/rate-players', { ratings: [{ userId: b.id, score: 4 }] });
    ok('تقييم لاعب مشارك', r.status === 200 && r.body.saved === 1, r.body);
    ok('نفس التقييم تاني مايتكررش', (await a.c.post('/api/community/matches/' + m1 + '/rate-players', { ratings: [{ userId: b.id, score: 5 }] })).body.saved === 0);
    ok('تقييم لاعب مش مشارك مرفوض', (await a.c.post('/api/community/matches/' + m1 + '/rate-players', { ratings: [{ userId: outsider.id, score: 4 }] })).status === 400);
    ok('غير المشارك مايقيّمش', (await outsider.c.post('/api/community/matches/' + m1 + '/rate-players', { ratings: [{ userId: b.id, score: 4 }] })).status === 403);
    ok('التقييم متسجل', env.db.one('SELECT score FROM player_ratings WHERE match_id=? AND rater_id=? AND rated_id=?', m1, a.id, b.id).score === 4);

    /* ---------- 4) الاعتراض ---------- */
    const m2 = await mkMatch(19, 3);
    await a.c.post('/api/community/matches/' + m2 + '/result', { home: 2, away: 2 });
    r = await b.c.post('/api/community/matches/' + m2 + '/result', { home: 2, away: 3 });
    ok('نتيجتين مختلفتين = خلاف', r.status === 200 && r.body.match.resultStatus === 'disputed', r.body);
    ok('الخلاف مايحسبش نقاط', env.db.one('SELECT COUNT(*) n FROM team_ratings WHERE match_id=?', m2).n === 0);
    ok('مفيش تأكيد على خلاف', (await a.c.post('/api/community/matches/' + m2 + '/confirm')).status === 409);
    ok('الاعتراض متاح للكابتن', (await b.c.post('/api/community/matches/' + m2 + '/dispute')).status === 200);

    /* ---------- 5) نفس النتيجة من الطرفين = تأكيد تلقائي ---------- */
    const m3 = await mkMatch(20, 4);
    await a.c.post('/api/community/matches/' + m3 + '/result', { home: 1, away: 0 });
    r = await b.c.post('/api/community/matches/' + m3 + '/result', { home: 1, away: 0 });
    ok('نفس النتيجة = تأكيد تلقائي', r.status === 200 && r.body.confirmed === true && r.body.match.resultStatus === 'confirmed', r.body);
    ok('النقاط اتحسبت مرة واحدة', env.db.one('SELECT COUNT(*) n FROM team_ratings WHERE match_id=?', m3).n === 2);

    /* ---------- 6) الإلغاء وتحرير الموعد ---------- */
    const m4 = await mkMatch(21, 5);
    ok('غير الكابتن مايلغيش', (await aMember.c.post('/api/community/matches/' + m4 + '/cancel')).status === 403);
    ok('إلغاء المباراة', (await a.c.post('/api/community/matches/' + m4 + '/cancel')).status === 200);
    ok('الحالة cancelled', env.db.one('SELECT status FROM matches WHERE id=?', m4).status === 'cancelled');
    ok('الموعد اتحرر', env.db.one('SELECT COUNT(*) n FROM match_slots WHERE match_id=?', m4).n === 0);
    ok('إلغاء تاني مرفوض', (await a.c.post('/api/community/matches/' + m4 + '/cancel')).status === 409);
    const rebook = await a.c.post('/api/community/challenges', { fromTeamId: teamA.id, toTeamId: teamB.id, format: '7', date: day(5), hour: 21 });
    ok('نفس الموعد اتحرر للتحدي من جديد', rebook.status === 201 && (await b.c.post('/api/community/challenges/' + rebook.body.challenge.id + '/accept')).status === 200);

    /* ---------- 7) المستوى يتغيّر بعد 3 مباريات ---------- */
    env.db.exec(`UPDATE teams SET rating=1090, rated_matches=2, level='average' WHERE id='${teamB.id}'`);
    const m5 = await mkMatch(22, 6);
    await b.c.post('/api/community/matches/' + m5 + '/result', { home: 0, away: 1 });   // B هو away ويفوز
    await a.c.post('/api/community/matches/' + m5 + '/confirm');
    const tB = env.db.one('SELECT rating, rated_matches, level FROM teams WHERE id=?', teamB.id);
    ok('بعد 3 مباريات المستوى بيتحدّث', tB.rated_matches === 3 && tB.level === 'strong', tB);
    const tr = env.db.one('SELECT level_before, level_after FROM team_ratings WHERE match_id=? AND team_id=?', m5, teamB.id);
    ok('التغيير متسجل في team_ratings', tr.level_before === 'average' && tr.level_after === 'strong', tr);

    /* ---------- 8) السجل ---------- */
    const hist = (await a.c.get('/api/community/teams/' + teamA.id + '/ratings')).body;
    ok('تاريخ المباريات', hist.matches.length >= 3);
    ok('سجل التقييم', hist.ratings.length >= 3 && hist.ratings[0].after !== undefined);
    ok('قائمة مبارياتي', (await a.c.get('/api/community/matches')).body.matches.length >= 3);
    ok('فلتر بالحالة', (await a.c.get('/api/community/matches?status=played')).body.matches.every(m => m.status === 'played'));
    ok('فريق مش موجود في السجل 404', (await a.c.get('/api/community/teams/TM-00000000/ratings')).status === 404);
  } finally { await env.stop(); }
  summary();
})().catch(e => { console.error('ERR', e); process.exit(1); });
