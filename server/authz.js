'use strict';
/* ============================================================================
   صلاحيات مجتمع الكورة (المرحلة 2) — مكان واحد لكل فحوص الصلاحية.
   ----------------------------------------------------------------------------
   المبدأ: كل مسار مجتمعي بيبدأ من هنا. الواجهة بتخفي الأزرار، والقرار الحقيقي هنا:
     • communityUser: المجتمع للاعبي الكورة (role='user'). حسابات أصحاب الملاعب
       والمسؤول ممنوعة إلا في مسارات المراجعة.
     • captainOf: الكابتن بس يقدر يدعو، يوافق، يشيل عضو، يعدّل بيانات الفريق،
       ويقبل التحديات. العضوية العادية مش كفاية.
     • memberOf: العضوية النشطة.
     • notBlocked: الحظر بيمنع الطلبات والرسايل في الاتجاهين.
   وكمان: publicPlayer/publicTeam بيطلّعوا البيانات العامة فقط. مفيش بريد ولا
   تليفون ولا أي وسيلة تواصل في أي استجابة لأي حد غير صاحب الحساب نفسه.
   ========================================================================== */
module.exports = function createAuthz(d) {
  const { db, HttpError } = d;

  function communityUser(u) {
    if (!u) throw new HttpError(401, 'يجب تسجيل الدخول أولًا');
    if (u.role !== 'user') throw new HttpError(403, 'المجتمع للاعبي الكورة فقط، ادخل بحساب لاعب');
    return u;
  }

  async function teamById(id) {
    const t = await db.one('SELECT * FROM teams WHERE id=?', [String(id || '')]);
    if (!t) throw new HttpError(404, 'الفريق غير موجود');
    return t;
  }
  async function activeTeam(id) {
    const t = await teamById(id);
    if (t.status !== 'active') throw new HttpError(409, 'الفريق مش نشط حاليًا');
    return t;
  }
  async function memberOf(teamId, userId) {
    return await db.one("SELECT * FROM team_members WHERE team_id=? AND user_id=? AND status='active'", [teamId, userId]);
  }
  async function captainOf(teamId, userId) {
    const m = await memberOf(teamId, userId);
    if (!m || m.role !== 'captain') throw new HttpError(403, 'الخطوة دي لكابتن الفريق فقط');
    return m;
  }
  async function isCaptain(teamId, userId) {
    const m = await memberOf(teamId, userId);
    return !!(m && m.role === 'captain');
  }
  async function blockedEither(a, b) {
    if (!a || !b || a === b) return false;
    return !!(await db.one('SELECT 1 x FROM user_blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)', [a, b, b, a]));
  }
  async function notBlocked(a, b) {
    if (await blockedEither(a, b)) throw new HttpError(403, 'مش ممكن تكمل: فيه حظر بينكم');
  }

  /* اللاعب كما يراه غيره: بدون بريد ولا تليفون ولا أي بيانات اتصال */
  function publicPlayer(row, teams) {
    if (!row) return null;
    return {
      userId: row.user_id, name: row.name, position: row.position || null, level: row.level || 'average',
      format: row.format || '7', location: row.location || '', daysMask: row.days_mask == null ? 127 : row.days_mask,
      hourFrom: row.hour_from == null ? 16 : row.hour_from, hourTo: row.hour_to == null ? 23 : row.hour_to,
      bio: row.bio || '', avatar: row.avatar_key || null, looking: !!row.looking,
      teams: teams || []
    };
  }
  /* الفريق كما يراه أي لاعب مسجل */
  function publicTeam(r, extra) {
    return Object.assign({
      id: r.id, name: r.name, description: r.description || '', location: r.location || '',
      level: r.level, rating: r.rating, ratedMatches: r.rated_matches || 0, format: r.format, size: r.size,
      logo: r.logo_key || null, status: r.status, createdAt: r.created_at,
      ownerId: r.owner_id, ownerName: r.owner_name || null, members: r.members == null ? undefined : r.members
    }, extra || {});
  }

  return { communityUser, teamById, activeTeam, memberOf, captainOf, isCaptain, blockedEither, notBlocked, publicPlayer, publicTeam };
};
