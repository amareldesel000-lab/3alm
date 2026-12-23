'use strict';
/* إشعارات داخل الموقع + بريد للحظات المهمة فقط (تأكيد الحجز، الإلغاء، تذكير قبل المباراة).
   كل الدوال هنا «آمنة»: أي فشل في الإشعار أو البريد يُسجَّل ولا يوقف الطلب ولا الخادم.
   كل الاستعلامات async لأن قاعدة البيانات MySQL (mysql2/promise). */
module.exports = function createNotify(d) {
  const { db, now, mail } = d;
  const push = d.push || null;   // طبقة إشعارات المتصفح (server/push.js) — اختيارية: لو مش موجودة كل حاجة بتشتغل عادي
  const emailverify = require('./emailverify');   // سياسة تأكيد البريد (3.7.3): اختياري افتراضيًا
  const jobs = d.jobs || null;   // المهام المجدولة (server/jobs.js) — التذكيرات محفوظة في القاعدة، مش في الذاكرة
  // جداول notifications تُنشأ في db.migrate() قبل تشغيل هذا الملف.

  /* ---------- تفضيلات الإشعارات ----------
     كل نوع إشعار بينتمي لفئة، والمستخدم بيقفل الفئة اللي مش عايزها.
     النوع اللي مش في الخريطة (أمان الحساب، تأكيد البريد، كلمة السر…) بيوصل دايمًا.
     مفيش صف في notification_prefs = كل الفئات مفتوحة (السلوك القديم بالحرف). */
  const CATS = ['booking', 'reminder', 'community', 'message'];
  const CAT = {
    booking_created: 'booking', booking_new: 'booking', booking_confirmed: 'booking', booking_cancelled: 'booking',
    cancel_request: 'booking', cancel_decided: 'booking', payment_paid: 'booking', payment_rejected: 'booking', payment_review: 'booking',
    reminder: 'reminder', match_reminder: 'reminder',
    team_invite: 'community', join_request: 'community', join_decided: 'community', member_removed: 'community', member_left: 'community',
    challenge_new: 'community', challenge_decided: 'community',
    match_confirmed: 'community', match_dispute: 'community', match_cancelled: 'community', match_result: 'community',
    community_message: 'message'
  };
  const prefCache = new Map();   // userId → { at, p }
  const PREF_TTL = 30000;
  function clearPrefCache(userId) { if (userId == null) prefCache.clear(); else prefCache.delete(+userId); }

  async function prefsOf(userId) {
    const id = +userId;
    const hit = prefCache.get(id);
    if (hit && now() - hit.at < PREF_TTL) return hit.p;
    const p = { booking: true, reminder: true, community: true, message: true };
    try {
      const row = await db.one('SELECT booking,reminder,community,message FROM notification_prefs WHERE user_id=?', [id]);
      if (row) CATS.forEach(c => { p[c] = !!row[c]; });
    } catch (e) { /* الجدول مش موجود؟ كل حاجة مفتوحة */ }
    prefCache.set(id, { at: now(), p });
    return p;
  }

  async function setPrefs(userId, patch) {
    const cur = await prefsOf(userId);
    const next = Object.assign({}, cur);
    CATS.forEach(c => { if (patch && patch[c] !== undefined) next[c] = !!patch[c]; });
    await db.run('INSERT INTO notification_prefs(user_id,booking,reminder,community,message,updated_at) VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE booking=VALUES(booking),reminder=VALUES(reminder),community=VALUES(community),message=VALUES(message),updated_at=VALUES(updated_at)',
      [userId, next.booking ? 1 : 0, next.reminder ? 1 : 0, next.community ? 1 : 0, next.message ? 1 : 0, now()]);
    clearPrefCache(userId);
    return next;
  }

  async function allowed(userId, type) {
    const cat = CAT[type];
    if (!cat) return true;                       // مش ضمن الفئات: بيوصل دايمًا
    const p = await prefsOf(userId);
    return p[cat] !== false;
  }

  /* إنشاء إشعار. ref يمنع التكرار (نفس الإشعار لنفس المستخدم مرة واحدة).
     بعد ما الإشعار يتسجل، بيتوصّل لنفس المستخدم كإشعار متصفح (موبايل/كمبيوتر) لو فعّل الإشعارات.
     نفس النص ونفس الرابط — مفيش أي صياغة تانية ولا منطق إشعارات جديد.
     الفئة المطفية عند المستخدم ما بتتكتبش ولا بتتبعت (لا في الموقع ولا على الموبايل). */
  async function add(o) {
    try {
      if (!o || !o.userId) return 0;
      const ref = String(o.ref || '').slice(0, 80);
      const type = String(o.type || 'info').slice(0, 40), title = String(o.title || '').slice(0, 160);
      const body = String(o.body || '').slice(0, 400), link = String(o.link || '').slice(0, 200);
      if (!(await allowed(o.userId, type))) return 0;
      /* ref_key عمود عادي (مش مولّد، لأن TiDB ما بيدعمهاش): NULL لما مفيش مرجع، فالإشعارات العادية تتكرر عادي */
      const r = await db.run('INSERT IGNORE INTO notifications(user_id,type,title,body,link,ref,ref_key,created_at) VALUES(?,?,?,?,?,?,?,?)',
        [o.userId, type, title, body, link, ref, ref || null, now()]);
      /* إشعار المتصفح: فوري وبدون انتظار — فشله ما يأثرش على الطلب ولا على الإشعار داخل الموقع */
      if (r.changes && push) {
        try { Promise.resolve(push.send(o.userId, { title, body, link, tag: ref, type }, { urgent: type === 'reminder' || type === 'match_reminder' })).catch(() => {}); }
        catch (e) { /* لا شيء */ }
      }
      return r.changes;
    } catch (e) { console.error('[إشعارات] تعذّر الحفظ:', e.message); return 0; }
  }

  async function unread(userId) {
    try { return (await db.one('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read_at IS NULL', [userId])).n; } catch (e) { return 0; }
  }

  async function list(userId, o = {}) {
    const lim = Math.min(100, Math.max(1, +o.limit || 50)), off = Math.max(0, +o.offset || 0);
    try {
      const total = (await db.one('SELECT COUNT(*) n FROM notifications WHERE user_id=?', [userId])).n;
      const items = await db.q('SELECT id,type,title,body,link,read_at readAt,created_at createdAt FROM notifications WHERE user_id=? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?', [userId, lim, off]);
      return { items, total, unread: await unread(userId) };
    } catch (e) { return { items: [], total: 0, unread: 0 }; }
  }

  /* ids = null يعني «علّم الكل كمقروء» */
  async function markRead(userId, ids) {
    try {
      if (ids == null) return (await db.run('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL', [now(), userId])).changes;
      let n = 0;
      for (const id of ids.slice(0, 200)) {
        if (!Number.isInteger(+id)) continue;
        n += (await db.run('UPDATE notifications SET read_at=? WHERE id=? AND user_id=? AND read_at IS NULL', [now(), +id, userId])).changes;
      }
      return n;
    } catch (e) { return 0; }
  }

  /* بريد اختياري: يُرسل فقط لو البريد مُهيأ، والحساب مؤكَّد (أو التأكيد اختياري). لا ينتظر ولا يفشل الطلب.
     في 3.7.3 التأكيد اختياري افتراضيًا، فالحسابات الجديدة كلها غير مؤكدة — لو قفلنا البريد عليها
     مش هيوصل إشعار لأي حد. لما REQUIRE_EMAIL_VERIFICATION=1 يرجع الشرط القديم بالحرف. */
  async function emailTo(userId, tpl) {
    try {
      if (!mail || typeof mail.send !== 'function' || !mail.configured()) return false;
      const u = await db.one('SELECT name,email,email_verified FROM users WHERE id=?', [userId]);
      if (!u || (!u.email_verified && emailverify.required())) return false;
      const t = mail.templates.notice({ name: u.name, title: tpl.title, lines: tpl.lines, cta: tpl.cta, link: tpl.link });
      Promise.resolve(mail.send(Object.assign({ to: u.email }, t))).catch(e => console.error('[إشعارات] فشل البريد:', e && e.message));
      return true;
    } catch (e) { console.error('[إشعارات] بريد:', e && e.message); return false; }
  }

  /* ---------- تذكير قبل المباراة بساعة (وظيفة دورية، مرة واحدة لكل حجز) ---------- */
  const TICK_MS = Math.max(1000, +process.env.NOTIFY_REMINDER_MS || 300000);   // 5 دقائق افتراضيًا
  const BEFORE_MS = +process.env.NOTIFY_REMINDER_BEFORE_MS || 60 * 60000;    // «قبل المباراة بساعة» (كانت ساعتين — عدّلها من NOTIFY_REMINDER_BEFORE_MS)
  const WINDOW_MS = +process.env.NOTIFY_REMINDER_WINDOW_MS || 15 * 60000;    // هامش البحث حوالين الميعاد
  let busy = false;

  /* إرسال تذكير حجز واحد (نفس النص القديم بالحرف) */
  /* نص المدة الفعلية: حجز اتعمل قبل الموعد بعشر دقايق كان بيوصل له «فاضل ساعة» */
  const leadText = msLeft => {
    const mins = Math.max(0, Math.round(msLeft / 60000));
    if (mins >= 105) return 'ساعتين';
    if (mins >= 45) return 'ساعة';
    return mins + ' دقيقة';
  };
  async function sendBookingReminder(b, msLeft) {
    const when = b.date + ' الساعة ' + b.hour + ':00';
    const left = msLeft == null ? BEFORE_MS : msLeft;
    const lead = leadText(left);
    const made = await add({ userId: b.user_id, type: 'reminder', title: 'فاضل ' + lead + ' على مباراتك', body: 'ملعب ' + b.stadium + ' — ' + when, link: '/my-booking', ref: 'remind:' + b.id });
    if (!made) return false;   // اتذكّر قبل كده
    await emailTo(b.user_id, { title: 'فاضل ' + lead + ' على مباراتك', lines: ['ملعب ' + b.stadium + ' — ' + when + '.', 'لو مش هتقدر تلعب، تقدر تلغي من صفحة «حجوزاتي» قبل الموعد.'], cta: 'افتح حجوزاتي', link: (d.appUrl ? d.appUrl() : '') + '/my-booking' });
    return true;
  }

  /* مهمة «تذكير حجز»: بتتنفّذ من الworker بعد ما الصف يبقى مستحق */
  async function bookingReminderJob(p) {
    if (!p || !p.bookingId) return;
    const b = await db.one('SELECT b.id,b.user_id,b.date,b.hour,b.status,s.name stadium FROM bookings b JOIN stadiums s ON s.id=b.stadium_id WHERE b.id=?', [p.bookingId]);
    if (!b || b.status !== 'confirmed') return;               // اتلغى: مفيش تذكير
    const n = d.cairoNow(), left = d.wall(b.date, b.hour) - n.wall;
    if (left <= 0) return;                                    // الميعاد عدّى: التذكير بقى بلا معنى
    await sendBookingReminder(b, left);
  }

  /* مهمة «تذكير مباراة»: الكابتنين الاتنين، قبل الموعد بساعة، مرة واحدة */
  async function matchReminderJob(p) {
    if (!p || !p.matchId) return;
    const m = await db.one(`SELECT m.id,m.date,m.hour,m.status,m.home_team_id,m.away_team_id,h.name home_name,a.name away_name,s.name stadium
      FROM matches m JOIN teams h ON h.id=m.home_team_id JOIN teams a ON a.id=m.away_team_id LEFT JOIN stadiums s ON s.id=m.stadium_id WHERE m.id=?`, [p.matchId]);
    if (!m || m.status !== 'scheduled') return;
    const n = d.cairoNow(), left = d.wall(m.date, m.hour) - n.wall;
    if (left <= 0) return;
    const lead = leadText(left);
    const when = m.date + ' الساعة ' + m.hour + ':00' + (m.stadium ? ' — ملعب ' + m.stadium : '');
    const ids = (await db.q("SELECT user_id FROM team_members WHERE team_id IN (?,?) AND role='captain' AND status='active'", [m.home_team_id, m.away_team_id])).map(r => r.user_id);
    for (const uid of ids) await add({ userId: uid, type: 'match_reminder', title: 'فاضل ' + lead + ' على مباراتك', body: m.home_name + ' × ' + m.away_name + ' — ' + when, link: '/community/matches/' + m.id, ref: 'mt-rem:' + m.id });
  }

  if (jobs) { jobs.register('booking_reminder', bookingReminderJob); jobs.register('match_reminder', matchReminderJob); }

  /* وقت التنفيذ على الساعة الحقيقية: أوقات الحجز محفوظة كتوقيت القاهرة مكتوب كـUTC،
     فبنحوّلها لفرق زمني بالنسبة لدلوقتي (نفس حساب left في الفحص الدوري). */
  function runAt(date, hour) {
    const n = d.cairoNow();
    return now() + (d.wall(date, hour) - n.wall) - BEFORE_MS;
  }

  /* جدولة تذكير حجز (بتتنادى وقت إنشاء الحجز، وكمان من الفحص الاحتياطي تحت) */
  async function scheduleBookingReminder(b) {
    if (!jobs || !b || !b.id) return false;
    return jobs.enqueue('booking_reminder', runAt(b.date, b.hour), { bookingId: b.id }, 'remind:' + b.id);
  }
  async function scheduleMatchReminder(m) {
    if (!jobs || !m || !m.id) return false;
    return jobs.enqueue('match_reminder', runAt(m.date, m.hour), { matchId: m.id }, 'mt-rem:' + m.id);
  }
  /* إلغاء التذكير المجدول (الحجز/المباراة اتلغت): الصف بيتشال من الطابور قبل ما يستحق */
  async function cancelBookingReminder(bookingId) {
    if (!jobs || !bookingId) return 0;
    return jobs.cancel('booking_reminder', 'remind:' + bookingId);
  }
  async function cancelMatchReminder(matchId) {
    if (!jobs || !matchId) return 0;
    return jobs.cancel('match_reminder', 'mt-rem:' + matchId);
  }

  /* الفحص الاحتياطي: بيدوّر على الحجوزات اللي في نافذة التذكير ويسجّل مهمة لكل واحدة.
     مفيد للحجوزات القديمة (قبل وجود المهام) ولو الحجز اتعمل قبل ما المهمة تتسجل.
     التسجيل مكرر؟ (kind, ref) الفريد بيرفضه، فمفيش تذكير مرتين. */
  async function remindOnce() {
    if (busy) return 0;
    busy = true;
    try {
      const n = d.cairoNow();
      const tomorrow = new Date(Date.parse(n.date + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
      const rows = await db.q("SELECT b.id,b.user_id,b.date,b.hour,b.duration,s.name stadium FROM bookings b JOIN stadiums s ON s.id=b.stadium_id WHERE b.status='confirmed' AND b.date IN (?,?)", [n.date, tomorrow]);
      for (const b of rows) {
        const left = d.wall(b.date, b.hour) - n.wall;
        if (left <= 0 || Math.abs(left - BEFORE_MS) > WINDOW_MS) continue;   // خارج نافذة التذكير (±15 دقيقة)
        if (jobs) await scheduleBookingReminder(b);
        else await sendBookingReminder(b, left);                             // بدون وحدة المهام: إرسال مباشر (توافق قديم)
      }
    } catch (e) { console.error('[إشعارات] التذكير الدوري:', e && e.message); }
    finally { busy = false; }
    if (!jobs) return 0;
    try { return await jobs.runDue(25); } catch (e) { return 0; }            // تنفيذ المستحق فورًا (تذكيرات المباريات كذلك)
  }

  function start() {
    if (jobs) jobs.recover().catch(() => {});
    remindOnce().catch(() => {});                  // مرة عند التشغيل
    const iv = setInterval(() => { remindOnce().catch(() => {}); }, TICK_MS);
    if (iv.unref) iv.unref();                      // لا يمنع إغلاق العملية
    return iv;
  }

  return { add, unread, list, markRead, emailTo, remindOnce, start, TICK_MS, prefsOf, setPrefs, allowed, CATS, CAT, scheduleBookingReminder, scheduleMatchReminder, cancelBookingReminder, cancelMatchReminder, clearPrefCache };
};
