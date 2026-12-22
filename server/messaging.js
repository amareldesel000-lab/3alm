'use strict';
/* ============================================================================
   محادثات المجتمع (المرحلة 7).
   ----------------------------------------------------------------------------
   • محادثة واحدة لكل زوج (لاعب↔كابتن أو فريق↔فريق) مضمونة بـpair_key وقيد فريد.
   • الصلاحية: المستخدم يشوف المحادثة لو له صف في conversation_participants.
     وكل رسالة بتتأكد من العضوية دي قبل القراءة أو الكتابة.
   • النص بيتنظّف من HTML ورموز التحكم (نفس chat.js) والعرض في React فبيتهرب تلقائيًا.
   • مفيش بيانات اتصال في أي استجابة: الأسماء بس.
   • البث الفوري عبر socket.io تحسين سرعة فقط؛ الواجهة بتفضل تشتغل بالـpolling.
   ========================================================================== */
const MAX_LEN = 1000;

module.exports = function createMessaging(d) {
  const { db, now, HttpError, bad, send, readBody, limited, authz, notify, realtime } = d;
  const clean = v => (typeof v === 'string'
    ? v.replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[ \t]{2,}/g, ' ').trim().slice(0, MAX_LEN)
    : '');
  const pairUser = (a, b) => 'u:' + [a, b].sort((x, y) => x - y).join(':u:');
  const pairTeam = (a, b) => 't:' + [a, b].sort().join(':t:');

  const participant = (cid, uid) => db.one('SELECT * FROM conversation_participants WHERE conversation_id=? AND user_id=?', [cid, uid]);
  async function mustParticipate(cid, uid) {
    const p = await participant(cid, uid);
    if (!p) throw new HttpError(403, 'المحادثة دي مش بتاعتك');
    return p;
  }
  const unreadOf = async (cid, uid) => (await db.one('SELECT COUNT(*) n FROM conversation_messages m JOIN conversation_participants cp ON cp.conversation_id=m.conversation_id AND cp.user_id=? WHERE m.conversation_id=? AND m.sender_id<>? AND (cp.last_read_at IS NULL OR m.created_at>cp.last_read_at)', [uid, cid, uid])).n;

  async function convOut(c, uid) {
    const others = await db.q('SELECT cp.user_id, u.name FROM conversation_participants cp JOIN users u ON u.id=cp.user_id WHERE cp.conversation_id=? AND cp.user_id<>?', [c.id, uid]);
    const last = await db.one('SELECT body,created_at FROM conversation_messages WHERE conversation_id=? ORDER BY id DESC LIMIT 1', [c.id]);
    const team = c.team_id ? await db.one('SELECT name FROM teams WHERE id=?', [c.team_id]) : null;
    return {
      id: c.id, kind: c.kind, teamId: c.team_id || null, teamName: team ? team.name : null, matchId: c.match_id || null,
      withName: others.map(o => o.name).join(' و ') || '—', withIds: others.map(o => o.user_id),
      lastBody: last ? last.body : '', lastAt: last ? last.created_at : c.last_at, unread: await unreadOf(c.id, uid), createdAt: c.created_at
    };
  }

  async function conversations(user) {
    const rows = await db.q('SELECT c.* FROM conversations c JOIN conversation_participants cp ON cp.conversation_id=c.id AND cp.user_id=? ORDER BY c.last_at DESC LIMIT 100', [user.id]);
    const out = [];
    for (const c of rows) out.push(await convOut(c, user.id));
    return { conversations: out };
  }

  async function open(user, b) {
    let kind, key, teamId = null, others = [];
    if (b.teamId) {
      const mine = await authz.activeTeam(b.teamId);
      await authz.captainOf(mine.id, user.id);
      const other = await authz.activeTeam(b.withTeamId);
      if (other.id === mine.id) throw bad('اختار فريق تاني');
      await authz.notBlocked(user.id, other.owner_id);
      kind = 'team_team'; key = pairTeam(mine.id, other.id); teamId = mine.id;
      others = (await db.q("SELECT user_id FROM team_members WHERE team_id IN (?,?) AND role='captain' AND status='active'", [mine.id, other.id])).map(r => r.user_id);
    } else {
      const uid = +b.userId;
      if (!Number.isInteger(uid) || uid === user.id) throw bad('اختار لاعب صحيح');
      const target = await db.one("SELECT id FROM users WHERE id=? AND role='user' AND status='active'", [uid]);
      if (!target) throw new HttpError(404, 'اللاعب غير موجود');
      await authz.notBlocked(user.id, uid);
      kind = 'player_captain'; key = pairUser(user.id, uid); others = [user.id, uid];
    }
    let c = await db.one('SELECT * FROM conversations WHERE pair_key=?', [key]);
    if (!c) {
      try {
        const r = await db.run('INSERT INTO conversations(kind,pair_key,team_id,created_by,created_at,last_at) VALUES(?,?,?,?,?,?)', [kind, key, teamId, user.id, now(), now()]);
        c = await db.one('SELECT * FROM conversations WHERE id=?', [r.insertId]);
        for (const uid of [...new Set(others)]) await db.run('INSERT IGNORE INTO conversation_participants(conversation_id,user_id,joined_at) VALUES(?,?,?)', [c.id, uid, now()]);
      } catch (e) {
        if (!(e && (e.code === 'ER_DUP_ENTRY' || /Duplicate entry/i.test(e.message || '')))) throw e;
        c = await db.one('SELECT * FROM conversations WHERE pair_key=?', [key]);
      }
    }
    await mustParticipate(c.id, user.id);
    return convOut(c, user.id);
  }

  async function messages(user, cid, after) {
    await mustParticipate(+cid, user.id);
    /* ?after= برقم صحيح فقط: قيمة غير رقمية كانت توصل NaN إلى سائق MySQL فيطلع 500 */
    const afterId = /^\d+$/.test(String(after == null ? '' : after)) ? +after : 0;
    const rows = afterId
      ? await db.q('SELECT m.*, u.name sender_name FROM conversation_messages m JOIN users u ON u.id=m.sender_id WHERE m.conversation_id=? AND m.id>? ORDER BY m.id LIMIT 200', [+cid, afterId])
      : await db.q('SELECT * FROM (SELECT m.*, u.name sender_name FROM conversation_messages m JOIN users u ON u.id=m.sender_id WHERE m.conversation_id=? ORDER BY m.id DESC LIMIT 100) x ORDER BY id', [+cid]);
    return {
      messages: rows.map(m => ({ id: m.id, conversationId: m.conversation_id, senderId: m.sender_id, senderName: m.sender_name, body: m.body, createdAt: m.created_at, mine: m.sender_id === user.id })),
      unread: await unreadOf(+cid, user.id)
    };
  }

  async function post(user, cid, b) {
    const c = await db.one('SELECT * FROM conversations WHERE id=?', [+cid]);
    if (!c) throw new HttpError(404, 'المحادثة غير موجودة');
    await mustParticipate(c.id, user.id);
    if (limited('msg:' + user.id, 20, 60000)) throw new HttpError(429, 'بعثت رسائل كتير، استنى شوية وحاول تاني');
    const body = clean(b.body);
    if (!body.length) throw bad('اكتب الرسالة الأول', 'body');
    const others = (await db.q('SELECT user_id FROM conversation_participants WHERE conversation_id=? AND user_id<>?', [c.id, user.id])).map(r => r.user_id);
    for (const uid of others) await authz.notBlocked(user.id, uid);
    const t = now();
    const r = await db.run('INSERT INTO conversation_messages(conversation_id,sender_id,body,created_at) VALUES(?,?,?,?)', [c.id, user.id, body, t]);
    await db.run('UPDATE conversations SET last_at=? WHERE id=?', [t, c.id]);
    const msg = { id: r.insertId, conversationId: c.id, senderId: user.id, senderName: user.name, body, createdAt: t, mine: false };
    realtime.toConversation(c.id, 'message:new', Object.assign({}, msg, { mine: false }));
    for (const uid of others) {
      realtime.toUser(uid, 'message:new', Object.assign({}, msg, { mine: false }));
      await notify.add({ userId: uid, type: 'community_message', title: 'رسالة من ' + user.name, body: body.slice(0, 120), link: '/community/messages?c=' + c.id, ref: 'msg:' + r.insertId });
    }
    return Object.assign({}, msg, { mine: true });
  }

  async function read(user, cid) {
    await mustParticipate(+cid, user.id);
    await db.run('UPDATE conversation_participants SET last_read_at=? WHERE conversation_id=? AND user_id=?', [now(), +cid, user.id]);
    realtime.toConversation(+cid, 'conversation:read', { conversationId: +cid, userId: user.id });
    return { unread: await unreadOf(+cid, user.id) };
  }

  /* الحظر */
  async function block(user, b) {
    const uid = +b.userId;
    if (!Number.isInteger(uid) || uid === user.id) throw bad('اختار لاعب صحيح');
    const target = await db.one("SELECT id FROM users WHERE id=? AND role='user'", [uid]);
    if (!target) throw new HttpError(404, 'اللاعب غير موجود');
    await db.run('INSERT IGNORE INTO user_blocks(blocker_id,blocked_id,created_at) VALUES(?,?,?)', [user.id, uid, now()]);
    return { ok: true };
  }
  async function unblock(user, uid) {
    const r = await db.run('DELETE FROM user_blocks WHERE blocker_id=? AND blocked_id=?', [user.id, +uid]);
    return { ok: true, removed: r.changes };
  }
  async function blocks(user) {
    const rows = await db.q('SELECT b.blocked_id, u.name, b.created_at FROM user_blocks b JOIN users u ON u.id=b.blocked_id WHERE b.blocker_id=? ORDER BY b.created_at DESC', [user.id]);
    return { blocks: rows.map(r => ({ userId: r.blocked_id, name: r.name, createdAt: r.created_at })) };
  }

  async function route(req, res, url, user) {
    const m = req.method, p = url.pathname;
    let mm;
    if (p === '/api/community/conversations' && m === 'GET') { authz.communityUser(user); return send(res, 200, await conversations(user)), true; }
    if (p === '/api/community/conversations' && m === 'POST') {
      authz.communityUser(user);
      if (limited('conv:' + user.id, 30, 3600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
      return send(res, 201, { conversation: await open(user, await readBody(req, 3000)) }), true;
    }
    if (m === 'GET' && (mm = p.match(/^\/api\/community\/conversations\/(\d+)\/messages$/))) { authz.communityUser(user); return send(res, 200, await messages(user, mm[1], url.searchParams.get('after'))), true; }
    if (m === 'POST' && (mm = p.match(/^\/api\/community\/conversations\/(\d+)\/messages$/))) { authz.communityUser(user); return send(res, 201, { message: await post(user, mm[1], await readBody(req, 4000)) }), true; }
    if (m === 'POST' && (mm = p.match(/^\/api\/community\/conversations\/(\d+)\/read$/))) { authz.communityUser(user); return send(res, 200, await read(user, mm[1])), true; }
    if (p === '/api/community/blocks' && m === 'GET') { authz.communityUser(user); return send(res, 200, await blocks(user)), true; }
    if (p === '/api/community/blocks' && m === 'POST') { authz.communityUser(user); return send(res, 201, await block(user, await readBody(req, 2000))), true; }
    if (m === 'DELETE' && (mm = p.match(/^\/api\/community\/blocks\/(\d+)$/))) { authz.communityUser(user); return send(res, 200, await unblock(user, mm[1])), true; }
    return false;
  }

  return { route, conversations, open, messages, post, read, block, unblock, blocks, unreadOf, clean, MAX_LEN };
};
