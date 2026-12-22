'use strict';
/* ============================================================================
   Socket.io (المرحلة 7) — طبقة تحديث فوري فوق نفس خادم http.
   ----------------------------------------------------------------------------
   • نفس المصادقة: كوكي الجلسة sid المجزّأ، ونفس استعلام sessionUser.
     مفيش نظام توكن ثاني ومفيش طريقة لتجاوز needRole.
   • نفس حماية CSRF: فحص Origin مقابل Host وقت الاتصال، لأن /api بيتفحص في
     server.js لكن الـsocket بيدخل من مسار تاني.
   • الواجهة بتفضل شغالة بالـpolling زي اليوم، فالـsocket تحسين سرعة فقط؛
     لو الشبكة أو الـproxy منعه، الموقع مايتكسرش.
   • لو الحزمة socket.io مش متثبتة، الملف بيشتغل بدون أي أخطاء (بس مفيش بث فوري).
   ========================================================================== */
const crypto = require('crypto');

module.exports = function createRealtime(d) {
  const { db, now } = d;
  const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
  let io = null, Server = null;
  /* اختيارية: المشروع بيشتغل من غيرها. socket.io v4 بتصدّر الكلاس نفسه أو { Server }. */
  try {
    const m = require('socket.io');
    /* socket.io v4 بتصدّر دالة غلاف غير قابلة للإنشاء، والكلاس الحقيقي في m.Server */
    Server = (m && typeof m.Server === 'function') ? m.Server : (typeof m === 'function' && m.prototype ? m : null);
  } catch (e) { Server = null; }

  const cookieOf = header => {
    const out = {};
    String(header || '').split(';').forEach(part => { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); });
    return out;
  };

  async function userFromHandshake(hs) {
    const sid = cookieOf(hs.headers && hs.headers.cookie).sid;
    if (!sid || !/^[a-f0-9]{64}$/.test(sid)) return null;
    return await db.one("SELECT u.id,u.name,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.status='active'", [sha(sid), now()]);
  }

  function sameOrigin(hs) {
    const origin = hs.headers && hs.headers.origin;
    if (!origin) return true;                       // نفس الأصل بدون Origin (عملاء غير متصفح)
    const host = hs.headers.host;
    try { return new URL(origin).host === host; } catch (e) { return false; }
  }

  function attach(server) {
    if (!Server) { console.log('[البث] socket.io غير مثبتة — التحديث الفوري متوقف والتطبيق شغال عادي'); return null; }
    io = new Server(server, { serveClient: false, maxHttpBufferSize: 1e5, cors: { origin: false } });
    io.use(async (socket, next) => {
      if (!sameOrigin(socket.handshake)) return next(new Error('origin'));
      const u = await userFromHandshake(socket.handshake).catch(() => null);
      if (!u) return next(new Error('auth'));
      socket.data.user = u;
      next();
    });
    io.on('connection', socket => {
      const u = socket.data.user;
      socket.join('user:' + u.id);
      /* الانضمام لغرفة محادثة: بعد التحقق من صف في conversation_participants */
      socket.on('conv:join', async id => {
        const cid = +id;
        if (!Number.isInteger(cid)) return;
        const p = await db.one('SELECT 1 x FROM conversation_participants WHERE conversation_id=? AND user_id=?', [cid, u.id]).catch(() => null);
        if (p) socket.join('conv:' + cid);
      });
      socket.on('conv:leave', id => { const cid = +id; if (Number.isInteger(cid)) socket.leave('conv:' + cid); });
    });
    console.log('[البث] socket.io شغالة على نفس الخادم');
    return io;
  }

  function toUser(userId, event, payload) { if (io) io.to('user:' + userId).emit(event, payload); }
  function toConversation(id, event, payload) { if (io) io.to('conv:' + id).emit(event, payload); }
  const enabled = () => !!io;

  return { attach, toUser, toConversation, enabled, userFromHandshake, sameOrigin };
};
