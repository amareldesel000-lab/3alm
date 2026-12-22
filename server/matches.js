'use strict';
/* ============================================================================
   المباريات والنتائج وتقييم الفرق (المرحلة 6).
   ----------------------------------------------------------------------------
   • النتيجة مايتغيّرش ترتيب الفرق قبل تأكيد الطرفين. كل تأكيد في معاملة واحدة:
     قفل صف المباراة، تحقق من الحالة، حساب التقييم مرة واحدة، إدخال صفَّي
     team_ratings، تحديث teams.rating، وإشعار.
   • محرك التقييم: Elo بـK = 32 من 1000 نقطة، ونقطة بداية حسب المستوى المختار
     (beginner 900، average 1000، strong 1100). المستوى المعروض مايتغيّرش قبل
     3 مباريات مؤكدة، والتغيير بيتسجل في team_ratings (before/after).
   • تقدير الخصم (1..5) بيعدّل ±10 مرة واحدة لكل مباراة، وبيتسجل في نفس الصف.
   • قيد uniq_tr_match (match_id, team_id) هو اللي بيمنع حساب النقاط مرتين.
   ========================================================================== */
const K = 32, LEVEL_MIN_MATCHES = 3;
const levelOf = rating => (rating < 950 ? 'beginner' : rating < 1100 ? 'average' : 'strong');
const seedOf = level => (level === 'beginner' ? 900 : level === 'strong' ? 1100 : 1000);

module.exports = function createMatches(d) {
  const { db, now, HttpError, bad, send, readBody, limited, authz, notify } = d;

  const SQL = `SELECT m.*, h.name home_name, a.name away_name, s.name stadium_name
    FROM matches m JOIN teams h ON h.id=m.home_team_id JOIN teams a ON a.id=m.away_team_id
    LEFT JOIN stadiums s ON s.id=m.stadium_id`;
  const one = async id => {
    const m = await db.one(SQL + ' WHERE m.id=?', [String(id)]);
    if (!m) throw new HttpError(404, 'المباراة غير موجودة');
    return m;
  };
  const myRole = async (m, userId) => {
    if (await authz.isCaptain(m.home_team_id, userId)) return { side: 'home', captain: true };
    if (await authz.isCaptain(m.away_team_id, userId)) return { side: 'away', captain: true };
    if (await authz.memberOf(m.home_team_id, userId)) return { side: 'home', captain: false };
    if (await authz.memberOf(m.away_team_id, userId)) return { side: 'away', captain: false };
    return null;
  };
  const out = (m, role) => ({
    id: m.id, homeTeamId: m.home_team_id, homeName: m.home_name, awayTeamId: m.away_team_id, awayName: m.away_name,
    format: m.format, date: m.date, hour: m.hour, duration: m.duration, stadiumId: m.stadium_id || null, stadiumName: m.stadium_name || null,
    status: m.status, homeScore: m.home_score == null ? null : m.home_score, awayScore: m.away_score == null ? null : m.away_score,
    resultStatus: m.result_status, createdAt: m.created_at, requestId: m.request_id || null,
    mySide: role ? role.side : null, myCaptain: role ? role.captain : false
  });

  async function list(user, q) {
    const ids = (await db.q("SELECT team_id FROM team_members WHERE user_id=? AND status='active'", [user.id])).map(r => r.team_id);
    if (!ids.length) return { matches: [], total: 0 };
    const ph = ids.map(() => '?').join(',');
    const where = ['(m.home_team_id IN (' + ph + ') OR m.away_team_id IN (' + ph + '))'], p = ids.concat(ids);
    const teamId = q.get('teamId');
    if (teamId) { where.push('(m.home_team_id=? OR m.away_team_id=?)'); p.push(teamId, teamId); }
    const status = q.get('status');
    if (status) { if (!['scheduled', 'played', 'cancelled'].includes(status)) throw bad('الحالة غير صحيحة'); where.push('m.status=?'); p.push(status); }
    const rows = await db.q(SQL + ' WHERE ' + where.join(' AND ') + ' ORDER BY m.date DESC, m.hour DESC LIMIT 100', p);
    const outRows = [];
    for (const m of rows) outRows.push(out(m, await myRole(m, user.id)));
    return { matches: outRows, total: outRows.length };
  }

  async function detail(user, id) {
    const m = await one(id);
    const role = await myRole(m, user.id);
    if (!role) throw new HttpError(403, 'المباراة دي مش بتاعتك');
    const o = out(m, role);
    o.teamRatings = (await db.q('SELECT team_id, peer_score, rating_before, rating_after, delta, level_before, level_after FROM team_ratings WHERE match_id=?', [m.id]))
      .map(r => ({ teamId: r.team_id, peerScore: r.peer_score == null ? null : r.peer_score, before: r.rating_before, after: r.rating_after, delta: r.delta, levelBefore: r.level_before, levelAfter: r.level_after }));
    o.players = (await db.q(`SELECT m.user_id, u.name, m.role FROM team_members m JOIN users u ON u.id=m.user_id
      WHERE m.team_id IN (?,?) AND m.status='active' ORDER BY m.role DESC`, [m.home_team_id, m.away_team_id]))
      .map(x => ({ userId: x.user_id, name: x.name, role: x.role }));
    const myRatings = await db.q('SELECT rated_id, score FROM player_ratings WHERE match_id=? AND rater_id=?', [m.id, user.id]);
    o.myPlayerRatings = myRatings.map(r => ({ userId: r.rated_id, score: r.score }));
    o.canRateTeam = role.captain && m.result_status === 'confirmed';
    o.canRatePlayers = m.result_status === 'confirmed';
    return o;
  }

  /* إدخال النتيجة: الكابتن بس. لو الطرف التاني أدخل نفس النتيجة بتتأكد تلقائيًا،
     ولو أدخل نتيجة مختلفة بتبقى disputed. */
  async function result(user, id, b) {
    const m = await one(id);
    if (m.status !== 'scheduled') throw new HttpError(409, 'المباراة مش مجدولة');
    const role = await myRole(m, user.id);
    if (!role || !role.captain) throw new HttpError(403, 'إدخال النتيجة لكابتن الفريق فقط');
    const home = b.home, away = b.away;
    if (!Number.isInteger(home) || !Number.isInteger(away) || home < 0 || away < 0 || home > 99 || away > 99) throw bad('النتيجة غير صحيحة');
    const out = await db.tx(async t => {
      const cur = await t.one('SELECT * FROM matches WHERE id=? FOR UPDATE', [m.id]);
      if (cur.status !== 'scheduled') throw new HttpError(409, 'المباراة مش مجدولة');
      if (cur.result_status === 'confirmed') throw new HttpError(409, 'النتيجة مؤكدة بالفعل');
      const side = role.side;
      const other = side === 'home' ? 'away_submitted' : 'home_submitted';
      const mine = side === 'home' ? 'home_submitted' : 'away_submitted';
      if (cur.result_status === other) {
        const same = cur.home_score === home && cur.away_score === away;
        if (!same) {
          await t.run("UPDATE matches SET result_status='disputed', updated_at=? WHERE id=?", [now(), cur.id]);
          return { disputed: true };
        }
        await t.run("UPDATE matches SET result_status='confirmed', status='played', home_confirmed_at=?, away_confirmed_at=?, updated_at=? WHERE id=?", [now(), now(), now(), cur.id]);
        return { confirmed: true };
      }
      await t.run('UPDATE matches SET home_score=?, away_score=?, result_status=?, updated_at=? WHERE id=?', [home, away, mine, now(), cur.id]);
      return { submitted: true, status: mine };
    });
    if (out.confirmed) { await applyRating(m.id); await notifyResult(m, 'match_confirmed'); }
    else if (out.disputed) await notifyResult(m, 'match_dispute');
    else await notifyResult(m, 'match_result');
    return Object.assign({ ok: true }, out, { match: await detail(user, m.id) });
  }

  async function confirm(user, id) {
    const m = await one(id);
    if (m.status !== 'scheduled') throw new HttpError(409, 'المباراة مش مجدولة');
    const role = await myRole(m, user.id);
    if (!role || !role.captain) throw new HttpError(403, 'التأكيد لكابتن الفريق فقط');
    const submittedByMe = (role.side === 'home' && m.result_status === 'home_submitted') || (role.side === 'away' && m.result_status === 'away_submitted');
    if (submittedByMe) throw new HttpError(409, 'النتيجة دي انت اللي أدخلتها، التأكيد على الفريق التاني');
    if (m.result_status !== 'home_submitted' && m.result_status !== 'away_submitted') throw new HttpError(409, 'مفيش نتيجة مستنية تأكيد');
    await db.tx(async t => {
      const cur = await t.one('SELECT * FROM matches WHERE id=? FOR UPDATE', [m.id]);
      if (cur.result_status !== 'home_submitted' && cur.result_status !== 'away_submitted') throw new HttpError(409, 'النتيجة اتأكدت بالفعل');
      await t.run("UPDATE matches SET result_status='confirmed', status='played', home_confirmed_at=COALESCE(home_confirmed_at,?), away_confirmed_at=COALESCE(away_confirmed_at,?), updated_at=? WHERE id=?", [now(), now(), now(), cur.id]);
    });
    await applyRating(m.id);
    await notifyResult(m, 'match_confirmed');
    return { ok: true, match: await detail(user, m.id) };
  }

  async function dispute(user, id) {
    const m = await one(id);
    const role = await myRole(m, user.id);
    if (!role || !role.captain) throw new HttpError(403, 'الاعتراض لكابتن الفريق فقط');
    if (m.result_status === 'confirmed') throw new HttpError(409, 'النتيجة مؤكدة، مفيش اعتراض');
    await db.run("UPDATE matches SET result_status='disputed', updated_at=? WHERE id=?", [now(), m.id]);
    await notifyResult(m, 'match_dispute');
    return { ok: true };
  }

  async function cancel(user, id) {
    const m = await one(id);
    const role = await myRole(m, user.id);
    if (!role || !role.captain) throw new HttpError(403, 'الإلغاء لكابتن الفريق فقط');
    if (m.status === 'played') throw new HttpError(409, 'المباراة اتلعبت');
    if (m.status === 'cancelled') throw new HttpError(409, 'المباراة ملغية بالفعل');
    await db.tx(async t => {
      /* تحرير الموعد: صفوف match_slots بتتشال، وأعمدة home_slot/away_slot بترجع NULL
         عشان القيد الفريد مايمنعش حجز نفس الموعد في مباراة جديدة. */
      await t.run("UPDATE matches SET status='cancelled', home_slot=NULL, away_slot=NULL, updated_at=? WHERE id=?", [now(), m.id]);
      await t.run('DELETE FROM match_slots WHERE match_id=?', [m.id]);   // الموعد يتحرر
    });
    if (notify.cancelMatchReminder) await notify.cancelMatchReminder(m.id);
    await notifyResult(m, 'match_cancelled');
    return { ok: true };
  }

  /* محرك التقييم: مرة واحدة لكل فريق في المباراة (القيد الفريد هو الضمان) */
  async function applyRating(matchId) {
    const m = await db.one('SELECT * FROM matches WHERE id=?', [matchId]);
    if (!m || m.result_status !== 'confirmed' || m.home_score == null) return;
    const home = await db.one('SELECT * FROM teams WHERE id=?', [m.home_team_id]);
    const away = await db.one('SELECT * FROM teams WHERE id=?', [m.away_team_id]);
    if (!home || !away) return;
    const resHome = m.home_score > m.away_score ? 1 : m.home_score < m.away_score ? 0 : 0.5;
    for (const [team, opp, res] of [[home, away, resHome], [away, home, 1 - resHome]]) {
      const exists = await db.one('SELECT 1 x FROM team_ratings WHERE match_id=? AND team_id=?', [m.id, team.id]);
      if (exists) continue;
      const exp = 1 / (1 + Math.pow(10, ((opp.rating || seedOf(opp.level)) - (team.rating || seedOf(team.level))) / 400));
      const delta = Math.round(K * (res - exp));
      const before = team.rating || seedOf(team.level);
      const after = before + delta;
      const played = (team.rated_matches || 0) + 1;
      const level = played >= LEVEL_MIN_MATCHES ? levelOf(after) : team.level;
      await db.tx(async t => {
        await t.run('INSERT INTO team_ratings(match_id,team_id,rating_before,rating_after,delta,level_before,level_after,created_at) VALUES(?,?,?,?,?,?,?,?)',
          [m.id, team.id, before, after, delta, team.level, level, now()]);
        /* زيادة نسبية مش كتابة قيمة مطلقة: نتيجتان في نفس اللحظة لنفس الفريق كانت واحدة بتضيع */
        await t.run('UPDATE teams SET rating=rating+?, level=?, rated_matches=rated_matches+1, updated_at=? WHERE id=?', [delta, level, now(), team.id]);
      }).catch(e => { if (!(e && (e.code === 'ER_DUP_ENTRY' || /Duplicate entry/i.test(e.message || '')))) throw e; });
    }
  }

  /* تقدير الخصم: كابتن بيقيّم الفريق التاني 1..5، مرة واحدة، وبيعدّل ±10 */
  async function rateTeam(user, id, b) {
    const m = await one(id);
    if (m.result_status !== 'confirmed') throw new HttpError(409, 'التقييم بعد تأكيد النتيجة');
    const role = await myRole(m, user.id);
    if (!role || !role.captain) throw new HttpError(403, 'تقدير الخصم لكابتن الفريق فقط');
    const score = b.score;
    if (!Number.isInteger(score) || score < 1 || score > 5) throw bad('التقدير من 1 إلى 5', 'score');
    const ratedTeamId = role.side === 'home' ? m.away_team_id : m.home_team_id;
    const row = await db.one('SELECT * FROM team_ratings WHERE match_id=? AND team_id=?', [m.id, ratedTeamId]);
    if (!row) throw new HttpError(409, 'التقييم مش جاهز بعد');
    if (row.peer_score != null) throw new HttpError(409, 'الفريق ده اتقيّم بالفعل في المباراة دي');
    const adj = (score - 3) * 5;
    await db.tx(async t => {
      const upd = await t.run('UPDATE team_ratings SET peer_score=?, rating_after=rating_after+?, delta=delta+? WHERE id=? AND peer_score IS NULL', [score, adj, adj, row.id]);
      if (upd.changes !== 1) throw new HttpError(409, 'الفريق ده اتقيّم بالفعل');
      await t.run('UPDATE teams SET rating=rating+?, updated_at=? WHERE id=?', [adj, now(), ratedTeamId]);
    });
    return { ok: true, adjusted: adj };
  }

  /* تقييم اللاعبين: المشاركين بس، ولكل لاعب مرة واحدة من كل مقيِّم */
  async function ratePlayers(user, id, b) {
    const m = await one(id);
    if (m.result_status !== 'confirmed') throw new HttpError(409, 'التقييم بعد تأكيد النتيجة');
    const role = await myRole(m, user.id);
    if (!role) throw new HttpError(403, 'التقييم للمشاركين في المباراة فقط');
    const rows = Array.isArray(b.ratings) ? b.ratings.slice(0, 40) : [];
    if (!rows.length) throw bad('ابعت تقييم واحد على الأقل', 'ratings');
    const members = new Set((await db.q("SELECT user_id FROM team_members WHERE team_id IN (?,?) AND status='active'", [m.home_team_id, m.away_team_id])).map(r => r.user_id));
    let saved = 0;
    for (const r of rows) {
      const uid = +r.userId, score = +r.score;
      if (!Number.isInteger(uid) || uid === user.id) continue;
      if (!members.has(uid)) throw bad('اللاعب ده مش مشارك في المباراة', 'ratings');
      if (!Number.isInteger(score) || score < 1 || score > 5) throw bad('التقييم من 1 إلى 5', 'ratings');
      try {
        await db.run('INSERT INTO player_ratings(match_id,rater_id,rated_id,score,created_at) VALUES(?,?,?,?,?)', [m.id, user.id, uid, score, now()]);
        saved++;
      } catch (e) { if (!(e && (e.code === 'ER_DUP_ENTRY' || /Duplicate entry/i.test(e.message || '')))) throw e; }
    }
    return { ok: true, saved };
  }

  async function teamHistory(user, teamId) {
    const team = await authz.teamById(teamId);
    const rows = await db.q(SQL + ' WHERE (m.home_team_id=? OR m.away_team_id=?) AND m.status=\'played\' ORDER BY m.date DESC, m.hour DESC LIMIT 50', [team.id, team.id]);
    const ratings = await db.q('SELECT tr.*, m.date, m.hour, m.home_team_id, m.away_team_id FROM team_ratings tr JOIN matches m ON m.id=tr.match_id WHERE tr.team_id=? ORDER BY tr.created_at DESC LIMIT 50', [team.id]);
    return {
      team: authz.publicTeam(team),
      matches: rows.map(m => out(m, null)),
      ratings: ratings.map(r => ({ matchId: r.match_id, date: r.date, hour: r.hour, peerScore: r.peer_score == null ? null : r.peer_score, before: r.rating_before, after: r.rating_after, delta: r.delta, levelBefore: r.level_before, levelAfter: r.level_after }))
    };
  }

  async function notifyResult(m, type) {
    const title = type === 'match_confirmed' ? 'تم تأكيد نتيجة المباراة' : type === 'match_dispute' ? 'النتيجة عليها خلاف' : type === 'match_cancelled' ? 'تم إلغاء المباراة' : 'تم إدخال نتيجة';
    const link = '/community/matches/' + m.id;
    const ids = (await db.q("SELECT user_id FROM team_members WHERE team_id IN (?,?) AND role='captain' AND status='active'", [m.home_team_id, m.away_team_id])).map(r => r.user_id);
    for (const uid of ids) await notify.add({ userId: uid, type, title, body: m.home_name + ' × ' + m.away_name + ' — ' + m.date, link, ref: 'mt:' + m.id + ':' + type });
  }

  async function route(req, res, url, user) {
    const m = req.method, p = url.pathname;
    let mm;
    if (p === '/api/community/matches' && m === 'GET') { authz.communityUser(user); return send(res, 200, await list(user, url.searchParams)), true; }
    if (m === 'GET' && (mm = p.match(/^\/api\/community\/matches\/(MT-[A-F0-9]+)$/))) { authz.communityUser(user); return send(res, 200, { match: await detail(user, mm[1]) }), true; }
    if (m === 'POST' && (mm = p.match(/^\/api\/community\/matches\/(MT-[A-F0-9]+)\/result$/))) { authz.communityUser(user); return send(res, 200, await result(user, mm[1], await readBody(req, 3000))), true; }
    if (m === 'POST' && (mm = p.match(/^\/api\/community\/matches\/(MT-[A-F0-9]+)\/confirm$/))) { authz.communityUser(user); return send(res, 200, await confirm(user, mm[1])), true; }
    if (m === 'POST' && (mm = p.match(/^\/api\/community\/matches\/(MT-[A-F0-9]+)\/dispute$/))) { authz.communityUser(user); return send(res, 200, await dispute(user, mm[1])), true; }
    if (m === 'POST' && (mm = p.match(/^\/api\/community\/matches\/(MT-[A-F0-9]+)\/cancel$/))) { authz.communityUser(user); return send(res, 200, await cancel(user, mm[1])), true; }
    if (m === 'POST' && (mm = p.match(/^\/api\/community\/matches\/(MT-[A-F0-9]+)\/rate-team$/))) { authz.communityUser(user); return send(res, 200, await rateTeam(user, mm[1], await readBody(req, 2000))), true; }
    if (m === 'POST' && (mm = p.match(/^\/api\/community\/matches\/(MT-[A-F0-9]+)\/rate-players$/))) {
      authz.communityUser(user);
      if (limited('rate:' + user.id, 30, 3600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
      return send(res, 200, await ratePlayers(user, mm[1], await readBody(req, 8000))), true;
    }
    if (m === 'GET' && (mm = p.match(/^\/api\/community\/teams\/(TM-[A-F0-9]+)\/ratings$/))) { authz.communityUser(user); return send(res, 200, await teamHistory(user, mm[1])), true; }
    return false;
  }

  return { route, list, detail, result, confirm, dispute, cancel, rateTeam, ratePlayers, applyRating, teamHistory, levelOf, seedOf };
};
