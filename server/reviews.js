'use strict';
/* ============================================================================
   تقييمات الملاعب — اللاعب يقيّم الملعب بعد ما يلعب فيه فعلاً.
   ----------------------------------------------------------------------------
   • التقييم مربوط بحجز مؤكد انتهى موعده لنفس اللاعب ونفس الملعب.
     القيد uniq_review_booking بيمنع أكتر من تقييم واحد لكل حجز، حتى لو
     اتبعت الطلب مرتين في نفس اللحظة.
   • القراءة عامة (أي زائر يشوف التقييمات ومتوسطها)، والكتابة للاعب صاحب الحجز.
   • صاحب الملعب يشوف تقييمات ملاعبه في لوحته. الإخفاء إشراف فقط (المسؤول).
   • عمود stadiums.rating القديم مايتغيّرش: المتوسط بيتحسب من التقييمات نفسها،
     فالسلوك القديم للموقع (النجوم الثابتة) بيفضل زي ما هو.
   ========================================================================== */
module.exports = function createReviews(d) {
  const { db, now, HttpError, bad, send, readBody, needRole, limited } = d;

  const clean = v => (typeof v === 'string' ? v.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : '');
  const firstName = n => String(n || '').trim().split(/\s+/)[0] || 'لاعب';

  async function summary(stadiumId) {
    const rows = await db.q('SELECT rating, COUNT(*) n FROM stadium_reviews WHERE stadium_id=? AND hidden=0 GROUP BY rating', [stadiumId]);
    const dist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let count = 0, sum = 0;
    rows.forEach(r => { dist[r.rating] = r.n; count += r.n; sum += r.rating * r.n; });
    return { count, avg: count ? Math.round((sum / count) * 10) / 10 : 0, dist };
  }

  async function listPublic(stadiumId, q) {
    const lim = Math.min(50, Math.max(1, +q.get('limit') || 20)), off = Math.max(0, +q.get('offset') || 0);
    const s = await db.one('SELECT id,name FROM stadiums WHERE id=?', [String(stadiumId)]);
    if (!s) throw new HttpError(404, 'الملعب غير موجود');
    const rows = await db.q('SELECT r.id,r.rating,r.comment,r.created_at,u.name FROM stadium_reviews r JOIN users u ON u.id=r.user_id WHERE r.stadium_id=? AND r.hidden=0 ORDER BY r.created_at DESC, r.id DESC LIMIT ' + lim + ' OFFSET ' + off, [s.id]);
    const sum = await summary(s.id);
    return {
      stadium: { id: s.id, name: s.name }, summary: sum, limit: lim, offset: off,
      reviews: rows.map(r => ({ id: r.id, name: firstName(r.name), rating: r.rating, comment: r.comment, createdAt: r.created_at }))
    };
  }

  /* إنشاء تقييم: حجز مؤكد + انتهى موعده + نفس الملعب + مرة واحدة */
  async function create(user, stadiumId, b) {
    if (!user) throw new HttpError(401, 'يجب تسجيل الدخول أولًا');
    const sid = String(stadiumId || '');
    const bookingId = typeof b.bookingId === 'string' ? b.bookingId.trim() : '';
    if (!bookingId) throw bad('اختار الحجز اللي لعبت بيه', 'bookingId');
    const rating = +b.rating;
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw bad('التقييم من 1 إلى 5', 'rating');
    const comment = clean(b.comment).slice(0, 600);
    const bk = await db.one('SELECT * FROM bookings WHERE id=?', [bookingId]);
    if (!bk || bk.user_id !== user.id) throw new HttpError(404, 'الحجز غير موجود');
    if (bk.stadium_id !== sid) throw bad('الحجز ده مش على الملعب ده', 'bookingId');
    if (bk.status !== 'confirmed') throw new HttpError(409, 'التقييم بعد حجز مؤكد فقط');
    if (d.wall(bk.date, bk.hour) > d.cairoNow().wall) throw new HttpError(409, 'التقييم بعد ما تلعب في الملعب');
    const exists = await db.one('SELECT 1 x FROM stadium_reviews WHERE booking_id=?', [bk.id]);
    if (exists) throw new HttpError(409, 'الحجز ده اتقيّم بالفعل');
    try {
      await db.run('INSERT INTO stadium_reviews(stadium_id,user_id,booking_id,rating,comment,hidden,created_at) VALUES(?,?,?,?,?,0,?)', [sid, user.id, bk.id, rating, comment, now()]);
    } catch (e) {
      if (e && (e.code === 'ER_DUP_ENTRY' || /Duplicate entry/i.test(e.message || ''))) throw new HttpError(409, 'الحجز ده اتقيّم بالفعل');
      throw e;
    }
    return { ok: true, summary: await summary(sid), review: { rating, comment, createdAt: now(), name: firstName(user.name) } };
  }

  /* لوحة صاحب الملعب: تقييمات ملاعبه + المتوسط لكل ملعب */
  async function ownerReviews(user, q) {
    needRole(user, 'owner', 'admin');
    const stadiums = await db.q('SELECT id,name FROM stadiums WHERE owner_id=? ORDER BY created_at', [user.id]);
    const out = [];
    for (const s of stadiums) {
      const sum = await summary(s.id);
      const rows = await db.q('SELECT r.id,r.rating,r.comment,r.created_at,r.hidden,u.name FROM stadium_reviews r JOIN users u ON u.id=r.user_id WHERE r.stadium_id=? ORDER BY r.created_at DESC, r.id DESC LIMIT 20', [s.id]);
      out.push({
        stadiumId: s.id, stadiumName: s.name, summary: sum,
        reviews: rows.map(r => ({ id: r.id, name: firstName(r.name), rating: r.rating, comment: r.comment, createdAt: r.created_at, hidden: !!r.hidden }))
      });
    }
    const total = out.reduce((n, x) => n + x.summary.count, 0);
    const weighted = out.reduce((n, x) => n + x.summary.avg * x.summary.count, 0);
    return { stadiums: out, total, avg: total ? Math.round((weighted / total) * 10) / 10 : 0 };
  }

  /* المسار العام: /api/stadiums/:id/reviews */
  async function route(req, res, url, user) {
    const m = req.method, p = url.pathname;
    let mm;
    if ((mm = p.match(/^\/api\/stadiums\/([A-Za-z0-9_-]{1,40})\/reviews$/))) {
      if (m === 'GET') return send(res, 200, await listPublic(mm[1], url.searchParams)), true;
      if (m === 'POST') {
        if (limited('rv:' + (user ? user.id : 'x'), 20, 3600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
        return send(res, 201, await create(user, mm[1], await readBody(req, 4000))), true;
      }
    }
    return false;
  }

  async function hide(user, id, hideIt) {
    needRole(user, 'admin');
    const r = await db.one('SELECT * FROM stadium_reviews WHERE id=?', [+id]);
    if (!r) throw new HttpError(404, 'التقييم غير موجود');
    await db.run('UPDATE stadium_reviews SET hidden=? WHERE id=?', [hideIt ? 1 : 0, r.id]);
    return { ok: true, hidden: !!hideIt };
  }

  return { route, ownerReviews, summary, listPublic, create, hide, firstName };
};
