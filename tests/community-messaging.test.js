/* المرحلة 7: المحادثات وSocket.io والحظر والبلاغات.
   يثبت: محادثة واحدة لكل زوج، الصلاحية على مستوى الطرف المشارك، تنظيف النص،
   عدّاد غير المقروء، منع المحظور، البث الفوري لمشارك حقيقي، رفض socket بدون جلسة،
   وطابور بلاغات للإدارة.
   التشغيل: node --no-warnings tests/community-messaging.test.js */
const { ok, summary, boot, player, admin, sleep } = require('./community-helpers');
const { io } = require('socket.io-client');

/* اتصال socket: بيرجّع true لو اتصل، false لو اترفض أو انتهى الوقت */
const connected = (sock, ms = 3000) => new Promise(res => {
  const t = setTimeout(() => res(false), ms);
  sock.once('connect', () => { clearTimeout(t); res(true); });
  sock.once('connect_error', () => { clearTimeout(t); res(false); });
});
const waitFor = (sock, event, ms = 3000) => new Promise(res => {
  const t = setTimeout(() => { sock.off(event, h); res(null); }, ms);
  const h = d => { clearTimeout(t); sock.off(event, h); res(d); };
  sock.on(event, h);
});

(async () => {
  const env = await boot();
  try {
    const a = await player(env, 'msga@t.com', 'أحمد');
    const b = await player(env, 'msgb@t.com', 'باسم');
    const c = await player(env, 'msgc@t.com', 'كريم');
    const adm = await admin(env.port);
    const teamA = (await a.c.post('/api/community/teams', { name: 'شات A', location: 'سوهاج' })).body.team;
    const teamB = (await b.c.post('/api/community/teams', { name: 'شات B', location: 'سوهاج' })).body.team;

    /* ---------- 1) فتح محادثة لاعب ↔ لاعب ---------- */
    let r = await a.c.post('/api/community/conversations', { userId: b.id });
    ok('فتح محادثة مع لاعب', r.status === 201 && r.body.conversation.id > 0, r.body && r.body.error);
    const conv = r.body.conversation;
    ok('اسم الطرف التاني', conv.withName === 'باسم' && conv.withIds[0] === b.id);
    const again = await b.c.post('/api/community/conversations', { userId: a.id });
    ok('نفس الزوج = نفس المحادثة', again.body.conversation.id === conv.id);
    ok('محادثة واحدة بس في القاعدة', env.db.one('SELECT COUNT(*) n FROM conversations').n === 1);
    ok('الطرفين مشاركين', env.db.one('SELECT COUNT(*) n FROM conversation_participants WHERE conversation_id=?', conv.id).n === 2);
    ok('محادثة مع النفس مرفوضة', (await a.c.post('/api/community/conversations', { userId: a.id })).status === 400);

    /* ---------- 2) الرسايل ---------- */
    r = await a.c.post('/api/community/conversations/' + conv.id + '/messages', { body: 'السلام عليكم <script>alert(1)</script>' });
    ok('إرسال رسالة', r.status === 201 && r.body.message.id > 0, r.body && r.body.error);
    ok('النص اتنضف من HTML', r.body.message.body === 'السلام عليكم alert(1)', r.body.message.body);
    ok('رسالة فاضية مرفوضة', (await a.c.post('/api/community/conversations/' + conv.id + '/messages', { body: '   ' })).status === 400);
    ok('الطرف التاني يشوف الرسالة', (await b.c.get('/api/community/conversations/' + conv.id + '/messages')).body.messages.length === 1);
    ok('غير المشارك ممنوع من القراءة', (await c.c.get('/api/community/conversations/' + conv.id + '/messages')).status === 403);
    ok('غير المشارك ممنوع من الكتابة', (await c.c.post('/api/community/conversations/' + conv.id + '/messages', { body: 'x' })).status === 403);
    ok('عدّاد غير المقروء للطرف التاني', (await b.c.get('/api/community/conversations')).body.conversations[0].unread === 1);
    ok('عدّاد /api/me بيشمل الرسالة', (await b.c.get('/api/me')).body.user.communityUnread === 1);
    ok('تعليم كمقروء', (await b.c.post('/api/community/conversations/' + conv.id + '/read')).body.unread === 0);
    ok('العدّاد رجع صفر', (await b.c.get('/api/community/conversations')).body.conversations[0].unread === 0);
    const after = (await b.c.get('/api/community/conversations/' + conv.id + '/messages?after=0')).body.messages;
    ok('جلب الرسايل بعد رقم', after.length === 1);
    ok('إشعار رسالة للطرف التاني', env.db.one("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='community_message'", b.id).n === 1);

    /* ---------- 3) محادثة فريق ↔ فريق ---------- */
    r = await a.c.post('/api/community/conversations', { teamId: teamA.id, withTeamId: teamB.id });
    ok('فتح محادثة بين فريقين', r.status === 201 && r.body.conversation.kind === 'team_team', r.body && r.body.error);
    const tconv = r.body.conversation;
    ok('كابتن الفريق التاني مشارك', (await b.c.get('/api/community/conversations/' + tconv.id + '/messages')).status === 200);
    ok('غير الكابتن مايفتحش محادثة فريق', (await c.c.post('/api/community/conversations', { teamId: teamA.id, withTeamId: teamB.id })).status === 403);
    ok('محادثة فريق مع نفسه مرفوضة', (await a.c.post('/api/community/conversations', { teamId: teamA.id, withTeamId: teamA.id })).status === 400);

    /* ---------- 4) الحظر ---------- */
    ok('حظر لاعب', (await a.c.post('/api/community/blocks', { userId: b.id })).status === 201);
    ok('قائمة الحظر', (await a.c.get('/api/community/blocks')).body.blocks.some(x => x.userId === b.id));
    ok('المحظور مايبعتش', (await b.c.post('/api/community/conversations/' + conv.id + '/messages', { body: 'hello' })).status === 403);
    ok('الحاظر كمان مايبعتش', (await a.c.post('/api/community/conversations/' + conv.id + '/messages', { body: 'hello' })).status === 403);
    ok('فك الحظر', (await a.c.del('/api/community/blocks/' + b.id)).body.removed === 1);
    ok('بعد فك الحظر يبعت', (await b.c.post('/api/community/conversations/' + conv.id + '/messages', { body: 'تمام' })).status === 201);

    /* ---------- 5) Socket.io ---------- */
    const sockB = io('http://localhost:' + env.port, { extraHeaders: { Cookie: 'sid=' + b.c.sid }, transports: ['websocket'] });
    ok('socket بيتصل بكوكي الجلسة', await connected(sockB));
    const gotMsg = waitFor(sockB, 'message:new');
    await a.c.post('/api/community/conversations/' + conv.id + '/messages', { body: 'رسالة فورية' });
    const pushed = await gotMsg;
    ok('الرسالة وصلت فورًا للطرف التاني', pushed && pushed.body === 'رسالة فورية', pushed && pushed.body);
    sockB.close();

    const anon = io('http://localhost:' + env.port, { transports: ['websocket'], reconnection: false });
    const denied = await waitFor(anon, 'connect_error');
    ok('socket بدون جلسة مرفوض', !!denied, denied && denied.message);
    anon.close();

    const sockC = io('http://localhost:' + env.port, { extraHeaders: { Cookie: 'sid=' + c.c.sid }, transports: ['websocket'] });
    await connected(sockC);
    sockC.emit('conv:join', conv.id);            // مش مشارك: الانضمام للغرفة مرفوض
    await sleep(150);
    const leak = waitFor(sockC, 'message:new', 800);
    await a.c.post('/api/community/conversations/' + conv.id + '/messages', { body: 'مش ليك' });
    ok('غير المشارك مايستقبلش رسايل المحادثة', (await leak) === null);
    sockC.close();

    /* ---------- 6) البلاغات ---------- */
    ok('بلاغ عن لاعب', (await c.c.post('/api/community/reports', { targetType: 'user', targetId: String(a.id), reason: 'harassment', details: 'كلام وحش' })).status === 201);
    ok('بلاغ عن فريق', (await c.c.post('/api/community/reports', { targetType: 'team', targetId: teamA.id, reason: 'fake' })).status === 201);
    const msgId = env.db.one('SELECT id FROM conversation_messages WHERE conversation_id=? ORDER BY id LIMIT 1', conv.id).id;
    ok('بلاغ عن رسالة', (await c.c.post('/api/community/reports', { targetType: 'message', targetId: String(msgId), reason: 'spam' })).status === 201);
    ok('سبب غلط مرفوض', (await c.c.post('/api/community/reports', { targetType: 'user', targetId: String(a.id), reason: 'nope' })).status === 400);
    ok('هدف مش موجود مرفوض', (await c.c.post('/api/community/reports', { targetType: 'user', targetId: '99999', reason: 'spam' })).status === 404);
    ok('بلاغ عن النفس مرفوض', (await c.c.post('/api/community/reports', { targetType: 'user', targetId: String(c.id), reason: 'spam' })).status === 400);

    ok('غير المسؤول مايشوفش الطابور', (await c.c.get('/api/admin/community/reports')).status === 403);
    const q = await adm.get('/api/admin/community/reports');
    ok('طابور البلاغات للمسؤول', q.status === 200 && q.body.reports.length === 3 && q.body.total === 3, q.body && q.body.total);
    ok('البلاغ فيه اسم المُبلِّغ', q.body.reports[0].reporterName === 'كريم');
    const repId = q.body.reports[0].id;
    ok('قرار خاطئ مرفوض', (await adm.post('/api/admin/community/reports/' + repId + '/decide', { status: 'x' })).status === 400);
    ok('قرار المراجعة', (await adm.post('/api/admin/community/reports/' + repId + '/decide', { status: 'actioned' })).status === 200);
    ok('البلاغ خرج من طابور المفتوح', (await adm.get('/api/admin/community/reports')).body.total === 2);
    ok('البلاغات المغلقة متاحة', (await adm.get('/api/admin/community/reports?status=actioned')).body.total === 1);
    ok('البلاغ اتسجل بمن قرر', env.db.one('SELECT decided_by FROM reports WHERE id=?', repId).decided_by > 0);
  } finally { await env.stop(); }
  summary();
})().catch(e => { console.error('ERR', e); process.exit(1); });
