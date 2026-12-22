'use strict';
/* ============================================================================
   البحث عن لاعب أو فريق (المرحلة 4) — منشورات + تقديم.
   ----------------------------------------------------------------------------
   • منشور واحد مفتوح لكل لاعب (looking_for_team) أو لكل فريق (players_needed)،
     مضمون بعمود open_key وقيد فريد: NULL لما المنشور يقفل، فالنشر التاني مسموح
     بعد الإغلاق وممنوع وهو مفتوح.
   • التقديم على منشور فريق بينشئ طلب انضمام حقيقي في team_join_requests بنفس
     request_id، فالقرار بيمر من نفس مسار الفريق (المرحلة 3) مش من مسار تاني.
   • دعوة كابتن لمنشور لاعب بتعمل نفس الصف في الاتجاه المعاكس.
   ========================================================================== */
const POS = ['gk', 'def', 'mid', 'fwd'], LVL = ['beginner', 'average', 'strong'], FMT = ['5', '7', '11'];

module.exports = function createFinder(d) {
  const { db, now, HttpError, bad, send, readBody, limited, authz, notify, teams } = d;

  const clean = v => (typeof v === 'string' ? v.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : '');
  const newId = () => 'PR-' + require('crypto').randomBytes(4).toString('hex').toUpperCase();
  const one = async id => {
    const r = await db.one('SELECT r.*, u.name poster_name, t.name team_name FROM player_requests r JOIN users u ON u.id=r.user_id LEFT JOIN teams t ON t.id=r.team_id WHERE r.id=?', [String(id)]);
    if (!r) throw new HttpError(404, 'المنشور غير موجود');
    return r;
  };
  const out = r => ({
    id: r.id, kind: r.kind, userId: r.user_id, posterName: r.poster_name, teamId: r.team_id || null, teamName: r.team_name || null,
    position: r.position || null, level: r.level || null, format: r.format || null, location: r.location || '',
    daysMask: r.days_mask, hourFrom: r.hour_from, hourTo: r.hour_to, note: r.note || '', status: r.status, createdAt: r.created_at, expiresAt: r.expires_at || null
  });

  async function create(user, b) {
    const kind = b.kind;
    if (!['looking_for_team', 'players_needed'].includes(kind)) throw bad('نوع المنشور غير صحيح', 'kind');
    const o = { position: null, level: null, format: null, location: '', days_mask: 127, hour_from: 16, hour_to: 23, note: '', team_id: null };
    if (b.position !== undefined && b.position !== null && b.position !== '') { if (!POS.includes(b.position)) throw bad('المركز غير صحيح', 'position'); o.position = b.position; }
    if (b.level !== undefined && b.level !== null && b.level !== '') { if (!LVL.includes(b.level)) throw bad('المستوى غير صحيح', 'level'); o.level = b.level; }
    if (b.format !== undefined && b.format !== null && b.format !== '') { if (!FMT.includes(b.format)) throw bad('الصيغة غير صحيحة', 'format'); o.format = b.format; }
    if (b.location !== undefined) o.location = clean(b.location).slice(0, 160);
    if (b.daysMask !== undefined) { if (!Number.isInteger(b.daysMask) || b.daysMask < 0 || b.daysMask > 127) throw bad('أيام التفرغ غير صحيحة', 'daysMask'); o.days_mask = b.daysMask; }
    if (b.hourFrom !== undefined) { if (!Number.isInteger(b.hourFrom) || b.hourFrom < 0 || b.hourFrom > 23) throw bad('من ساعة غير صحيحة', 'hourFrom'); o.hour_from = b.hourFrom; }
    if (b.hourTo !== undefined) { if (!Number.isInteger(b.hourTo) || b.hourTo < 1 || b.hourTo > 24) throw bad('إلى ساعة غير صحيحة', 'hourTo'); o.hour_to = b.hourTo; }
    if (o.hour_from >= o.hour_to) throw bad('وقت البداية لازم يكون قبل النهاية', 'hourFrom');
    if (b.note !== undefined) o.note = clean(b.note).slice(0, 600);

    let openKey;
    if (kind === 'players_needed') {
      const team = await authz.activeTeam(b.teamId);
      await authz.captainOf(team.id, user.id);
      o.team_id = team.id;
      openKey = 't:' + team.id;
    } else {
      openKey = 'u:' + user.id;
    }
    const id = newId();
    try {
      await db.run('INSERT INTO player_requests(id,user_id,team_id,kind,position,level,format,location,days_mask,hour_from,hour_to,note,status,open_key,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [id, user.id, o.team_id, kind, o.position, o.level, o.format, o.location, o.days_mask, o.hour_from, o.hour_to, o.note, 'open', openKey, now(), now()]);
    } catch (e) {
      if (e && (e.code === 'ER_DUP_ENTRY' || /Duplicate entry/i.test(e.message || ''))) throw new HttpError(409, 'عندك منشور مفتوح بالفعل، اقفله الأول');
      throw e;
    }
    return out(await one(id));
  }

  async function list(user, q) {
    const where = ["r.status='open'", "(r.expires_at IS NULL OR r.expires_at>?)"], p = [now()];
    const kind = q.get('kind'), position = q.get('position'), level = q.get('level'), format = q.get('format'), area = (q.get('area') || '').trim(), day = q.get('day');
    if (kind) { if (!['looking_for_team', 'players_needed'].includes(kind)) throw bad('النوع غير صحيح'); where.push('r.kind=?'); p.push(kind); }
    if (position) { if (!POS.includes(position)) throw bad('المركز غير صحيح'); where.push('r.position=?'); p.push(position); }
    if (level) { if (!LVL.includes(level)) throw bad('المستوى غير صحيح'); where.push('r.level=?'); p.push(level); }
    if (format) { if (!FMT.includes(format)) throw bad('الصيغة غير صحيحة'); where.push('r.format=?'); p.push(format); }
    if (area) { where.push('r.location LIKE ?'); p.push('%' + area.slice(0, 60) + '%'); }
    if (day !== null && day !== undefined && day !== '') { const bit = +day; if (!Number.isInteger(bit) || bit < 0 || bit > 6) throw bad('اليوم غير صحيح'); where.push('(r.days_mask & ?)<>0'); p.push(1 << bit); }
    const lim = Math.min(50, Math.max(1, +q.get('limit') || 20)), off = Math.max(0, +q.get('offset') || 0);
    const total = (await db.one('SELECT COUNT(*) n FROM player_requests r WHERE ' + where.join(' AND '), p)).n;
    const rows = await db.q('SELECT r.*, u.name poster_name, t.name team_name FROM player_requests r JOIN users u ON u.id=r.user_id LEFT JOIN teams t ON t.id=r.team_id WHERE ' + where.join(' AND ') + ' ORDER BY r.created_at DESC LIMIT ' + lim + ' OFFSET ' + off, p);
    const outRows = [];
    for (const r of rows) {
      if (r.user_id !== user.id && await authz.blockedEither(user.id, r.user_id)) continue;
      outRows.push(Object.assign(out(r), { mine: r.user_id === user.id }));
    }
    return { posts: outRows, total, limit: lim, offset: off };
  }

  /* التقديم: لاعب على منشور فريق، أو كابتن بيدعي لاعب منشور. */
  async function apply(user, id, b) {
    const r = await one(id);
    if (r.status !== 'open') throw new HttpError(409, 'المنشور مقفول');
    if (r.expires_at && r.expires_at <= now()) throw new HttpError(409, 'المنشور منتهي');
    const message = clean(b.message).slice(0, 400);
    let teamId, targetUserId, initiatedBy;
    if (r.kind === 'players_needed') {
      if (r.user_id === user.id) throw new HttpError(409, 'ده منشورك');
      teamId = r.team_id; targetUserId = user.id; initiatedBy = 'player';
      if (await authz.memberOf(teamId, user.id)) throw new HttpError(409, 'أنت عضو في الفريق بالفعل');
    } else {
      teamId = b.teamId;
      const team = await authz.activeTeam(teamId);
      await authz.captainOf(team.id, user.id);
      if (r.user_id === user.id) throw new HttpError(409, 'ده منشورك');
      targetUserId = r.user_id; initiatedBy = 'team';
    }
    await authz.notBlocked(user.id, targetUserId);
    const jid = 'JR-' + require('crypto').randomBytes(4).toString('hex').toUpperCase();
    try {
      await db.run("INSERT INTO team_join_requests(id,team_id,user_id,initiated_by,request_id,message,status,open_key,created_at) VALUES(?,?,?,?,?,?,'pending',?,?)",
        [jid, teamId, targetUserId, initiatedBy, r.id, message, 't:' + teamId + ':u:' + targetUserId, now()]);
    } catch (e) {
      if (e && (e.code === 'ER_DUP_ENTRY' || /Duplicate entry/i.test(e.message || ''))) throw new HttpError(409, 'فيه طلب مفتوح بالفعل بينكم');
      throw e;
    }
    if (initiatedBy === 'player') {
      for (const cid of await teams.captainsOf(teamId)) await notify.add({ userId: cid, type: 'join_request', title: 'طلب انضمام من منشورك', body: (r.team_name || 'فريقك') + ': لاعب عايز ينضم', link: '/community/teams/' + teamId, ref: 'jr:' + jid + ':apply' });
    } else {
      await notify.add({ userId: targetUserId, type: 'team_invite', title: 'دعوة من فريق', body: 'فريق ' + (r.team_name || '') + ' شاف منشورك وبيدعوك', link: '/community/teams/' + teamId, ref: 'jr:' + jid + ':invite' });
    }
    return { ok: true, id: jid };
  }

  async function close(user, id) {
    const r = await one(id);
    if (r.user_id !== user.id) throw new HttpError(403, 'المنشور ده مش بتاعك');
    await db.run("UPDATE player_requests SET status='closed', open_key=NULL, updated_at=? WHERE id=? AND status='open'", [now(), r.id]);
    return { ok: true };
  }

  async function remove(user, id) {
    const r = await one(id);
    if (r.user_id !== user.id) throw new HttpError(403, 'المنشور ده مش بتاعك');
    await db.run('DELETE FROM player_requests WHERE id=?', [r.id]);
    return { ok: true };
  }

  async function mine(user) {
    const rows = await db.q('SELECT r.*, u.name poster_name, t.name team_name FROM player_requests r JOIN users u ON u.id=r.user_id LEFT JOIN teams t ON t.id=r.team_id WHERE r.user_id=? ORDER BY r.created_at DESC LIMIT 50', [user.id]);
    return { posts: rows.map(out) };
  }

  async function route(req, res, url, user) {
    const m = req.method, p = url.pathname;
    let mm;
    if (p === '/api/community/posts' && m === 'GET') { authz.communityUser(user); return send(res, 200, await list(user, url.searchParams)), true; }
    if (p === '/api/community/posts' && m === 'POST') {
      authz.communityUser(user);
      if (limited('post:' + user.id, 20, 3600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
      return send(res, 201, { post: await create(user, await readBody(req, 8000)) }), true;
    }
    if (p === '/api/community/posts/mine' && m === 'GET') { authz.communityUser(user); return send(res, 200, await mine(user)), true; }
    if (m === 'POST' && (mm = p.match(/^\/api\/community\/posts\/(PR-[A-F0-9]+)\/apply$/))) { authz.communityUser(user); return send(res, 201, await apply(user, mm[1], await readBody(req, 3000))), true; }
    if (m === 'POST' && (mm = p.match(/^\/api\/community\/posts\/(PR-[A-F0-9]+)\/close$/))) { authz.communityUser(user); return send(res, 200, await close(user, mm[1])), true; }
    if (m === 'DELETE' && (mm = p.match(/^\/api\/community\/posts\/(PR-[A-F0-9]+)$/))) { authz.communityUser(user); return send(res, 200, await remove(user, mm[1])), true; }
    return false;
  }

  return { route, create, list, apply, close, remove, mine };
};
