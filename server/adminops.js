'use strict';
/* ============================================================================
   عمليات الإدارة الموسّعة (المرحلة 10): إشراف الفرق واللاعبين، إحصائيات
   المنصة، وسجل النشاط.
   ----------------------------------------------------------------------------
   • كل مسار هنا للمسؤول فقط (needRole)، والقرار بيتسجل في activity_log
     بمن عمله ووقته — السجل للقراءة فقط، مفيش مسار بيعدّل فيه أو يمسحه.
   • إيقاف فريق = teams.status='banned' (القيمة موجودة في الجدول من الأصل)،
     فالفريق الموقوف مايقدرش يتحدى ولا يتقبل تحديات ولا يظهر في البحث
     (authz.activeTeam بترفضه، وfinder بيفلتر على status='active').
   • إخفاء لاعب = players.visibility='hidden' (نفس القيمة المستخدمة في
     إعدادات اللاعب نفسه)، فبروفايله مايظهرش في البحث.
   • مفيش حذف نهائي من هنا: الإخفاء والإيقاف قابلين للرجوع، والحذف له مساراته
     القديمة في لوحة التحكم اللي بتمسح كل شيء في معاملة واحدة.
   ========================================================================== */
module.exports = function createAdminOps(d) {
  const { db, now, HttpError, bad, send, readBody, needRole, notify } = d;
  const PAGE_MAX = 100;

  /* كتابة سطر في سجل النشاط — آمنة: فشلها مايوقفش العملية الأصلية */
  async function audit(actorId, action, targetType, targetId, meta) {
    try {
      let m = '';
      if (meta) { try { m = JSON.stringify(meta).slice(0, 600); } catch (e) { m = ''; } }
      await db.run('INSERT INTO activity_log(actor_id,action,target_type,target_id,meta,created_at) VALUES(?,?,?,?,?,?)',
        [actorId || null, String(action).slice(0, 60), String(targetType || '').slice(0, 30), String(targetId || '').slice(0, 64), m, now()]);
      return true;
    } catch (e) { console.error('[سجل النشاط] تعذّر التسجيل:', e.message); return false; }
  }

  async function activity(user, q) {
    needRole(user, 'admin');
    const lim = Math.min(PAGE_MAX, Math.max(1, +q.get('limit') || 50)), off = Math.max(0, +q.get('offset') || 0);
    const action = (q.get('action') || '').trim();
    const where = action ? ' WHERE a.action=?' : '', p = action ? [action] : [];
    const total = (await db.one('SELECT COUNT(*) n FROM activity_log a' + where, p)).n;
    const rows = await db.q('SELECT a.*, u.name actor_name, u.role actor_role FROM activity_log a LEFT JOIN users u ON u.id=a.actor_id' + where + ' ORDER BY a.created_at DESC, a.id DESC LIMIT ' + lim + ' OFFSET ' + off, p);
    return {
      items: rows.map(r => ({ id: r.id, action: r.action, actorId: r.actor_id, actorName: r.actor_name || '—', actorRole: r.actor_role || null, targetType: r.target_type, targetId: r.target_id, meta: r.meta, createdAt: r.created_at })),
      total, limit: lim, offset: off
    };
  }

  async function platformStats(user) {
    needRole(user, 'admin');
    const one = async (sql, p) => (await db.one(sql, p || [])).n || 0;
    const avg = await db.one('SELECT AVG(rating) a, COUNT(*) c FROM stadium_reviews WHERE hidden=0');
    return {
      players: await one("SELECT COUNT(*) n FROM users WHERE role='user'"),
      owners: await one("SELECT COUNT(*) n FROM users WHERE role='owner'"),
      suspended: await one("SELECT COUNT(*) n FROM users WHERE status='suspended'"),
      teams: await one('SELECT COUNT(*) n FROM teams'),
      bannedTeams: await one("SELECT COUNT(*) n FROM teams WHERE status='banned'"),
      hiddenPlayers: await one("SELECT COUNT(*) n FROM players WHERE visibility='hidden'"),
      matches: await one('SELECT COUNT(*) n FROM matches'),
      played: await one("SELECT COUNT(*) n FROM matches WHERE status='played'"),
      challenges: await one('SELECT COUNT(*) n FROM match_requests'),
      conversations: await one('SELECT COUNT(*) n FROM conversations'),
      messages: await one('SELECT COUNT(*) n FROM conversation_messages'),
      reportsOpen: await one("SELECT COUNT(*) n FROM reports WHERE status='open'"),
      reportsTotal: await one('SELECT COUNT(*) n FROM reports'),
      reviews: avg ? avg.c : 0, reviewsAvg: avg && avg.a ? Math.round(avg.a * 10) / 10 : 0,
      jobsPending: await one("SELECT COUNT(*) n FROM scheduled_jobs WHERE status='pending'"),
      jobsMissed: await one("SELECT COUNT(*) n FROM scheduled_jobs WHERE status='missed'")
    };
  }

  async function teams(user, q) {
    needRole(user, 'admin');
    const lim = Math.min(PAGE_MAX, Math.max(1, +q.get('limit') || 50)), off = Math.max(0, +q.get('offset') || 0);
    const search = (q.get('q') || '').trim().slice(0, 80), status = (q.get('status') || '').trim();
    const where = [], p = [];
    if (search) { where.push('(t.name LIKE ? OR t.location LIKE ?)'); p.push('%' + search + '%', '%' + search + '%'); }
    if (['active', 'archived', 'banned'].includes(status)) { where.push('t.status=?'); p.push(status); }
    const w = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const total = (await db.one('SELECT COUNT(*) n FROM teams t' + w, p)).n;
    const rows = await db.q(`SELECT t.*, u.name captain_name,
        (SELECT COUNT(*) FROM team_members m WHERE m.team_id=t.id AND m.status='active') members,
        (SELECT COUNT(*) FROM matches mt WHERE (mt.home_team_id=t.id OR mt.away_team_id=t.id)) matches,
        (SELECT COUNT(*) FROM reports rp WHERE rp.target_type='team' AND rp.target_id=t.id AND rp.status='open') reports
      FROM teams t JOIN users u ON u.id=t.owner_id` + w + ' ORDER BY t.created_at DESC LIMIT ' + lim + ' OFFSET ' + off, p);
    return {
      teams: rows.map(r => ({ id: r.id, name: r.name, location: r.location, level: r.level, rating: r.rating, ratedMatches: r.rated_matches, format: r.format, status: r.status, captainId: r.owner_id, captainName: r.captain_name, members: r.members, matches: r.matches, openReports: r.reports, createdAt: r.created_at })),
      total, limit: lim, offset: off
    };
  }

  async function setTeamStatus(user, id, status, reason) {
    needRole(user, 'admin');
    const t = await db.one('SELECT * FROM teams WHERE id=?', [String(id)]);
    if (!t) throw new HttpError(404, 'الفريق غير موجود');
    if (t.status === status) return { ok: true, status };
    await db.run('UPDATE teams SET status=?, updated_at=? WHERE id=?', [status, now(), t.id]);
    await audit(user.id, status === 'banned' ? 'team.ban' : 'team.unban', 'team', t.id, { name: t.name, reason: String(reason || '').slice(0, 200) });
    if (status === 'banned') {
      await notify.add({ userId: t.owner_id, type: 'community_moderation', title: 'تم إيقاف فريقك', body: 'فريق ' + t.name + ' اتوقف بعد مراجعة الإدارة' + (reason ? ' — السبب: ' + String(reason).slice(0, 120) : ''), link: '/community', ref: 'ban:' + t.id + ':' + now() });
    } else {
      await notify.add({ userId: t.owner_id, type: 'community_moderation', title: 'تم إرجاع فريقك', body: 'فريق ' + t.name + ' رجع نشط من جديد.', link: '/community', ref: 'unban:' + t.id + ':' + now() });
    }
    return { ok: true, status };
  }

  async function players(user, q) {
    needRole(user, 'admin');
    const lim = Math.min(PAGE_MAX, Math.max(1, +q.get('limit') || 50)), off = Math.max(0, +q.get('offset') || 0);
    const search = (q.get('q') || '').trim().slice(0, 80);
    const where = ["u.role='user'"], p = [];
    if (search) { where.push('(u.name LIKE ? OR u.email LIKE ? OR p.location LIKE ?)'); p.push('%' + search + '%', '%' + search + '%', '%' + search + '%'); }
    const w = ' WHERE ' + where.join(' AND ');
    const total = (await db.one('SELECT COUNT(*) n FROM users u LEFT JOIN players p ON p.user_id=u.id' + w, p)).n;
    const rows = await db.q(`SELECT u.id,u.name,u.email,u.phone,u.status,u.created_at,p.position,p.level,p.location,p.visibility,
        (SELECT COUNT(*) FROM reports rp WHERE rp.target_type='user' AND rp.target_id=u.id AND rp.status='open') reports,
        (SELECT COUNT(*) FROM team_members m WHERE m.user_id=u.id AND m.status='active') teams
      FROM users u LEFT JOIN players p ON p.user_id=u.id` + w + ' ORDER BY u.created_at DESC LIMIT ' + lim + ' OFFSET ' + off, p);
    return {
      players: rows.map(r => ({ id: r.id, name: r.name, email: r.email, phone: r.phone, status: r.status, position: r.position || null, level: r.level || null, location: r.location || '', hidden: r.visibility === 'hidden', teams: r.teams, openReports: r.reports, createdAt: r.created_at })),
      total, limit: lim, offset: off
    };
  }

  async function setPlayerHidden(user, id, hide) {
    needRole(user, 'admin');
    const u = await db.one("SELECT id,name FROM users WHERE id=? AND role='user'", [+id]);
    if (!u) throw new HttpError(404, 'اللاعب غير موجود');
    const p = await db.one('SELECT user_id FROM players WHERE user_id=?', [u.id]);
    if (!p) throw new HttpError(409, 'اللاعب ده لسه مكمّلش ملفه في المجتمع');
    await db.run('UPDATE players SET visibility=?, updated_at=? WHERE user_id=?', [hide ? 'hidden' : 'public', now(), u.id]);
    await audit(user.id, hide ? 'player.hide' : 'player.show', 'user', u.id, { name: u.name });
    await notify.add({ userId: u.id, type: 'community_moderation', title: hide ? 'تم إخفاء ملفك الشخصي' : 'ملفك الشخصي رجع ظاهر', body: hide ? 'ملفك في المجتمع اتخفي بعد مراجعة الإدارة. تقدر تتواصل مع الدعم لو في اعتراض.' : 'ملفك في المجتمع رجع ظاهر للاعبين تاني.', link: '/community/profile', ref: 'hide:' + u.id + ':' + now() });
    return { ok: true, hidden: !!hide };
  }

  async function setReviewHidden(user, id, hide) {
    needRole(user, 'admin');
    const r = await db.one('SELECT * FROM stadium_reviews WHERE id=?', [+id]);
    if (!r) throw new HttpError(404, 'التقييم غير موجود');
    await db.run('UPDATE stadium_reviews SET hidden=? WHERE id=?', [hide ? 1 : 0, r.id]);
    await audit(user.id, hide ? 'review.hide' : 'review.show', 'stadium', r.stadium_id, { reviewId: r.id });
    return { ok: true, hidden: !!hide };
  }

  async function route(req, res, url, user) {
    const m = req.method, p = url.pathname;
    let mm;
    if (m === 'GET' && p === '/api/admin/activity') return send(res, 200, await activity(user, url.searchParams)), true;
    if (m === 'GET' && p === '/api/admin/community/stats') return send(res, 200, await platformStats(user)), true;
    if (m === 'GET' && p === '/api/admin/community/teams') return send(res, 200, await teams(user, url.searchParams)), true;
    if (m === 'GET' && p === '/api/admin/community/players') return send(res, 200, await players(user, url.searchParams)), true;
    if (m === 'POST' && (mm = p.match(/^\/api\/admin\/community\/teams\/(TM-[A-F0-9]+)\/(ban|unban)$/))) {
      const b = await readBody(req, 2000);
      return send(res, 200, await setTeamStatus(user, mm[1], mm[2] === 'ban' ? 'banned' : 'active', b && b.reason)), true;
    }
    if (m === 'POST' && (mm = p.match(/^\/api\/admin\/community\/players\/(\d+)\/(hide|show)$/))) return send(res, 200, await setPlayerHidden(user, mm[1], mm[2] === 'hide')), true;
    if (m === 'POST' && (mm = p.match(/^\/api\/admin\/reviews\/(\d+)\/(hide|unhide)$/))) return send(res, 200, await setReviewHidden(user, mm[1], mm[2] === 'hide')), true;
    return false;
  }

  return { route, audit, activity, platformStats, teams, players, setTeamStatus, setPlayerHidden, setReviewHidden };
};
