'use strict';
/* محادثات مباشرة بين اللاعب وصاحب الملعب: محادثة واحدة لكل (لاعب، صاحب ملعب).
   بدون WebSocket: الواجهة تسأل كل 5 ثوانٍ وهي مفتوحة.
   كل الاستعلامات async (MySQL). جداول chat_threads / chat_messages تُنشأ في db.migrate(). */
module.exports = function createChat(d) {
  const { db, now, HttpError, bad, send, readBody, needRole, limited } = d;

  const MAX_LEN = 1000;
  /* إزالة أي وسوم HTML ورموز تحكم: النص يُخزَّن نصًا عاديًا ويُعرض بـ React (تهريب تلقائي) */
  const clean = v => typeof v === 'string'
    ? v.replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[ \t]{2,}/g, ' ').trim().slice(0, MAX_LEN)
    : '';

  const threadById = id => db.one('SELECT * FROM chat_threads WHERE id=?', [+id]);
  async function mine(user, id) {
    const t = await threadById(id);
    if (!t) throw new HttpError(404, 'المحادثة غير موجودة');
    if (user.role !== 'admin' && t.player_id !== user.id && t.owner_id !== user.id) throw new HttpError(403, 'ليست لديك صلاحية للوصول لهذه المحادثة');
    return t;
  }
  const unreadOf = async (threadId, userId) => (await db.one('SELECT COUNT(*) n FROM chat_messages WHERE thread_id=? AND sender_id<>? AND read_at IS NULL', [threadId, userId])).n;

  async function totalUnread(user) {
    try {
      return (await db.one('SELECT COUNT(*) n FROM chat_messages m JOIN chat_threads t ON t.id=m.thread_id WHERE m.sender_id<>? AND m.read_at IS NULL AND (t.player_id=? OR t.owner_id=?)', [user.id, user.id, user.id])).n;
    } catch (e) { return 0; }
  }

  async function threads(user) {
    const rows = user.role === 'admin'
      ? await db.q('SELECT t.* FROM chat_threads t ORDER BY t.last_at DESC LIMIT 100')
      : await db.q('SELECT t.* FROM chat_threads t WHERE t.player_id=? OR t.owner_id=? ORDER BY t.last_at DESC LIMIT 100', [user.id, user.id]);
    const out = [];
    for (const t of rows) {
      const other = (await db.one('SELECT id,name,role FROM users WHERE id=?', [t.player_id === user.id ? t.owner_id : t.player_id])) || { id: 0, name: '—', role: 'user' };
      const last = await db.one('SELECT body,created_at FROM chat_messages WHERE thread_id=? ORDER BY id DESC LIMIT 1', [t.id]);
      const st = t.stadium_id ? await db.one('SELECT name FROM stadiums WHERE id=?', [t.stadium_id]) : null;
      const player = await db.one('SELECT name FROM users WHERE id=?', [t.player_id]);
      const owner = await db.one('SELECT name FROM users WHERE id=?', [t.owner_id]);
      out.push({ id: t.id, playerId: t.player_id, ownerId: t.owner_id, playerName: player ? player.name : '—', ownerName: owner ? owner.name : '—',
        withName: other.name, withRole: other.role, stadiumId: t.stadium_id, stadiumName: st ? st.name : null,
        lastBody: last ? last.body : '', lastAt: last ? last.created_at : t.last_at, unread: await unreadOf(t.id, user.id), createdAt: t.created_at });
    }
    return out;
  }

  async function openThread(user, opts = {}) {
    if (user.role !== 'user') throw new HttpError(403, 'المحادثة تبدأ من حساب لاعب');
    let sid = null, owner = null;
    if (opts.stadiumId) {   // من صفحة الملعب: صاحب الملعب يُستنتج من الملعب نفسه
      const s = await db.one('SELECT id,owner_id FROM stadiums WHERE id=?', [String(opts.stadiumId)]);
      if (s && s.owner_id) { sid = s.id; owner = await db.one("SELECT id,name,role FROM users WHERE id=? AND role='owner'", [s.owner_id]); }
    }
    if (!owner && opts.ownerId) owner = await db.one("SELECT id,name,role FROM users WHERE id=? AND role='owner'", [+opts.ownerId]);
    if (!owner) throw new HttpError(404, 'صاحب الملعب غير موجود');
    let t = await db.one('SELECT * FROM chat_threads WHERE player_id=? AND owner_id=?', [user.id, owner.id]);
    if (!t) {
      const r = await db.run('INSERT INTO chat_threads(player_id,owner_id,stadium_id,created_at,last_at) VALUES(?,?,?,?,?)', [user.id, owner.id, sid, now(), now()]);
      t = await threadById(r.insertId);
    } else if (sid && t.stadium_id !== sid) await db.run('UPDATE chat_threads SET stadium_id=? WHERE id=?', [sid, t.id]);
    return (await threads(user)).find(x => x.id === t.id) || { id: t.id };
  }

  async function messages(user, id, after) {
    const t = await mine(user, id);
    /* ?after= برقم صحيح فقط: قيمة غير رقمية كانت توصل NaN إلى سائق MySQL فيطلع 500 */
    const afterId = /^\d+$/.test(String(after == null ? '' : after)) ? +after : 0;
    const rows = afterId
      ? await db.q('SELECT m.*, u.name sender_name FROM chat_messages m JOIN users u ON u.id=m.sender_id WHERE m.thread_id=? AND m.id>? ORDER BY m.id LIMIT 200', [t.id, afterId])
      : await db.q('SELECT * FROM (SELECT m.*, u.name sender_name FROM chat_messages m JOIN users u ON u.id=m.sender_id WHERE m.thread_id=? ORDER BY m.id DESC LIMIT 200) x ORDER BY id', [t.id]);
    return { thread: (await threads(user)).find(x => x.id === t.id) || { id: t.id }, messages: rows.map(m => ({ id: m.id, threadId: m.thread_id, senderId: m.sender_id, senderName: m.sender_name, body: m.body, readAt: m.read_at || null, createdAt: m.created_at, mine: m.sender_id === user.id })) };
  }

  async function post(user, id, bodyRaw) {
    const t = await mine(user, id);
    if (user.role === 'admin') throw new HttpError(403, 'المسؤول يقرأ المحادثات للمراجعة فقط');
    if (limited('chat:' + user.id, 20, 60000)) throw new HttpError(429, 'بعثت رسائل كتير، استنى شوية وحاول تاني');
    const body = clean(bodyRaw);
    if (body.length < 1) throw bad('اكتب الرسالة الأول', 'body');
    const t2 = now();
    const r = await db.run('INSERT INTO chat_messages(thread_id,sender_id,body,created_at) VALUES(?,?,?,?)', [t.id, user.id, body, t2]);
    await db.run('UPDATE chat_threads SET last_at=? WHERE id=?', [t2, t.id]);
    const me = await db.one('SELECT name FROM users WHERE id=?', [user.id]);
    return { id: r.insertId, threadId: t.id, senderId: user.id, senderName: me ? me.name : '', body, readAt: null, createdAt: t2, mine: true };
  }

  async function read(user, id) {
    const t = await mine(user, id);
    await db.run('UPDATE chat_messages SET read_at=? WHERE thread_id=? AND sender_id<>? AND read_at IS NULL', [now(), t.id, user.id]);
    return { unread: await unreadOf(t.id, user.id), total: await totalUnread(user) };
  }

  return { threads, openThread, messages, post, read, totalUnread, unreadOf, MAX_LEN };
};
