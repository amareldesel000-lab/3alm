'use strict';
/* ============================================================================
   الفرق والعضوية (المرحلة 3).
   ----------------------------------------------------------------------------
   • إنشاء الفريق بيضيف المنشئ كابتن في نفس المعاملة (فريق بدون كابتن مستحيل).
   • كابتن واحد لكل فريق مضمون بقيد فريد على (team_id, captain_slot) في القاعدة،
     مش بفحص في الكود بس.
   • طلبات الانضمام والدعوات في جدول واحد (team_join_requests) بـopen_key:
     طلب واحد مفتوح لكل (فريق، لاعب) في أي اتجاه. القرار: الكابتن للطلبات،
     واللاعب للدعوات.
   • كل قرار موافقة في معاملة واحدة: قفل صف الطلب، تحقق إنه لسه pending،
     فحص الحظر، إدخال العضوية، تحديث الطلب. التكرار بيطلع 409.
   ========================================================================== */
const LVL = ['beginner', 'average', 'strong'], FMT = ['5', '7', '11'];

module.exports = function createTeams(d) {
  const { db, now, HttpError, bad, send, readBody, limited, storage, authz, notify, realtime } = d;
  const MAX_TEAMS_OWNED = 5, MAX_MEMBERSHIPS = 3, MAX_MEMBERS = 30;

  const clean = v => (typeof v === 'string' ? v.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : '');
  const newId = () => 'TM-' + require('crypto').randomBytes(4).toString('hex').toUpperCase();
  const captainsOf = async teamId => (await db.q("SELECT user_id FROM team_members WHERE team_id=? AND role='captain' AND status='active'", [teamId])).map(r => r.user_id);
  const membersOf = async teamId => (await db.q("SELECT m.user_id, u.name, m.role, m.position, m.shirt_no, m.joined_at FROM team_members m JOIN users u ON u.id=m.user_id WHERE m.team_id=? AND m.status='active' ORDER BY m.role DESC, m.joined_at", [teamId]))
    .map(m => ({ userId: m.user_id, name: m.name, role: m.role, position: m.position || null, shirtNo: m.shirt_no == null ? null : m.shirt_no, joinedAt: m.joined_at }));

  async function teamWithMembers(id) {
    const t = await db.one('SELECT t.*, u.name owner_name FROM teams t JOIN users u ON u.id=t.owner_id WHERE t.id=?', [id]);
    if (!t) throw new HttpError(404, 'الفريق غير موجود');
    const out = authz.publicTeam(t);
    out.members = await membersOf(id);
    const need = Math.max(0, t.size - out.members.length);
    out.openPositions = need;
    return out;
  }

  async function create(user, b) {
    const name = clean(b.name).slice(0, 80);
    if (name.length < 3 || name.length > 40) throw bad('اسم الفريق من 3 إلى 40 حرفًا', 'name');
    const level = b.level === undefined ? 'average' : b.level;
    if (!LVL.includes(level)) throw bad('المستوى غير صحيح', 'level');
    const format = b.format === undefined ? '7' : b.format;
    if (!FMT.includes(format)) throw bad('الصيغة غير صحيحة', 'format');
    const size = b.size === undefined ? +format : b.size;
    if (!Number.isInteger(size) || size < 5 || size > 16) throw bad('عدد اللاعبين من 5 إلى 16', 'size');
    const description = clean(b.description).slice(0, 600), location = clean(b.location).slice(0, 160);
    if ((await db.one('SELECT COUNT(*) n FROM teams WHERE owner_id=?', [user.id])).n >= MAX_TEAMS_OWNED) throw bad('وصلت للحد الأقصى من الفرق (' + MAX_TEAMS_OWNED + ')');
    if ((await db.one("SELECT COUNT(*) n FROM team_members WHERE user_id=? AND status='active'", [user.id])).n >= MAX_MEMBERSHIPS) throw bad('أنت عضو في ' + MAX_MEMBERSHIPS + ' فرق بالفعل');
    if (await db.one('SELECT 1 x FROM teams WHERE name=?', [name])) throw new HttpError(409, 'فيه فريق بنفس الاسم، اختار اسم تاني', 'name');
    const id = newId();
    await db.tx(async t => {
      await t.run('INSERT INTO teams(id,owner_id,name,description,location,level,rating,rated_matches,format,size,status,created_at,updated_at) VALUES(?,?,?,?,?,?,1000,0,?,?,?,?,?)',
        [id, user.id, name, description, location, level, format, size, 'active', now(), now()]);
      await t.run("INSERT INTO team_members(team_id,user_id,role,captain_slot,status,joined_at) VALUES(?,?,'captain',1,'active',?)", [id, user.id, now()]);
    }).catch(e => {
      if (e && (e.code === 'ER_DUP_ENTRY' || /Duplicate entry/i.test(e.message || ''))) throw new HttpError(409, 'الاسم محجوز أو أنت عضو بالفعل', 'name');
      throw e;
    });
    return teamWithMembers(id);
  }

  async function update(user, id, b) {
    const t = await authz.activeTeam(id);
    await authz.captainOf(t.id, user.id);
    const o = {};
    if (b.name !== undefined) {
      const name = clean(b.name).slice(0, 80);
      if (name.length < 3 || name.length > 40) throw bad('اسم الفريق من 3 إلى 40 حرفًا', 'name');
      const other = await db.one('SELECT id FROM teams WHERE name=? AND id<>?', [name, t.id]);
      if (other) throw new HttpError(409, 'فيه فريق بنفس الاسم، اختار اسم تاني', 'name');
      o.name = name;
    }
    if (b.description !== undefined) o.description = clean(b.description).slice(0, 600);
    if (b.location !== undefined) o.location = clean(b.location).slice(0, 160);
    if (b.level !== undefined) { if (!LVL.includes(b.level)) throw bad('المستوى غير صحيح', 'level'); o.level = b.level; }
    if (b.format !== undefined) { if (!FMT.includes(b.format)) throw bad('الصيغة غير صحيحة', 'format'); o.format = b.format; }
    if (b.size !== undefined) { if (!Number.isInteger(b.size) || b.size < 5 || b.size > 16) throw bad('عدد اللاعبين من 5 إلى 16', 'size'); o.size = b.size; }
    if (Object.keys(o).length) {
      await db.run('UPDATE teams SET ' + Object.keys(o).map(k => '`' + k + '`=?').join(', ') + ', updated_at=? WHERE id=?', Object.values(o).concat([now(), t.id]));
    }
    return teamWithMembers(t.id);
  }

  async function logo(user, id, b) {
    const t = await authz.activeTeam(id);
    await authz.captainOf(t.id, user.id);
    const mt = typeof b.dataUrl === 'string' && b.dataUrl.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!mt) throw bad('الشعار لازم يكون JPG أو PNG أو WEBP');
    const buf = Buffer.from(mt[2], 'base64');
    if (buf.length > 1800000) throw bad('حجم الشعار كبير (الحد 1.8 ميجابايت)');
    const name = require('crypto').randomBytes(8).toString('hex') + '.' + (mt[1] === 'jpeg' ? 'jpg' : mt[1]);
    await storage.put('uploads/' + name, buf, mt[1] === 'png' ? 'image/png' : mt[1] === 'webp' ? 'image/webp' : 'image/jpeg');
    const old = t.logo_key;
    await db.run('UPDATE teams SET logo_key=?, updated_at=? WHERE id=?', ['uploads/' + name, now(), t.id]);
    if (old && old !== 'uploads/' + name && /^uploads\/[a-f0-9]+\.(jpg|png|webp)$/.test(old)) { try { await storage.del(old); } catch (e) {} }
    return teamWithMembers(t.id);
  }

  async function archive(user, id) {
    const t = await authz.teamById(id);
    await authz.captainOf(t.id, user.id);
    await db.run("UPDATE teams SET status='archived', updated_at=? WHERE id=?", [now(), t.id]);
    await db.run("UPDATE team_join_requests SET status='cancelled', open_key=NULL WHERE team_id=? AND status='pending'", [t.id]);
    return { ok: true };
  }

  /* طلب انضمام من لاعب */
  async function apply(user, id, b) {
    const t = await authz.activeTeam(id);
    if (await authz.memberOf(t.id, user.id)) throw new HttpError(409, 'أنت عضو في الفريق بالفعل');
    if ((await db.one("SELECT COUNT(*) n FROM team_members WHERE user_id=? AND status='active'", [user.id])).n >= MAX_MEMBERSHIPS) throw bad('أنت عضو في ' + MAX_MEMBERSHIPS + ' فرق بالفعل');
    if ((await db.one("SELECT COUNT(*) n FROM team_members WHERE team_id=? AND status='active'", [t.id])).n >= MAX_MEMBERS) throw new HttpError(409, 'الفريق مكتمل');
    await authz.notBlocked(user.id, t.owner_id);
    const message = clean(b.message).slice(0, 400);
    const jid = 'JR-' + require('crypto').randomBytes(4).toString('hex').toUpperCase();
    try {
      await db.run("INSERT INTO team_join_requests(id,team_id,user_id,initiated_by,message,status,open_key,created_at) VALUES(?,?,?,'player',?,'pending',?,?)",
        [jid, t.id, user.id, message, 't:' + t.id + ':u:' + user.id, now()]);
    } catch (e) {
      if (e && (e.code === 'ER_DUP_ENTRY' || /Duplicate entry/i.test(e.message || ''))) throw new HttpError(409, 'فيه طلب مفتوح بالفعل للفريق ده');
      throw e;
    }
    for (const cid of await captainsOf(t.id)) await notify.add({ userId: cid, type: 'join_request', title: 'طلب انضمام لفريقك', body: user.name + ' عايز ينضم لفريق ' + t.name, link: '/community/teams/' + t.id, ref: 'jr:' + jid + ':apply' });
    return { ok: true, id: jid };
  }

  /* دعوة من الكابتن */
  async function invite(user, id, b) {
    const t = await authz.activeTeam(id);
    await authz.captainOf(t.id, user.id);
    const uid = +b.userId;
    if (!Number.isInteger(uid) || uid === user.id) throw bad('اختار لاعب صحيح');
    const target = await db.one("SELECT id,name FROM users WHERE id=? AND role='user' AND status='active'", [uid]);
    if (!target) throw new HttpError(404, 'اللاعب غير موجود');
    if (await authz.memberOf(t.id, uid)) throw new HttpError(409, 'اللاعب عضو في الفريق بالفعل');
    if ((await db.one("SELECT COUNT(*) n FROM team_members WHERE team_id=? AND status='active'", [t.id])).n >= MAX_MEMBERS) throw new HttpError(409, 'الفريق مكتمل');
    await authz.notBlocked(user.id, uid);
    const jid = 'JR-' + require('crypto').randomBytes(4).toString('hex').toUpperCase();
    try {
      await db.run("INSERT INTO team_join_requests(id,team_id,user_id,initiated_by,message,status,open_key,created_at) VALUES(?,?,?,'team',?,'pending',?,?)",
        [jid, t.id, uid, clean(b.message).slice(0, 400), 't:' + t.id + ':u:' + uid, now()]);
    } catch (e) {
      if (e && (e.code === 'ER_DUP_ENTRY' || /Duplicate entry/i.test(e.message || ''))) throw new HttpError(409, 'فيه طلب مفتوح بالفعل بينكم');
      throw e;
    }
    await notify.add({ userId: uid, type: 'team_invite', title: 'دعوة للانضمام لفريق', body: 'فريق ' + t.name + ' بيدعوك تنضم ليه', link: '/community/teams/' + t.id, ref: 'jr:' + jid + ':invite' });
    return { ok: true, id: jid };
  }

  /* قرار: الكابتن بيقرر في طلبات اللاعبين، واللاعب بيقرر في الدعوات */
  async function decide(user, jid, b) {
    const approve = b.approve === true;
    const out = await db.tx(async t => {
      const r = await t.one('SELECT * FROM team_join_requests WHERE id=? FOR UPDATE', [jid]);
      if (!r) throw new HttpError(404, 'الطلب غير موجود');
      if (r.status !== 'pending') throw new HttpError(409, 'الطلب اتحسم بالفعل');
      const team = await t.one('SELECT * FROM teams WHERE id=?', [r.team_id]);
      if (!team || team.status !== 'active') throw new HttpError(409, 'الفريق مش نشط');
      if (r.initiated_by === 'player') {
        const cap = await t.one("SELECT 1 x FROM team_members WHERE team_id=? AND user_id=? AND role='captain' AND status='active'", [r.team_id, user.id]);
        if (!cap) throw new HttpError(403, 'القرار ده لكابتن الفريق');
      } else if (r.user_id !== user.id) throw new HttpError(403, 'الدعوة دي مش ليك');
      await authz.notBlocked(user.id, r.initiated_by === 'player' ? r.user_id : team.owner_id);
      if (approve) {
        const cnt = (await t.one("SELECT COUNT(*) n FROM team_members WHERE team_id=? AND status='active'", [r.team_id])).n;
        if (cnt >= MAX_MEMBERS) throw new HttpError(409, 'الفريق مكتمل');
        const mem = (await t.one("SELECT COUNT(*) n FROM team_members WHERE user_id=? AND status='active'", [r.user_id])).n;
        if (mem >= MAX_MEMBERSHIPS) throw new HttpError(409, 'اللاعب عضو في ' + MAX_MEMBERSHIPS + ' فرق بالفعل');
        await t.run("INSERT INTO team_members(team_id,user_id,role,status,joined_at) VALUES(?,?,'player','active',?) ON DUPLICATE KEY UPDATE status='active', joined_at=VALUES(joined_at)", [r.team_id, r.user_id, now()]);
      }
      await t.run('UPDATE team_join_requests SET status=?, open_key=NULL, decided_by=?, decided_at=? WHERE id=? AND status=\'pending\'',
        [approve ? 'approved' : 'rejected', user.id, now(), r.id]);
      return { r, team };
    });
    const to = out.r.initiated_by === 'player' ? out.r.user_id : out.team.owner_id;
    if (to !== user.id) await notify.add({ userId: to, type: 'join_decided', title: approve ? 'تم قبول الطلب' : 'تم رفض الطلب', body: 'فريق ' + out.team.name + (approve ? ': تم القبول' : ': تم الرفض'), link: '/community/teams/' + out.team.id, ref: 'jr:' + out.r.id + ':decided' });
    return { ok: true, approved: approve };
  }

  async function leave(user, id) {
    const t = await authz.activeTeam(id);
    const m = await authz.memberOf(t.id, user.id);
    if (!m) throw new HttpError(409, 'أنت مش عضو في الفريق');
    if (m.role === 'captain') throw new HttpError(409, 'الكابتن ماينفعش يسيب الفريق، أرشف الفريق أو انقل الكابتن');
    await db.run("UPDATE team_members SET status='left' WHERE team_id=? AND user_id=?", [t.id, user.id]);
    for (const cid of await captainsOf(t.id)) await notify.add({ userId: cid, type: 'member_left', title: 'عضو ساب الفريق', body: user.name + ' ساب فريق ' + t.name, link: '/community/teams/' + t.id, ref: 'leave:' + t.id + ':' + user.id });
    return { ok: true };
  }

  async function removeMember(user, id, uid) {
    const t = await authz.activeTeam(id);
    await authz.captainOf(t.id, user.id);
    const target = +uid;
    if (target === user.id) throw bad('ماينفعش تشيل نفسك');
    const m = await authz.memberOf(t.id, target);
    if (!m) throw new HttpError(404, 'العضو غير موجود');
    if (m.role === 'captain') throw bad('ماينفعش تشيل كابتن');
    await db.run("UPDATE team_members SET status='removed' WHERE team_id=? AND user_id=?", [t.id, target]);
    await notify.add({ userId: target, type: 'member_removed', title: 'تم إخراجك من فريق', body: 'فريق ' + t.name, link: '/community/teams/' + t.id, ref: 'remove:' + t.id + ':' + target });
    return { ok: true };
  }

  /* القوائم */
  async function list(user, q) {
    const where = ["t.status='active'"], p = [];
    const level = q.get('level'), format = q.get('format'), area = (q.get('area') || '').trim(), name = (q.get('q') || '').trim();
    if (level) { if (!LVL.includes(level)) throw bad('المستوى غير صحيح'); where.push('t.level=?'); p.push(level); }
    if (format) { if (!FMT.includes(format)) throw bad('الصيغة غير صحيحة'); where.push('t.format=?'); p.push(format); }
    if (area) { where.push('t.location LIKE ?'); p.push('%' + area.slice(0, 60) + '%'); }
    if (name) { where.push('t.name LIKE ?'); p.push('%' + name.slice(0, 40) + '%'); }
    const lim = Math.min(50, Math.max(1, +q.get('limit') || 20)), off = Math.max(0, +q.get('offset') || 0);
    const total = (await db.one('SELECT COUNT(*) n FROM teams t WHERE ' + where.join(' AND '), p)).n;
    const rows = await db.q('SELECT t.*, u.name owner_name, (SELECT COUNT(*) FROM team_members m WHERE m.team_id=t.id AND m.status=\'active\') members FROM teams t JOIN users u ON u.id=t.owner_id WHERE ' + where.join(' AND ') + ' ORDER BY t.rating DESC, t.created_at DESC LIMIT ' + lim + ' OFFSET ' + off, p);
    return { teams: rows.map(r => authz.publicTeam(r)), total, limit: lim, offset: off };
  }

  async function detail(user, id) {
    const t = await teamWithMembers(id);
    const mine = await authz.memberOf(id, user.id);
    t.myRole = mine ? mine.role : null;
    const req = await db.one("SELECT id,status,initiated_by FROM team_join_requests WHERE team_id=? AND user_id=? AND status='pending'", [id, user.id]);
    t.myRequest = req ? { id: req.id, initiatedBy: req.initiated_by } : null;
    return t;
  }

  async function requests(user, id) {
    const t = await authz.activeTeam(id);
    await authz.captainOf(t.id, user.id);
    const rows = await db.q("SELECT r.*, u.name FROM team_join_requests r JOIN users u ON u.id=r.user_id WHERE r.team_id=? AND r.status='pending' ORDER BY r.created_at DESC LIMIT 100", [t.id]);
    return { requests: rows.map(r => ({ id: r.id, userId: r.user_id, name: r.name, initiatedBy: r.initiated_by, message: r.message, createdAt: r.created_at })) };
  }

  async function mine(user) {
    const rows = await db.q("SELECT t.*, u.name owner_name, m.role FROM team_members m JOIN teams t ON t.id=m.team_id JOIN users u ON u.id=t.owner_id WHERE m.user_id=? AND m.status='active' ORDER BY t.created_at", [user.id]);
    const invites = await db.q("SELECT r.id, r.team_id, t.name team_name, r.created_at FROM team_join_requests r JOIN teams t ON t.id=r.team_id WHERE r.user_id=? AND r.initiated_by='team' AND r.status='pending' ORDER BY r.created_at DESC LIMIT 50", [user.id]);
    return { teams: rows.map(r => Object.assign(authz.publicTeam(r), { myRole: r.role })), invites: invites.map(i => ({ id: i.id, teamId: i.team_id, teamName: i.team_name, createdAt: i.created_at })) };
  }

  async function route(req, res, url, user) {
    const m = req.method, p = url.pathname, q = url.searchParams;
    let mm;
    if (p === '/api/community/teams' && m === 'GET') { authz.communityUser(user); return send(res, 200, await list(user, q)), true; }
    if (p === '/api/community/teams' && m === 'POST') {
      authz.communityUser(user);
      if (limited('team:' + user.id, 10, 3600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
      return send(res, 201, { team: await create(user, await readBody(req, 12000)) }), true;
    }
    if (p === '/api/community/me/teams' && m === 'GET') { authz.communityUser(user); return send(res, 200, await mine(user)), true; }
    if (m === 'GET' && (mm = p.match(/^\/api\/community\/teams\/(TM-[A-F0-9]+)$/))) { authz.communityUser(user); return send(res, 200, { team: await detail(user, mm[1]) }), true; }
    if (m === 'PUT' && (mm = p.match(/^\/api\/community\/teams\/(TM-[A-F0-9]+)$/))) { authz.communityUser(user); return send(res, 200, { team: await update(user, mm[1], await readBody(req, 12000)) }), true; }
    if (m === 'POST' && (mm = p.match(/^\/api\/community\/teams\/(TM-[A-F0-9]+)\/logo$/))) {
      authz.communityUser(user);
      if (limited('tlogo:' + user.id, 10, 3600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
      return send(res, 201, { team: await logo(user, mm[1], await readBody(req, 2600000)) }), true;
    }
    if (m === 'POST' && (mm = p.match(/^\/api\/community\/teams\/(TM-[A-F0-9]+)\/archive$/))) { authz.communityUser(user); return send(res, 200, await archive(user, mm[1])), true; }
    if (m === 'GET' && (mm = p.match(/^\/api\/community\/teams\/(TM-[A-F0-9]+)\/requests$/))) { authz.communityUser(user); return send(res, 200, await requests(user, mm[1])), true; }
    if (m === 'POST' && (mm = p.match(/^\/api\/community\/teams\/(TM-[A-F0-9]+)\/requests$/))) {
      authz.communityUser(user);
      if (limited('jreq:' + user.id, 20, 3600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
      return send(res, 201, await apply(user, mm[1], await readBody(req, 3000))), true;
    }
    if (m === 'POST' && (mm = p.match(/^\/api\/community\/teams\/(TM-[A-F0-9]+)\/invites$/))) { authz.communityUser(user); return send(res, 201, await invite(user, mm[1], await readBody(req, 3000))), true; }
    if (m === 'POST' && (mm = p.match(/^\/api\/community\/requests\/(JR-[A-F0-9]+)\/decide$/))) { authz.communityUser(user); return send(res, 200, await decide(user, mm[1], await readBody(req, 2000))), true; }
    if (m === 'POST' && (mm = p.match(/^\/api\/community\/teams\/(TM-[A-F0-9]+)\/leave$/))) { authz.communityUser(user); return send(res, 200, await leave(user, mm[1])), true; }
    if (m === 'DELETE' && (mm = p.match(/^\/api\/community\/teams\/(TM-[A-F0-9]+)\/members\/(\d+)$/))) { authz.communityUser(user); return send(res, 200, await removeMember(user, mm[1], mm[2])), true; }
    return false;
  }

  return { route, create, update, list, detail, apply, invite, decide, leave, removeMember, requests, mine, teamWithMembers, captainsOf, membersOf, MAX_MEMBERS };
};
