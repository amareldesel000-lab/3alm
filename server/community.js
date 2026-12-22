'use strict';
/* ============================================================================
   موجّه مجتمع الكورة — بيجمّع وحدات المراحل 2-8 في مكان واحد، وserver.js
   بيفوّض له أي مسار تحت /api/community أو /api/admin/community.
   كل وحدة بتستقبل نفس التبعيات المحقونة (زي باقي وحدات المشروع) + authz.
   ========================================================================== */
module.exports = function createCommunity(d) {
  const authz = require('./authz')(d);
  const dd = Object.assign({}, d, { authz });
  const players = require('./players')(dd);
  const teams = require('./teams')(dd);
  const finder = require('./finder')(Object.assign({}, dd, { teams }));
  const challenges = require('./challenges')(dd);
  const matches = require('./matches')(dd);
  const messaging = require('./messaging')(dd);
  const reports = require('./reports')(dd);

  /* عدّاد المجتمع: رسايل مش مقروءة + دعوات انضمام بانتظار رد اللاعب */
  async function unread(userId) {
    try {
      const c = await d.db.one("SELECT COUNT(*) n FROM conversation_messages m JOIN conversation_participants cp ON cp.conversation_id=m.conversation_id AND cp.user_id=? WHERE m.sender_id<>? AND (cp.last_read_at IS NULL OR m.created_at>cp.last_read_at)", [userId, userId]);
      const j = await d.db.one("SELECT COUNT(*) n FROM team_join_requests WHERE user_id=? AND status='pending' AND initiated_by='team'", [userId]);
      return (c ? c.n : 0) + (j ? j.n : 0);
    } catch (e) { return 0; }
  }

  /* بيرجّع true لو المسار اتعالج، وfalse لو مش من اختصاص المجتمع */
  async function route(req, res, url, user) {
    if (await players.route(req, res, url, user)) return true;
    if (await teams.route(req, res, url, user)) return true;
    if (await finder.route(req, res, url, user)) return true;
    if (await challenges.route(req, res, url, user)) return true;
    if (await matches.route(req, res, url, user)) return true;
    if (await messaging.route(req, res, url, user)) return true;
    if (await reports.route(req, res, url, user)) return true;
    return false;
  }
  return { route, authz, unread };
};
