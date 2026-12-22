'use strict';
/* ============================================================================
   البلاغات (المرحلة 7) — إبلاغ عن لاعب أو فريق أو رسالة، وطابور مراجعة للمسؤول.
   ----------------------------------------------------------------------------
   • البلاغ بيتسجل بمن أبلغ، ونوع الهدف ومعرّفه، والسبب، وتفاصيل اختيارية.
   • الطابور في مسار منفصل مرقّم (/api/admin/community/reports) بدل ما نكبّر
     استجابة /api/admin/overview اللي بترجّع كل الأقسام مرة واحدة.
   • القرار (مراجعة/إجراء/رفض) بيتسجل بمن قرر ووقته، والإجراء نفسه (إيقاف حساب
     أو حظر فريق) بيتم من مسارات الإدارة الموجودة.
   ========================================================================== */
const TYPES = ['user', 'team', 'message'], REASONS = ['harassment', 'spam', 'fake', 'contact_info', 'other'], DECISIONS = ['reviewed', 'actioned', 'dismissed'];

module.exports = function createReports(d) {
  const { db, now, HttpError, bad, send, readBody, needRole, limited } = d;

  async function create(user, b) {
    const targetType = b.targetType, targetId = String(b.targetId || '');
    if (!TYPES.includes(targetType)) throw bad('نوع الهدف غير صحيح', 'targetType');
    if (!targetId || targetId.length > 64) throw bad('اختار الهدف', 'targetId');
    if (!REASONS.includes(b.reason)) throw bad('السبب غير صحيح', 'reason');
    const details = typeof b.details === 'string' ? b.details.replace(/<[^>]*>/g, ' ').trim().slice(0, 600) : '';
    let exists = null;
    if (targetType === 'user') exists = await db.one("SELECT id FROM users WHERE id=? AND role='user'", [+targetId]);
    if (targetType === 'team') exists = await db.one('SELECT id FROM teams WHERE id=?', [targetId]);
    if (targetType === 'message') exists = await db.one('SELECT id FROM conversation_messages WHERE id=?', [+targetId]);
    if (!exists) throw new HttpError(404, 'الهدف غير موجود');
    if (targetType === 'user' && +targetId === user.id) throw bad('ماينفعش تبلّغ عن نفسك');
    await db.run('INSERT INTO reports(reporter_id,target_type,target_id,reason,details,status,created_at) VALUES(?,?,?,?,?,?,?)', [user.id, targetType, targetId, b.reason, details, 'open', now()]);
    return { ok: true };
  }

  async function queue(user, q) {
    needRole(user, 'admin');
    const status = q.get('status') || 'open';
    if (!['open', ...DECISIONS, 'all'].includes(status)) throw bad('الحالة غير صحيحة');
    const where = status === 'all' ? '1=1' : 'r.status=?';
    const p = status === 'all' ? [] : [status];
    const lim = Math.min(100, Math.max(1, +q.get('limit') || 50)), off = Math.max(0, +q.get('offset') || 0);
    const total = (await db.one('SELECT COUNT(*) n FROM reports r WHERE ' + where, p)).n;
    const rows = await db.q('SELECT r.*, u.name reporter_name FROM reports r JOIN users u ON u.id=r.reporter_id WHERE ' + where + ' ORDER BY r.created_at DESC LIMIT ' + lim + ' OFFSET ' + off, p);
    return {
      reports: rows.map(r => ({ id: r.id, reporterId: r.reporter_id, reporterName: r.reporter_name, targetType: r.target_type, targetId: r.target_id, reason: r.reason, details: r.details, status: r.status, decidedBy: r.decided_by, decidedAt: r.decided_at, createdAt: r.created_at })),
      total, limit: lim, offset: off
    };
  }

  async function decide(user, id, b) {
    needRole(user, 'admin');
    const status = b.status;
    if (!DECISIONS.includes(status)) throw bad('القرار غير صحيح', 'status');
    const r = await db.one('SELECT * FROM reports WHERE id=?', [+id]);
    if (!r) throw new HttpError(404, 'البلاغ غير موجود');
    await db.run('UPDATE reports SET status=?, decided_by=?, decided_at=? WHERE id=?', [status, user.id, now(), r.id]);
    if (d.audit) await d.audit(user.id, 'report.decide', 'report', r.id, { status, targetType: r.target_type, targetId: r.target_id });
    return { ok: true, status };
  }

  async function route(req, res, url, user) {
    const m = req.method, p = url.pathname;
    let mm;
    if (p === '/api/community/reports' && m === 'POST') {
      if (!user) throw new HttpError(401, 'يجب تسجيل الدخول أولًا');
      if (limited('rep:' + user.id, 10, 3600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
      return send(res, 201, await create(user, await readBody(req, 4000))), true;
    }
    if (p === '/api/admin/community/reports' && m === 'GET') return send(res, 200, await queue(user, url.searchParams)), true;
    if (m === 'POST' && (mm = p.match(/^\/api\/admin\/community\/reports\/(\d+)\/decide$/))) return send(res, 200, await decide(user, mm[1], await readBody(req, 2000))), true;
    return false;
  }

  return { route, create, queue, decide, TYPES, REASONS, DECISIONS };
};
