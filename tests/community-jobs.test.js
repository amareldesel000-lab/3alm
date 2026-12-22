/* المرحلة 10: المهام المجدولة (تذكيرات المباريات) — صفوف في القاعدة، مش مؤقّت في الذاكرة.
   يثبت: الحجز بيسجّل مهمة، المهمة بتفضل موجودة بعد إعادة تشغيل الخادم وبتتنفّذ مرة واحدة،
   إلغاء الحجز أو المباراة بيلغي المهمة، والتسجيل المكرر مستحيل.
   التشغيل: node --no-warnings tests/community-jobs.test.js */
/* اختبارات الدخول القديمة بتشتغل على مسار كلمة المرور فقط. خطوة كود البريد ليها ملف مستقل: tests/login-otp.test.js */
process.env.OTP_REQUIRED = '0';
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('./sqlite-shim');
const { ok, summary, sleep, client, admin } = require('./community-helpers');

const used = new Set();
function slot(hoursAhead) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(Date.now() + hoursAhead * 3600000)).map(x => [x.type, x.value]));
  const date = p.year + '-' + p.month + '-' + p.day;
  let hour = Math.min(22, Math.max(9, +p.hour));
  while (used.has(date + ':' + hour) && hour < 23) hour++;
  used.add(date + ':' + hour);
  return { date, hour };
}

function start(dir, port, extra) {
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')], {
    env: Object.assign({}, process.env, { PORT: port, DATA_DIR: dir, ADMIN_PASSWORD: 'Adm1nTest99', OWNER_REG_LIMIT: '30', PAYMENT_DEMO: '0' }, extra || {})
  });
  const st = { port, log: '', srv };
  srv.stdout.on('data', d => st.log += d); srv.stderr.on('data', d => st.log += d);
  st.stop = () => new Promise(r => { if (srv.exitCode !== null) return r(); srv.once('exit', r); srv.kill('SIGKILL'); });
  st.ready = (async () => { for (let i = 0; i < 200 && !st.log.includes('http://localhost'); i++) await sleep(100); if (!st.log.includes('http://localhost')) throw new Error('SERVER DID NOT START\n' + st.log.slice(-1200)); return st; })();
  return st;
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-job-')), PORT = 4700 + Math.floor(Math.random() * 200);
  const db = () => new DatabaseSync(path.join(dir, 'app.db'));
  const one = (sql, ...a) => { const d = db(); try { return d.prepare(sql).get(...a); } finally { d.close(); } };
  const run = (sql, ...a) => { const d = db(); try { return d.prepare(sql).run(...a); } finally { d.close(); } };

  /* النبضة طويلة في البداية: مفيش تنفيذ تلقائي، عشان نتحكم في التوقيت */
  let srv = start(dir, PORT, { NOTIFY_REMINDER_MS: '600000', NOTIFY_REMINDER_BEFORE_MS: String(6 * 3600000) });
  try {
    await srv.ready;

    /* ---------- 1) تسجيل صاحب ملعب ولاعب ---------- */
    const adm = await admin(PORT);
    const code = (await adm.post('/api/admin/codes', { label: 'jobs owner', days: 7 })).body;
    const ow = client(PORT);
    ok('تسجيل صاحب الملعب', (await ow.post('/api/owner/register', { name: 'Owner Jobs', phone: '01099998888', email: 'own-jobs@t.com', password: 'Passw0rdX', code: code.code, stadiumName: 'Jobs Arena', address: 'Sohag, Egypt', locationAr: 'سوهاج', type: 'خماسي', players: 10, price: 150, open: 8, close: 24 })).status === 201);
    const st0 = (await ow.get('/api/owner/stadiums')).body.stadiums[0];
    await ow.put('/api/owner/stadiums/' + st0.id, { name: st0.name, address: 'Sohag', type: '5', price: 150, open: 8, close: 24, surface: 'Turf', size: '60x40', desc: 'x', features: [], published: true, bookable: true });
    await ow.put('/api/owner/stadiums/' + st0.id + '/payment', { paymob: { on: false } });   // دفع في الملعب: الاختبار عن التذكيرات مش عن الدفع
    const stadium = (await ow.get('/api/owner/stadiums')).body.stadiums[0];

    const pl = client(PORT);
    await pl.post('/api/register', { name: 'Player Jobs', email: 'pl-jobs@t.com', phone: '01011113333', password: 'Passw0rdX' });
    run("UPDATE users SET email_verified=1 WHERE email='pl-jobs@t.com'");
    await pl.post('/api/login', { email: 'pl-jobs@t.com', password: 'Passw0rdX' });
    const plId = one("SELECT id FROM users WHERE email='pl-jobs@t.com'").id;

    /* ---------- 2) الحجز بيسجّل مهمة تذكير ---------- */
    const s1 = slot(6);
    const b1 = await pl.post('/api/bookings', { stadiumId: stadium.id, date: s1.date, hour: s1.hour, duration: 1, name: 'Player Jobs', phone: '01011113333' });
    ok('الحجز اتعمل', b1.status === 201, b1.body);
    const ref = 'remind:' + b1.body.booking.id;
    let job = one('SELECT * FROM scheduled_jobs WHERE kind=? AND ref=?', 'booking_reminder', ref);
    ok('مهمة تذكير الحجز اتسجلت', !!job && job.status === 'pending', job);
    /* الموعد بعد 6 ساعات والتذكير قبل الموعد بـ6 ساعات: التنفيذ = بداية الموعد ناقص المدة بالظبط.
       (الحساب على الموعد نفسه مش على «الآن»، عشان الفحص ما يعتمدش على الساعة اللي بيتشغّل فيها) */
    const cairoWall = () => {
      const q = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
      return Date.UTC(+q.year, +q.month - 1, +q.day, +q.hour, +q.minute);
    };
    const expectRun = Date.now() + (Date.parse(s1.date + 'T' + String(s1.hour).padStart(2, '0') + ':00:00Z') - cairoWall()) - 6 * 3600000;
    ok('وقت التنفيذ = الموعد ناقص مدة التذكير', job && Math.abs(job.run_at - expectRun) < 120000, { got: job && job.run_at, want: expectRun });
    ok('المهمة مربوطة بالحجز', job && JSON.parse(job.payload).bookingId === b1.body.booking.id);
    await sleep(1500);
    ok('مفيش تسجيل مكرر لنفس التذكير', one('SELECT COUNT(*) n FROM scheduled_jobs WHERE ref=?', ref).n === 1);

    /* ---------- 3) المباراة بتحجز تذكير للكابتنين ---------- */
    const p2 = client(PORT), p3 = client(PORT);
    for (const [c, email, phone] of [[p2, 'jc1@t.com', '01022223333'], [p3, 'jc2@t.com', '01022224444']]) {
      await c.post('/api/register', { name: email, email, phone, password: 'Passw0rdX' });
      run('UPDATE users SET email_verified=1 WHERE email=?', email);
      await c.post('/api/login', { email, password: 'Passw0rdX' });
    }
    const tA = (await p2.post('/api/community/teams', { name: 'Jobs A', location: 'سوهاج', level: 'average', format: '7', size: 7 })).body.team;
    const tB = (await p3.post('/api/community/teams', { name: 'Jobs B', location: 'سوهاج', level: 'average', format: '7', size: 7 })).body.team;
    const s2 = slot(8);
    const ch = (await p2.post('/api/community/challenges', { fromTeamId: tA.id, toTeamId: tB.id, format: '7', date: s2.date, hour: s2.hour, duration: 1 })).body.challenge;
    const acc = await p3.post('/api/community/challenges/' + ch.id + '/accept');
    ok('التحدي اتقبل واتعملت مباراة', acc.status === 200 && /^MT-/.test(acc.body.matchId || ''), acc.body);
    const matchId = acc.body.matchId;
    const mjob = one('SELECT * FROM scheduled_jobs WHERE kind=? AND ref=?', 'match_reminder', 'mt-rem:' + matchId);
    ok('مهمة تذكير المباراة اتسجلت', !!mjob && mjob.status === 'pending', mjob);

    /* ---------- 4) إعادة التشغيل: المهام بتفضل موجودة ---------- */
    await srv.stop();
    await sleep(400);
    ok('بعد إيقاف الخادم: مهمة الحجز لسه في القاعدة', one('SELECT status FROM scheduled_jobs WHERE ref=?', ref).status === 'pending');
    ok('بعد إيقاف الخادم: مهمة المباراة لسه في القاعدة', one('SELECT status FROM scheduled_jobs WHERE ref=?', 'mt-rem:' + matchId).status === 'pending');

    /* نستعجل التنفيذ ثم نقوم بالخادم تاني بنبضة قصيرة */
    run('UPDATE scheduled_jobs SET run_at=? WHERE status=?', Date.now() - 5000, 'pending');
    srv = start(dir, PORT, { NOTIFY_REMINDER_MS: '1200', NOTIFY_REMINDER_BEFORE_MS: String(6 * 3600000) });
    await srv.ready;
    await sleep(3000);

    ok('بعد إعادة التشغيل: تذكير الحجز وصل', one("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='reminder'", plId).n === 1);
    const mIds = [one("SELECT id FROM users WHERE email='jc1@t.com'").id, one("SELECT id FROM users WHERE email='jc2@t.com'").id];
    const mNotif = mIds.map(id => one("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='match_reminder'", id).n);
    ok('بعد إعادة التشغيل: تذكير المباراة وصل للكابتنين', mNotif[0] === 1 && mNotif[1] === 1, mNotif);
    ok('المهمة اتقفلت done', one('SELECT status FROM scheduled_jobs WHERE ref=?', ref).status === 'done');
    ok('مهمة المباراة اتقفلت done', one('SELECT status FROM scheduled_jobs WHERE ref=?', 'mt-rem:' + matchId).status === 'done');

    await sleep(2000);
    ok('مفيش تذكير حجز مكرر', one("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='reminder'", plId).n === 1);
    ok('مفيش تذكير مباراة مكرر', one("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='match_reminder'", mIds[0]).n === 1);

    /* ---------- 5) الإلغاء بيلغي المهمة ---------- */
    const s3 = slot(30);
    const b3 = await pl.post('/api/bookings', { stadiumId: stadium.id, date: s3.date, hour: s3.hour, duration: 1, name: 'Player Jobs', phone: '01011113333' });
    const ref3 = 'remind:' + b3.body.booking.id;
    ok('حجز جديد لمهمة جديدة', !!one('SELECT id FROM scheduled_jobs WHERE ref=?', ref3));
    ok('إلغاء الحجز من اللاعب', (await pl.post('/api/bookings/' + b3.body.booking.id + '/cancel')).status === 200);
    ok('إلغاء الحجز بيلغي مهمة التذكير', one('SELECT status FROM scheduled_jobs WHERE ref=?', ref3).status === 'cancelled');

    const s4 = slot(10);
    const ch2 = (await p2.post('/api/community/challenges', { fromTeamId: tA.id, toTeamId: tB.id, format: '7', date: s4.date, hour: s4.hour, duration: 1 })).body.challenge;
    const acc2 = await p3.post('/api/community/challenges/' + ch2.id + '/accept');
    const mid2 = acc2.body.matchId;
    ok('مباراة تانية اتعملت', !!one('SELECT id FROM scheduled_jobs WHERE ref=?', 'mt-rem:' + mid2));
    ok('إلغاء المباراة', (await p2.post('/api/community/matches/' + mid2 + '/cancel')).status === 200);
    ok('إلغاء المباراة بيلغي مهمة التذكير', one('SELECT status FROM scheduled_jobs WHERE ref=?', 'mt-rem:' + mid2).status === 'cancelled');

    /* ---------- 6) قيد التكرار على مستوى القاعدة ---------- */
    let dupErr = null;
    try { run("INSERT INTO scheduled_jobs(kind,ref,run_at,payload,status,created_at) VALUES('booking_reminder',?,?,?,'pending',?)", ref, Date.now(), '{}', Date.now()); } catch (e) { dupErr = String(e.message || e); }
    ok('القاعدة بترفض نفس المرجع مرتين', !!dupErr && /UNIQUE|Duplicate/i.test(dupErr), dupErr);
  } catch (e) { console.error('FAIL خطأ غير متوقع:', e && e.stack); process.exitCode = 1; }
  finally { await srv.stop(); }
  summary();
})();
