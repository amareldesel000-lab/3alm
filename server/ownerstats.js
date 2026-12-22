'use strict';
/* ============================================================================
   إحصائيات صاحب الملعب — الإيرادات والحجوزات ونسبة الإشغال وتقييمات اللاعبين.
   ----------------------------------------------------------------------------
   • كل الأرقام من حجوزات ملاعبه هو بس (owner_id من الجلسة، مش من الطلب).
   • الإيراد = مجموع سعر الحجوزات المؤكدة في الفترة (تاريخ اللعب، مش تاريخ الحجز).
   • نسبة الإشغال = ساعات محجوزة ÷ ساعات متاحة (أيام الفترة × ساعات عمل كل ملعب).
   • المتوسط والتوزيع بيتحسبوا من stadium_reviews المخفية لأ (hidden=0).
   • أيام الفترة كلها بترجع حتى اللي مفيش فيها حجز (صفر) عشان الرسم البياني يبقى متصل.
   ========================================================================== */
module.exports = function createOwnerStats(d) {
  const { db, needRole, send, bad } = d;
  const DAY = 86400000;
  const iso = t => new Date(t).toISOString().slice(0, 10);

  async function stats(user, q) {
    needRole(user, 'owner', 'admin');
    const days = Math.min(180, Math.max(7, +(q && q.get('days')) || 30));
    const n = d.cairoNow();
    const to = n.date;
    const from = iso(Date.parse(to + 'T00:00:00Z') - (days - 1) * DAY);
    const stadiums = await db.q('SELECT id,name,price,open_hour,close_hour,published FROM stadiums WHERE owner_id=? ORDER BY created_at', [user.id]);
    if (!stadiums.length) return { days, from, to, totals: { revenue: 0, bookings: 0, cancelled: 0, avgTicket: 0, upcoming: 0, upcomingRevenue: 0, hours: 0 }, occupancy: { bookedHours: 0, availableHours: 0, pct: 0 }, daily: [], byStadium: [], topHours: [], reviews: { count: 0, avg: 0 } };
    const ids = stadiums.map(s => s.id);
    const ph = ids.map(() => '?').join(',');
    const rows = await db.q("SELECT b.id,b.stadium_id,b.date,b.hour,b.duration,b.price,b.status FROM bookings b WHERE b.stadium_id IN (" + ph + ') AND b.date BETWEEN ? AND ?', ids.concat([from, to]));
    const confirmed = rows.filter(r => r.status === 'confirmed');
    const revenue = confirmed.reduce((n2, r) => n2 + (+r.price || 0), 0);
    const hours = confirmed.reduce((n2, r) => n2 + (+r.duration || 1), 0);
    const byStadiumMap = new Map(stadiums.map(s => [s.id, { id: s.id, name: s.name, bookings: 0, revenue: 0, cancelled: 0, hours: 0 }]));
    const byDay = new Map(), byHour = new Map();
    for (let i = 0; i < days; i++) byDay.set(iso(Date.parse(from + 'T00:00:00Z') + i * DAY), { date: iso(Date.parse(from + 'T00:00:00Z') + i * DAY), bookings: 0, revenue: 0 });
    for (const r of rows) {
      const st = byStadiumMap.get(r.stadium_id);
      if (st) { if (r.status === 'confirmed') { st.bookings++; st.revenue += +r.price || 0; st.hours += +r.duration || 1; } else if (r.status === 'cancelled') st.cancelled++; }
      if (r.status !== 'confirmed') continue;
      const day = byDay.get(r.date); if (day) { day.bookings++; day.revenue += +r.price || 0; }
      const h = byHour.get(r.hour) || { hour: r.hour, bookings: 0, revenue: 0 };
      h.bookings++; h.revenue += +r.price || 0; byHour.set(r.hour, h);
    }
    /* ساعات متاحة: أيام الفترة × ساعات عمل الملعب (الملاعب غير المنشورة تُحسب برضه لأنها ملكه) */
    const availableHours = stadiums.reduce((n2, s) => n2 + Math.max(0, (s.close_hour || 24) - (s.open_hour || 0)) * days, 0);
    const today = n.date;
    /* الحجوزات القادمة (من النهارده ورايح) بتتحسب لوحدها: مش إيراد اتحقق لسه، لكن صاحب الملعب محتاج يعرفها */
    const up = await db.one("SELECT COUNT(*) c, COALESCE(SUM(b.price),0) v FROM bookings b JOIN stadiums s ON s.id=b.stadium_id WHERE s.owner_id=? AND b.status='confirmed' AND b.date>=?", [user.id, today]);
    const upcoming = up ? up.c : 0, upcomingRevenue = Number(up ? up.v : 0) || 0;
    const rv = await db.one('SELECT COUNT(*) c, AVG(r.rating) a FROM stadium_reviews r JOIN stadiums s ON s.id=r.stadium_id WHERE s.owner_id=? AND r.hidden=0', [user.id]);
    const perStadiumReviews = await db.q('SELECT r.stadium_id, COUNT(*) c, AVG(r.rating) a FROM stadium_reviews r JOIN stadiums s ON s.id=r.stadium_id WHERE s.owner_id=? AND r.hidden=0 GROUP BY r.stadium_id', [user.id]);
    const rvMap = new Map(perStadiumReviews.map(r => [r.stadium_id, { count: r.c, avg: r.a ? Math.round(r.a * 10) / 10 : 0 }]));
    return {
      days, from, to,
      totals: { revenue, bookings: confirmed.length, cancelled: rows.filter(r => r.status === 'cancelled').length, avgTicket: confirmed.length ? Math.round(revenue / confirmed.length) : 0, upcoming, upcomingRevenue, hours },
      occupancy: { bookedHours: hours, availableHours, pct: availableHours ? Math.round((hours / availableHours) * 1000) / 10 : 0 },
      daily: [...byDay.values()],
      byStadium: [...byStadiumMap.values()].map(x => Object.assign(x, { reviews: rvMap.get(x.id) || { count: 0, avg: 0 } })),
      topHours: [...byHour.values()].sort((a, b2) => b2.bookings - a.bookings || a.hour - b2.hour).slice(0, 6),
      reviews: { count: rv ? rv.c : 0, avg: rv && rv.a ? Math.round(rv.a * 10) / 10 : 0 }
    };
  }

  async function route(req, res, url, user) {
    if (req.method === 'GET' && url.pathname === '/api/owner/stats') { send(res, 200, await stats(user, url.searchParams)); return true; }
    return false;
  }

  return { route, stats };
};
