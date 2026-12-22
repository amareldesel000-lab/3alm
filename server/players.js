'use strict';
/* ============================================================================
   ملف اللاعب (المرحلة 2).
   ----------------------------------------------------------------------------
   الهوية تفضل في users (role='user')، والجدول players ملف شخصي 1:1 مفتاحه user_id.
   الصف بيتعمل أول مرة اللاعب يحفظ ملفه؛ قبل كده الـAPI بيرجّع قيم افتراضية من
   بيانات الحساب بدل ما يفشل.
   كل استجابة لغيره بتخرج من publicPlayer: مفيش بريد ولا تليفون ولا أي وسيلة تواصل.
   ========================================================================== */
const POS = ['gk', 'def', 'mid', 'fwd'], LVL = ['beginner', 'average', 'strong'], FMT = ['5', '7', '11'];
const POS_AR = { gk: 'حارس', def: 'دفاع', mid: 'وسط', fwd: 'هجوم' };

module.exports = function createPlayers(d) {
  const { db, now, HttpError, bad, send, readBody, limited, storage, authz } = d;

  const isInt = v => Number.isInteger(v);
  const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

  const rowOf = userId => db.one('SELECT p.*, u.name FROM players p JOIN users u ON u.id=p.user_id WHERE p.user_id=?', [userId]);
  const teamsOf = async userId => (await db.q("SELECT t.id,t.name,t.level,t.format,t.location,m.role FROM team_members m JOIN teams t ON t.id=m.team_id WHERE m.user_id=? AND m.status='active' AND t.status='active' ORDER BY t.created_at", [userId]))
    .map(t => ({ id: t.id, name: t.name, level: t.level, format: t.format, location: t.location, role: t.role }));

  async function profile(userId) {
    const r = await rowOf(userId);
    if (r) return authz.publicPlayer(r, await teamsOf(userId));
    const u = await db.one("SELECT id,name FROM users WHERE id=? AND role='user'", [userId]);
    if (!u) throw new HttpError(404, 'اللاعب غير موجود');
    return authz.publicPlayer({ user_id: u.id, name: u.name, level: 'average', format: '7', days_mask: 127, hour_from: 16, hour_to: 23 }, await teamsOf(userId));
  }

  /* تحقق من الحقول: بيقبل جزئي (للتعديل) وكامل (لأول حفظ) */
  function clean(b) {
    const o = {};
    if (b.position !== undefined) { if (b.position === null || b.position === '') o.position = null; else if (!POS.includes(b.position)) throw bad('المركز غير صحيح', 'position'); else o.position = b.position; }
    if (b.level !== undefined) { if (!LVL.includes(b.level)) throw bad('المستوى غير صحيح', 'level'); o.level = b.level; }
    if (b.format !== undefined) { if (!FMT.includes(b.format)) throw bad('الصيغة لازم تكون 5 أو 7 أو 11', 'format'); o.format = b.format; }
    if (b.location !== undefined) { if (typeof b.location !== 'string' || b.location.length > 160) throw bad('المنطقة غير صحيحة', 'location'); o.location = b.location.trim(); }
    if (b.bio !== undefined) { if (typeof b.bio !== 'string' || b.bio.length > 600) throw bad('النبذة طويلة جدًا (600 حرف)', 'bio'); o.bio = b.bio.trim(); }
    if (b.daysMask !== undefined) { if (!isInt(b.daysMask) || b.daysMask < 0 || b.daysMask > 127) throw bad('أيام التفرغ غير صحيحة', 'daysMask'); o.days_mask = b.daysMask; }
    if (b.hourFrom !== undefined) { if (!isInt(b.hourFrom) || b.hourFrom < 0 || b.hourFrom > 23) throw bad('من ساعة غير صحيحة', 'hourFrom'); o.hour_from = b.hourFrom; }
    if (b.hourTo !== undefined) { if (!isInt(b.hourTo) || b.hourTo < 1 || b.hourTo > 24) throw bad('إلى ساعة غير صحيحة', 'hourTo'); o.hour_to = b.hourTo; }
    if (b.visibility !== undefined) { if (!['public', 'hidden'].includes(b.visibility)) throw bad('الظهور غير صحيح', 'visibility'); o.visibility = b.visibility; }
    if (b.looking !== undefined) o.looking = b.looking ? 1 : 0;
    return o;
  }

  async function save(user, b) {
    const o = clean(b || {});
    const cur = await rowOf(user.id);
    const from = o.hour_from !== undefined ? o.hour_from : (cur ? cur.hour_from : 16);
    const to = o.hour_to !== undefined ? o.hour_to : (cur ? cur.hour_to : 23);
    if (from >= to) throw bad('وقت البداية لازم يكون قبل النهاية', 'hourFrom');
    if (!cur) {
      await db.run('INSERT INTO players(user_id,position,level,format,location,days_mask,hour_from,hour_to,bio,visibility,looking,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [user.id, o.position === undefined ? null : o.position, o.level || 'average', o.format || '7', o.location || '', o.days_mask === undefined ? 127 : o.days_mask,
          from, to, o.bio || '', o.visibility || 'public', o.looking || 0, now(), now()]);
    } else if (Object.keys(o).length) {
      const sets = Object.keys(o).map(k => '`' + k + '`=?');
      await db.run('UPDATE players SET ' + sets.join(', ') + ', updated_at=? WHERE user_id=?', Object.values(o).concat([now(), user.id]));
    }
    return profile(user.id);
  }

  /* البحث: فلاتر المركز والمستوى والصيغة والمنطقة واليوم. الفلترة على القاعدة
     مش في المتصفح، والحظر بين الطرفين بيستبعد اللاعب من القائمة. */
  async function search(user, q) {
    const where = ["u.role='user'", "u.status='active'", "COALESCE(p.visibility,'public')='public'"];
    const p = [];
    const position = q.get('position'), level = q.get('level'), format = q.get('format'), area = (q.get('area') || '').trim(), day = q.get('day'), name = (q.get('q') || '').trim();
    if (position) { if (!POS.includes(position)) throw bad('المركز غير صحيح'); where.push('p.position=?'); p.push(position); }
    if (level) { if (!LVL.includes(level)) throw bad('المستوى غير صحيح'); where.push('COALESCE(p.level,\'average\')=?'); p.push(level); }
    if (format) { if (!FMT.includes(format)) throw bad('الصيغة غير صحيحة'); where.push('COALESCE(p.format,\'7\')=?'); p.push(format); }
    if (area) { where.push('COALESCE(p.location,\'\') LIKE ?'); p.push('%' + area + '%'); }
    if (day !== null && day !== undefined && day !== '') { const bit = +day; if (!isInt(bit) || bit < 0 || bit > 6) throw bad('اليوم غير صحيح'); where.push('(COALESCE(p.days_mask,127) & ?)<>0'); p.push(1 << bit); }
    if (name) { where.push('u.name LIKE ?'); p.push('%' + name.slice(0, 40) + '%'); }
    const lim = Math.min(50, Math.max(1, +q.get('limit') || 20)), off = Math.max(0, +q.get('offset') || 0);
    const total = (await db.one('SELECT COUNT(*) n FROM users u LEFT JOIN players p ON p.user_id=u.id WHERE ' + where.join(' AND '), p)).n;
    const rows = await db.q('SELECT u.id user_id, u.name, p.* FROM users u LEFT JOIN players p ON p.user_id=u.id WHERE ' + where.join(' AND ') + ' ORDER BY u.id DESC LIMIT ' + lim + ' OFFSET ' + off, p);
    const out = [];
    for (const r of rows) {
      if (r.user_id !== user.id && await authz.blockedEither(user.id, r.user_id)) continue;
      out.push(authz.publicPlayer(r, await teamsOf(r.user_id)));
    }
    return { players: out, total, limit: lim, offset: off, positions: POS, levels: LVL, formats: FMT };
  }

  async function one(user, id) {
    const uid = +id;
    if (!isInt(uid)) throw new HttpError(404, 'اللاعب غير موجود');
    const u = await db.one("SELECT id,name FROM users WHERE id=? AND role='user' AND status='active'", [uid]);
    if (!u) throw new HttpError(404, 'اللاعب غير موجود');
    if (await authz.blockedEither(user.id, uid)) throw new HttpError(404, 'اللاعب غير موجود');
    const r = await rowOf(uid);
    if (r && r.visibility === 'hidden' && uid !== user.id) throw new HttpError(404, 'اللاعب غير موجود');
    return { player: await profile(uid) };
  }

  /* صورة اللاعب: نفس مسار صور الملاعب (dataUrl مصغّرة في المتصفح قبل الرفع) */
  async function photo(user, b) {
    const mt = typeof b.dataUrl === 'string' && b.dataUrl.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!mt) throw bad('الصورة يجب أن تكون JPG أو PNG أو WEBP');
    const buf = Buffer.from(mt[2], 'base64');
    if (buf.length > 1800000) throw bad('حجم الصورة كبير (الحد 1.8 ميجابايت)');
    const name = require('crypto').randomBytes(8).toString('hex') + '.' + (mt[1] === 'jpeg' ? 'jpg' : mt[1]);
    await storage.put('uploads/' + name, buf, mt[1] === 'png' ? 'image/png' : mt[1] === 'webp' ? 'image/webp' : 'image/jpeg');
    const cur = await rowOf(user.id);
    const old = cur && cur.avatar_key;
    if (!cur) await db.run('INSERT INTO players(user_id,avatar_key,created_at,updated_at) VALUES(?,?,?,?)', [user.id, 'uploads/' + name, now(), now()]);
    else await db.run('UPDATE players SET avatar_key=?, updated_at=? WHERE user_id=?', ['uploads/' + name, now(), user.id]);
    if (old && old !== 'uploads/' + name && /^uploads\/[a-f0-9]+\.(jpg|png|webp)$/.test(old)) { try { await storage.del(old); } catch (e) {} }
    return profile(user.id);
  }

  /* موجّه المسارات. بيرجّع true لو المسار اتعالج. */
  async function route(req, res, url, user) {
    const m = req.method, p = url.pathname, q = url.searchParams;
    if (p === '/api/community/me' && m === 'GET') { authz.communityUser(user); return send(res, 200, { player: await profile(user.id) }), true; }
    if (p === '/api/community/me' && m === 'PUT') { authz.communityUser(user); return send(res, 200, { player: await save(user, await readBody(req, 8000)) }), true; }
    if (p === '/api/community/me/photo' && m === 'POST') {
      authz.communityUser(user);
      if (limited('cphoto:' + user.id, 10, 3600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
      return send(res, 201, { player: await photo(user, await readBody(req, 2600000)) }), true;
    }
    if (p === '/api/community/players' && m === 'GET') { authz.communityUser(user); return send(res, 200, await search(user, q)), true; }
    let mm;
    if (m === 'GET' && (mm = p.match(/^\/api\/community\/players\/(\d+)$/))) { authz.communityUser(user); return send(res, 200, await one(user, mm[1])), true; }
    return false;
  }

  return { route, profile, teamsOf, POS_AR, POS, LVL, FMT };
};
