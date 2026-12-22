'use strict';
/* ============================================================================
   البحث عن خصم (المرحلة 5) — التحديات وقبولها.
   ----------------------------------------------------------------------------
   القبول هو أخطر عملية في النظام: نقرتين في نفس اللحظة مايصحّ يعملوا مباراتين.
   الحماية على مستويين:
     1. معاملة واحدة: قفل صف التحدي بـFOR UPDATE، تحقق إنه pending، قفل صفَّي
        الفريقين، فحص الحظر، إنشاء المباراة، تحديث التحدي.
     2. قيود القاعدة: uniq_ch_open على (زوج الفريقين + الموعد) أثناء الانتظار،
        وuniq_mt_home_slot/uniq_mt_away_slot على المباراة. فحتى لو دخلت من
        مسارين، القيد بيرفض التاني.
   الفريقين بيتكتبوا في open_key بترتيب ثابت (الأصغر أولًا)، فالتحدي من A لـB
   والتحدي من B لـA لنفس الموعد بيتعارضوا.
   ========================================================================== */
const FMT = ['5', '7', '11'], LVL = ['beginner', 'average', 'strong'];
const MAX_DAYS = 60;

module.exports = function createChallenges(d) {
  const { db, now, HttpError, bad, send, readBody, limited, authz, notify, cairoNow, wall } = d;
  const clean = v => (typeof v === 'string' ? v.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : '');
  const newId = p => p + require('crypto').randomBytes(4).toString('hex').toUpperCase();
  const validDate = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
  const pairKey = (a, b, date, hour) => 'p:' + [a, b].sort().join(':') + ':' + date + ':' + hour;

  async function myTeamIds(userId) {
    return (await db.q("SELECT team_id FROM team_members WHERE user_id=? AND status='active'", [userId])).map(r => r.team_id);
  }
  function out(r) {
    return {
      id: r.id, fromTeamId: r.from_team_id, fromName: r.from_name, toTeamId: r.to_team_id, toName: r.to_name,
      format: r.format, date: r.date, hour: r.hour, duration: r.duration, stadiumId: r.stadium_id || null, stadiumName: r.stadium_name || null,
      level: r.level, note: r.note || '', status: r.status, createdAt: r.created_at, decidedAt: r.decided_at || null, matchId: r.match_id || null
    };
  }
  const SQL = `SELECT r.*, a.name from_name, b.name to_name, s.name stadium_name, m.id match_id
    FROM match_requests r JOIN teams a ON a.id=r.from_team_id JOIN teams b ON b.id=r.to_team_id
    LEFT JOIN stadiums s ON s.id=r.stadium_id LEFT JOIN matches m ON m.request_id=r.id`;
  const one = async id => {
    const r = await db.one(SQL + ' WHERE r.id=?', [String(id)]);
    if (!r) throw new HttpError(404, 'التحدي غير موجود');
    return r;
  };

  async function create(user, b) {
    const fromId = b.fromTeamId;
    const from = await authz.activeTeam(fromId);
    await authz.captainOf(from.id, user.id);
    const to = await authz.activeTeam(b.toTeamId);
    if (to.id === from.id) throw bad('ماينفعش تتحدى نفسك');
    await authz.notBlocked(user.id, to.owner_id);
    const format = b.format === undefined ? from.format : b.format;
    if (!FMT.includes(format)) throw bad('الصيغة غير صحيحة', 'format');
    if (!validDate(b.date)) throw bad('اختر تاريخ صحيح', 'date');
    if (!Number.isInteger(b.hour) || b.hour < 0 || b.hour > 23) throw bad('الساعة غير صحيحة', 'hour');
    const duration = b.duration === undefined ? 1 : b.duration;
    if (!Number.isInteger(duration) || duration < 1 || duration > 3) throw bad('المدة غير صحيحة', 'duration');
    if (b.hour + duration > 24) throw bad('المباراة بتعدّي آخر اليوم — اختار ساعة أبكر أو مدة أقل', 'hour');
    const n = cairoNow();
    if (wall(b.date, b.hour) <= n.wall) throw bad('الموعد في الماضي', 'date');
    if (Date.parse(b.date + 'T00:00:00Z') - Date.parse(n.date + 'T00:00:00Z') > MAX_DAYS * 86400000) throw bad('أبعد من ' + MAX_DAYS + ' يوم', 'date');
    let stadiumId = null;
    if (b.stadiumId) {
      const s = await db.one('SELECT id FROM stadiums WHERE id=?', [String(b.stadiumId)]);
      if (!s) throw bad('الملعب غير موجود', 'stadiumId');
      stadiumId = s.id;
    }
    const level = LVL.includes(b.level) ? b.level : to.level;
    const id = newId('CH-');
    try {
      await db.run("INSERT INTO match_requests(id,from_team_id,to_team_id,format,date,hour,duration,stadium_id,level,note,status,open_key,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,'pending',?,?)",
        [id, from.id, to.id, format, b.date, b.hour, duration, stadiumId, level, clean(b.note).slice(0, 400), pairKey(from.id, to.id, b.date, b.hour), now()]);
    } catch (e) {
      if (e && (e.code === 'ER_DUP_ENTRY' || /Duplicate entry/i.test(e.message || ''))) throw new HttpError(409, 'فيه تحدٍّ مفتوح بالفعل بين الفريقين في نفس الموعد');
      throw e;
    }
    for (const cid of (await db.q("SELECT user_id FROM team_members WHERE team_id=? AND role='captain' AND status='active'", [to.id])).map(x => x.user_id))
      await notify.add({ userId: cid, type: 'challenge_new', title: 'تحدي جديد', body: from.name + ' بيتحدى ' + to.name + ' — ' + b.date + ' الساعة ' + b.hour + ':00', link: '/community/challenges', ref: 'ch:' + id + ':new' });
    return out(await one(id));
  }

  async function list(user, q) {
    const box = q.get('box') || 'all', ids = await myTeamIds(user.id);
    if (!ids.length) return { challenges: [], total: 0 };
    const ph = ids.map(() => '?').join(',');
    let where = '', p = [];
    if (box === 'in') { where = 'r.to_team_id IN (' + ph + ')'; p = ids; }
    else if (box === 'out') { where = 'r.from_team_id IN (' + ph + ')'; p = ids; }
    else { where = '(r.from_team_id IN (' + ph + ') OR r.to_team_id IN (' + ph + '))'; p = ids.concat(ids); }
    const rows = await db.q(SQL + ' WHERE ' + where + " ORDER BY (r.status='pending') DESC, r.created_at DESC LIMIT 100", p);
    return { challenges: rows.map(out), total: rows.length };
  }

  async function decide(user, id, action) {
    const out = await db.tx(async t => {
      const r = await t.one('SELECT * FROM match_requests WHERE id=? FOR UPDATE', [id]);
      if (!r) throw new HttpError(404, 'التحدي غير موجود');
      if (r.status !== 'pending') throw new HttpError(409, 'التحدي اتحسم بالفعل');
      const capOf = async teamId => !!(await t.one("SELECT 1 x FROM team_members WHERE team_id=? AND user_id=? AND role='captain' AND status='active'", [teamId, user.id]));
      if (action === 'accept' || action === 'reject') {
        if (!(await capOf(r.to_team_id))) throw new HttpError(403, 'القبول والرفض لكابتن الفريق اللي اتحداك');
      } else if (!(await capOf(r.from_team_id))) throw new HttpError(403, 'الإلغاء لكابتن الفريق اللي بعت التحدي');
      if (action === 'accept') {
        const from = await t.one('SELECT * FROM teams WHERE id=? FOR UPDATE', [r.from_team_id]);
        const to = await t.one('SELECT * FROM teams WHERE id=? FOR UPDATE', [r.to_team_id]);
        if (!from || from.status !== 'active' || !to || to.status !== 'active') throw new HttpError(409, 'فيه فريق مش نشط');
        const mid = newId('MT-');
        await t.run("INSERT INTO matches(id,request_id,home_team_id,away_team_id,format,date,hour,duration,stadium_id,status,result_status,home_slot,away_slot,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,'scheduled','none',?,?,?,?)",
          [mid, r.id, r.from_team_id, r.to_team_id, r.format, r.date, r.hour, r.duration, r.stadium_id,
            't:' + r.from_team_id + ':' + r.date + ':' + r.hour, 't:' + r.to_team_id + ':' + r.date + ':' + r.hour, now(), now()]);
        /* قفل الموعد للفريقين: المفتاح الأساسي هو الضمان، فلو فريق مشغول في نفس
           الساعة (كصاحب أرض أو كضيف) الإدخال بيفشل والمعاملة بترجع كلها. */
        /* بنقفل **كل** ساعات المدة مش ساعة البداية بس: مباراة 3 ساعات من 18:00
           كانت بتسيب 19:00 و20:00 مفتوحين، فيقبل تحدٍّ تاني لنفس الفريقين فيهم. */
        for (let k = 0; k < (r.duration || 1); k++) {
          await t.run('INSERT INTO match_slots(team_id,date,hour,match_id) VALUES(?,?,?,?)', [r.from_team_id, r.date, r.hour + k, mid]);
          await t.run('INSERT INTO match_slots(team_id,date,hour,match_id) VALUES(?,?,?,?)', [r.to_team_id, r.date, r.hour + k, mid]);
        }
        await t.run("UPDATE match_requests SET status='accepted', decided_at=?, open_key=NULL WHERE id=?", [now(), r.id]);
        return { r, matchId: mid, from, to };
      }
      await t.run("UPDATE match_requests SET status=?, decided_at=?, open_key=NULL WHERE id=?", [action === 'reject' ? 'rejected' : 'cancelled', now(), r.id]);
      return { r, matchId: null };
    }).catch(e => {
      if (e && (e.code === 'ER_DUP_ENTRY' || /Duplicate entry/i.test(e.message || ''))) throw new HttpError(409, 'الموعد اتحجز لفريق في مباراة تانية في نفس الساعة');
      throw e;
    });
    const title = action === 'accept' ? 'تم قبول التحدي' : action === 'reject' ? 'تم رفض التحدي' : 'تم إلغاء التحدي';
    const link = action === 'accept' ? '/community/matches/' + out.matchId : '/community/challenges';
    for (const cid of (await db.q("SELECT user_id FROM team_members WHERE team_id IN (?,?) AND role='captain' AND status='active'", [out.r.from_team_id, out.r.to_team_id])).map(x => x.user_id)) {
      if (cid === user.id) continue;
      await notify.add({ userId: cid, type: 'challenge_decided', title, body: out.r.date + ' الساعة ' + out.r.hour + ':00', link, ref: 'ch:' + out.r.id + ':' + action });
    }
    /* المباراة اتقبلت: سجّل تذكير قبل الموعد بساعة (صف في القاعدة، مايضيعش مع إعادة التشغيل) */
    if (out.matchId && notify.scheduleMatchReminder) await notify.scheduleMatchReminder({ id: out.matchId, date: out.r.date, hour: out.r.hour });
    return { ok: true, status: action === 'accept' ? 'accepted' : action === 'reject' ? 'rejected' : 'cancelled', matchId: out.matchId };
  }

  /* اقتراح خصوم: نفس الصيغة، وأقرب مستوى، ونفس المنطقة الأول */
  async function opponents(user, q) {
    const ids = await myTeamIds(user.id);
    const mine = ids.length ? ids : ['-'];
    const format = q.get('format');
    const p = [];
    let where = "t.status='active' AND t.id NOT IN (" + mine.map(() => '?').join(',') + ')';
    p.push(...mine);
    if (format) { if (!FMT.includes(format)) throw bad('الصيغة غير صحيحة'); where += ' AND t.format=?'; p.push(format); }
    const rows = await db.q('SELECT t.*, u.name owner_name, (SELECT COUNT(*) FROM team_members m WHERE m.team_id=t.id AND m.status=\'active\') members FROM teams t JOIN users u ON u.id=t.owner_id WHERE ' + where + ' LIMIT 100', p);
    const myAvg = ids.length ? (await db.one('SELECT AVG(rating) a FROM teams WHERE id IN (' + ids.map(() => '?').join(',') + ')', ids)).a : 1000;
    const scored = [];
    for (const r of rows) {
      if (await authz.blockedEither(user.id, r.owner_id)) continue;
      const diff = Math.abs((r.rating || 1000) - (myAvg || 1000));
      scored.push({ t: r, score: -diff + (r.location && q.get('area') && r.location.includes(q.get('area')) ? 50 : 0) });
    }
    scored.sort((a, b) => b.score - a.score);
    return { teams: scored.slice(0, 10).map(x => Object.assign(authz.publicTeam(x.t), { ratingGap: Math.abs((x.t.rating || 1000) - (myAvg || 1000)) })) };
  }

  async function route(req, res, url, user) {
    const m = req.method, p = url.pathname;
    let mm;
    if (p === '/api/community/challenges' && m === 'GET') { authz.communityUser(user); return send(res, 200, await list(user, url.searchParams)), true; }
    if (p === '/api/community/challenges' && m === 'POST') {
      authz.communityUser(user);
      if (limited('ch:' + user.id, 30, 3600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
      return send(res, 201, { challenge: await create(user, await readBody(req, 8000)) }), true;
    }
    if (p === '/api/community/opponents' && m === 'GET') { authz.communityUser(user); return send(res, 200, await opponents(user, url.searchParams)), true; }
    if (m === 'POST' && (mm = p.match(/^\/api\/community\/challenges\/(CH-[A-F0-9]+)\/(accept|reject|cancel)$/))) {
      authz.communityUser(user);
      return send(res, 200, await decide(user, mm[1], mm[2])), true;
    }
    return false;
  }

  return { route, create, list, decide, opponents, one, out, SQL };
};
