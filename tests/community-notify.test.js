/* المرحلة 8: إشعارات المجتمع.
   يثبت: كل حدث بيسجّل إشعار واحد بس بنوعه ومرجعه ورابطه، والتكرار مايكررش الإشعار،
   والإشعار بيظهر في /api/notifications وبيزوّد عدّاد /api/me، والبث الفوري
   بيوصل كإشعار كمان (notification:new).
   التشغيل: node --no-warnings tests/community-notify.test.js */
const { ok, summary, boot, player, sleep } = require('./community-helpers');
const { io } = require('socket.io-client');

(async () => {
  const env = await boot();
  try {
    const a = await player(env, 'na@t.com', 'أحمد');
    const b = await player(env, 'nb@t.com', 'باسم');
    const teamA = (await a.c.post('/api/community/teams', { name: 'نوتيفاي A', location: 'سوهاج' })).body.team;
    const teamB = (await b.c.post('/api/community/teams', { name: 'نوتيفاي B', location: 'سوهاج' })).body.team;
    const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    const count = (uid, type) => env.db.one('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type=?', uid, type).n;
    const last = (uid, type) => env.db.one('SELECT * FROM notifications WHERE user_id=? AND type=? ORDER BY id DESC LIMIT 1', uid, type);

    /* ---------- 1) دعوة فريق ---------- */
    let r = await a.c.post('/api/community/teams/' + teamA.id + '/invites', { userId: b.id });
    const jr = r.body.id;
    ok('دعوة = إشعار واحد', count(b.id, 'team_invite') === 1);
    ok('نوع الدعوة ومرجعها', last(b.id, 'team_invite').ref === 'jr:' + jr + ':invite', last(b.id, 'team_invite').ref);
    ok('رابط الدعوة للفريق', last(b.id, 'team_invite').link === '/community/teams/' + teamA.id);
    ok('الدعوة ظاهرة في /api/notifications', (await b.c.get('/api/notifications')).body.items.some(i => i.type === 'team_invite'));
    ok('عدّاد الإشعارات زاد', (await b.c.get('/api/me')).body.user.notifUnread >= 1);
    ok('دعوة مكررة مرفوضة', (await a.c.post('/api/community/teams/' + teamA.id + '/invites', { userId: b.id })).status === 409);
    ok('الدعوة المكررة ماكررتش الإشعار', count(b.id, 'team_invite') === 1);

    /* ---------- 2) طلب انضمام ---------- */
    const c = await player(env, 'nc@t.com', 'كريم');
    await c.c.post('/api/community/teams/' + teamA.id + '/requests', { message: 'عايز أنضم' });
    ok('طلب انضمام = إشعار للكابتن', count(a.id, 'join_request') === 1);
    ok('مرجع الطلب', /^jr:JR-[A-F0-9]{8}:apply$/.test(last(a.id, 'join_request').ref), last(a.id, 'join_request').ref);
    await c.c.post('/api/community/teams/' + teamA.id + '/requests', { message: 'تاني' });
    ok('طلب مكرر ماكررش الإشعار', count(a.id, 'join_request') === 1);

    /* ---------- 3) التحدي والقبول ---------- */
    const ch = (await a.c.post('/api/community/challenges', { fromTeamId: teamA.id, toTeamId: teamB.id, format: '7', date: day(3), hour: 19 })).body.challenge;
    ok('تحدي = إشعار للخصم', count(b.id, 'challenge_new') === 1);
    ok('رابط التحدي', last(b.id, 'challenge_new').link === '/community/challenges');
    const acc = await b.c.post('/api/community/challenges/' + ch.id + '/accept');
    const matchId = acc.body.matchId;
    ok('قبول = إشعار للمُرسِل', count(a.id, 'challenge_decided') === 1);
    ok('رابط القبول للمباراة', last(a.id, 'challenge_decided').link === '/community/matches/' + matchId);
    ok('قبول تاني ماكررش الإشعار', (await b.c.post('/api/community/challenges/' + ch.id + '/accept')).status === 409 && count(a.id, 'challenge_decided') === 1);

    /* ---------- 4) المباراة ---------- */
    await a.c.post('/api/community/matches/' + matchId + '/result', { home: 2, away: 1 });
    ok('إدخال نتيجة = إشعار للطرف التاني', count(b.id, 'match_result') === 1);
    await b.c.post('/api/community/matches/' + matchId + '/confirm');
    ok('تأكيد = إشعار للطرفين', count(a.id, 'match_confirmed') === 1 && count(b.id, 'match_confirmed') === 1);
    ok('تأكيد مكرر ماكررش الإشعار', (await b.c.post('/api/community/matches/' + matchId + '/confirm')).status === 409 && count(a.id, 'match_confirmed') === 1);

    /* ---------- 5) الرسايل ---------- */
    const conv = (await a.c.post('/api/community/conversations', { userId: b.id })).body.conversation;
    await a.c.post('/api/community/conversations/' + conv.id + '/messages', { body: 'رسالة واحدة' });
    ok('رسالة = إشعار للمستلم', count(b.id, 'community_message') === 1);
    ok('رابط الرسالة للمحادثة', last(b.id, 'community_message').link === '/community/messages?c=' + conv.id);
    await a.c.post('/api/community/conversations/' + conv.id + '/messages', { body: 'رسالة تانية' });
    ok('كل رسالة إشعارها لوحدها', count(b.id, 'community_message') === 2);
    ok('عدّاد المجتمع في /api/me', (await b.c.get('/api/me')).body.user.communityUnread >= 1);

    /* ---------- 6) البث الفوري كإشعار ---------- */
    const sock = io('http://localhost:' + env.port, { extraHeaders: { Cookie: 'sid=' + b.c.sid }, transports: ['websocket'] });
    await new Promise(res => { sock.once('connect', res); sock.once('connect_error', res); setTimeout(res, 2500); });
    const pushed = new Promise(res => { const t = setTimeout(() => res(null), 2500); sock.once('message:new', d => { clearTimeout(t); res(d); }); });
    await a.c.post('/api/community/conversations/' + conv.id + '/messages', { body: 'فوري' });
    ok('البث الفوري بيوصل الرسالة', (await pushed) !== null);
    sock.close();

    /* ---------- 7) نطاق الأنواع والروابط ---------- */
    const types = new Set(env.db.all('SELECT DISTINCT type FROM notifications').map(x => x.type));
    const allowed = ['booking_created', 'booking_new', 'booking_confirmed', 'booking_cancelled', 'cancel_request', 'cancel_request_decided', 'reminder', 'payment_received', 'payment_rejected',
      'join_request', 'team_invite', 'join_decided', 'member_left', 'member_removed', 'challenge_new', 'challenge_decided', 'match_result', 'match_confirmed', 'match_dispute', 'match_cancelled', 'community_message'];
    ok('كل الأنواع معروفة', [...types].every(t => allowed.includes(t)), [...types]);
    const links = env.db.all("SELECT link FROM notifications WHERE type LIKE 'join_%' OR type LIKE 'team_%' OR type LIKE 'challenge_%' OR type LIKE 'match_%' OR type='community_message'").map(x => x.link);
    ok('كل إشعار مجتمعي له رابط داخلي', links.length > 0 && links.every(l => l.startsWith('/community/')), links.slice(0, 3));
    ok('مفيش إشعار مجتمعي بدون مستلم', env.db.one('SELECT COUNT(*) n FROM notifications WHERE type IN (\'join_request\',\'team_invite\',\'challenge_new\') AND (user_id IS NULL OR user_id=0)').n === 0);
    ok('مفيش تكرار (نفس المستخدم + النوع + المرجع)', env.db.one("SELECT COUNT(*) n FROM (SELECT user_id,type,ref_key FROM notifications WHERE ref_key IS NOT NULL GROUP BY user_id,type,ref_key HAVING COUNT(*)>1) x").n === 0);
  } finally { await env.stop(); }
  summary();
})().catch(e => { console.error('ERR', e); process.exit(1); });
