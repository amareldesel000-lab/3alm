'use strict';
/* ============================================================================
   المهام المجدولة — تذكيرات المباريات المحفوظة في قاعدة البيانات.
   ----------------------------------------------------------------------------
   المشكلة: مؤقّت في الذاكرة (setInterval) بيموت مع أي إعادة تشغيل أو نشر،
   فتذكير «فاضل ساعة على المباراة» يضيع بلا أثر.

   الحل: المهمة صف في جدول scheduled_jobs.
     • enqueue بيكتب الصف بـrun_at = وقت التنفيذ المطلوب. (kind, ref) فريد،
       فتسجيل نفس التذكير مرتين مستحيل.
     • الworker بيلقط المستحق كل نبضة: SELECT للمستحق، وبعدها UPDATE شرطي
       (status='pending') — اللي بيرجع changes=1 هو اللي بينفّذ. الجهاز التاني
       (أو العملية التانية) بيرجع 0 ويكمّل. مفيش تنفيذ مزدوج.
     • إعادة التشغيل: الصفوف اللي كانت running وخلص وقت قفلها بترجع pending
       في recover()، فالمهمة ما بتضيعش.
     • فشل التنفيذ: attempts+1 وإعادة جدولة قصيرة، وبعد MAX محاولات بتتحول
       missed (متسجّلة بخطئها) — بدون حلقة لا نهائية.
   ========================================================================== */
const crypto = require('crypto');
const MAX_ATTEMPTS = 4;
const LOCK_MS = 120000;

module.exports = function createJobs(d) {
  const { db, now } = d;
  const handlers = new Map();

  function register(kind, fn) {
    if (typeof fn === 'function') handlers.set(String(kind), fn);
    return fn;
  }

  /* جدولة مهمة. runAt بالمللي ثانية (UTC). بيرجّع true لو الصف اتكتب جديد.
     ref فاضي = مهمة من غير منع تكرار، فبنولّد مرجعًا عشوائيًا: العمود داخل مفتاح فريد
     وMySQL بتسمح بعدد لا نهائي من NULL فيه، فكان ممكن يتكتب نفس الصف مرتين. */
  async function enqueue(kind, runAt, payload, ref) {
    const k = String(kind || '').slice(0, 40);
    if (!k) return false;
    const key = ref ? String(ref).slice(0, 120)
      : k + ':auto:' + crypto.createHash('sha256').update(JSON.stringify(payload || {})).digest('hex').slice(0, 24);
    const r = await db.run('INSERT INTO scheduled_jobs(kind,ref,run_at,payload,status,created_at) VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE id=id',
      [k, key, Math.round(+runAt || now()), JSON.stringify(payload || {}), 'pending', now()]);
    return r.changes === 1;
  }

  /* إلغاء مهمة لسه ما اتنفّذتش (حجز اتلغى / مباراة اتلغت) */
  async function cancel(kind, ref) {
    if (!ref) return 0;
    return (await db.run("UPDATE scheduled_jobs SET status='cancelled', done_at=? WHERE kind=? AND ref=? AND status='pending'", [now(), String(kind), String(ref).slice(0, 120)])).changes;
  }

  /* إعادة المهام اللي كانت شغالة واتقطعت (إعادة تشغيل في نص التنفيذ) */
  async function recover() {
    try {
      return (await db.run("UPDATE scheduled_jobs SET status='pending', locked_until=NULL WHERE status='running' AND locked_until<?", [now()])).changes;
    } catch (e) { return 0; }
  }

  /* تنفيذ المستحق مرة واحدة. بيرجّع عدد المهام اللي اتنفذت بنجاح. */
  async function runDue(limit) {
    const max = Math.min(100, Math.max(1, +limit || 25));
    let done = 0;
    let due = [];
    try { due = await db.q("SELECT * FROM scheduled_jobs WHERE status='pending' AND run_at<=? ORDER BY run_at, id LIMIT " + max, [now()]); }
    catch (e) { console.error('[مهام مجدولة] تعذّر القراءة:', e.message); return 0; }
    for (const job of due) {
      const claim = await db.run("UPDATE scheduled_jobs SET status='running', locked_until=? WHERE id=? AND status='pending'", [now() + LOCK_MS, job.id]);
      if (claim.changes !== 1) continue;                      // عملية تانية سبقتنا
      const fn = handlers.get(job.kind);
      if (!fn) {
        await db.run("UPDATE scheduled_jobs SET status='missed', last_error=?, done_at=? WHERE id=?", ['نوع مهمة غير معروف: ' + job.kind, now(), job.id]);
        continue;
      }
      let payload = {};
      try { payload = JSON.parse(job.payload || '{}'); } catch (e) { payload = {}; }
      try {
        await fn(payload, job);
        await db.run("UPDATE scheduled_jobs SET status='done', done_at=?, locked_until=NULL WHERE id=?", [now(), job.id]);
        done++;
      } catch (e) {
        const attempts = (job.attempts || 0) + 1, dead = attempts >= MAX_ATTEMPTS;
        await db.run('UPDATE scheduled_jobs SET status=?, attempts=?, last_error=?, locked_until=NULL, run_at=? WHERE id=?',
          [dead ? 'missed' : 'pending', attempts, String((e && e.message) || e).slice(0, 300), now() + Math.min(300000, attempts * 15000), job.id]);
        console.error('[مهام مجدولة] فشل تنفيذ ' + job.kind + '#' + job.id + ':', (e && e.message) || e);
      }
    }
    return done;
  }

  /* نبضة دورية. start بيتنادى مرة واحدة من notify.start() — مفيش مؤقّت تاني. */
  function start(tickMs) {
    const iv = setInterval(() => { runDue().catch(() => {}); }, tickMs);
    if (iv.unref) iv.unref();
    return iv;
  }

  async function stats() {
    const rows = await db.q('SELECT status, COUNT(*) n FROM scheduled_jobs GROUP BY status');
    const out = { pending: 0, running: 0, done: 0, cancelled: 0, missed: 0 };
    rows.forEach(r => { out[r.status] = r.n; });
    return out;
  }

  return { register, enqueue, cancel, runDue, recover, start, stats, MAX_ATTEMPTS };
};
