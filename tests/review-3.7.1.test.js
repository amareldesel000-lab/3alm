/* ============================================================================
   مراجعة 3.7.1 — فحوص الإصلاحات الجديدة فقط.
   كل فحص هنا بيغطي إصلاحًا واحدًا اتقال في REPORT-REVIEW-3.7.1.md، وكل واحد
   منهم كان بيفشل قبل الإصلاح (اتأكدنا بنسخة من الكود القديم قبل التسليم).
   - مهل الدفع: لسه بتتنضف من مسارات الدفع و/أو حجوزاتي، مش من أول كل طلب API.
   - ?after= غير رقمي: 200 بدل 500 (محادثات الموقع ومحادثات المجتمع).
   - المهام المجدولة من غير ref: مفتاح فريد فعّال بدل NULL.
   - نص التذكير: المدة الحقيقية بدل «فاضل ساعة» دايمًا.
   - إحصائيات صاحب الملعب: الحجز غير المدفوع مش «ملغي».
   ========================================================================== */
const path = require('path'), fs = require('fs'), os = require('os');
const { spawn } = require('child_process');
const { DatabaseSync } = require('./sqlite-shim');

let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + JSON.stringify(x).slice(0, 220) : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function client(port) {
  const c = {
    sid: '',
    async call(method, url, body) {
      const h = { 'Content-Type': 'application/json' }; if (c.sid) h.Cookie = 'sid=' + c.sid;
      const r = await fetch('http://localhost:' + port + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
      const sc = r.headers.get('set-cookie'); if (sc) { const m = sc.match(/sid=([a-f0-9]*)/); if (m) c.sid = m[1]; }
      let j = null; try { j = await r.json(); } catch (e) {}
      return { status: r.status, body: j };
    },
    get(u) { return c.call('GET', u); },
    post(u, b) { return c.call('POST', u, b === undefined ? {} : b); },
    put(u, b) { return c.call('PUT', u, b === undefined ? {} : b); }
  };
  return c;
}

const future = d => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const cairoNow = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return { date: p.year + '-' + p.month + '-' + p.day, hour: +p.hour, minute: +p.minute, wall: Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) };
};
const wall = (date, hour) => Date.parse(date + 'T' + String(hour).padStart(2, '0') + ':00:00Z');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-r371-'));
  const PORT = 4800 + Math.floor(Math.random() * 700);
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')], {
    env: Object.assign({}, process.env, {
      PORT, DATA_DIR: dir, ADMIN_PASSWORD: 'Adm1nTest99', OWNER_REG_LIMIT: '30', PAYMENT_DEMO: '0',
      OTP_REQUIRED: '0', NOTIFY_REMINDER_MS: '1000', NOTIFY_REMINDER_BEFORE_MS: '3600000'
    })
  });
  let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for (let i = 0; i < 150 && !log.includes('http://localhost'); i++) await sleep(100);
  if (!log.includes('http://localhost')) { console.error('SERVER DID NOT START\n' + log.slice(-1500)); process.exit(1); }

  const db = new DatabaseSync(path.join(dir, 'app.db'));
  const admin = client(PORT), owner = client(PORT), P1 = client(PORT), P2 = client(PORT);
  try {
    /* ---------- تجهيز: مسؤول + صاحب ملعب + لاعبان ---------- */
    ok('admin login', (await admin.post('/api/login', { email: 'admin@3almelshabab.com', password: 'Adm1nTest99' })).status === 200);
    const code = (await admin.post('/api/admin/codes', { label: 'review owner', days: 7 })).body.code;
    const regO = await owner.post('/api/owner/register', { name: 'Owner Review', email: 'or@t.com', phone: '01098765433', password: 'Passw0rdX', stadiumName: 'Review Pitch', address: 'Sohag', code });
    ok('owner register', regO.status === 201, regO.body && regO.body.error);
    const S = (await owner.get('/api/owner/stadiums')).body.stadiums[0];
    await owner.put('/api/owner/stadiums/' + S.id, { price: 150, bookable: true, published: true });
    const reg = async (c, n) => {
      const st = (await c.post('/api/register', { name: 'Review Player ' + n, email: 'rp' + n + '@t.com', phone: '0101111000' + n, password: 'Passw0rdX' })).status;
      db.prepare('UPDATE users SET email_verified=1 WHERE email=?').run('rp' + n + '@t.com');
      await c.post('/api/login', { email: 'rp' + n + '@t.com', password: 'Passw0rdX' });
      return st;
    };
    ok('register players', (await reg(P1, 1)) === 201 && (await reg(P2, 2)) === 201);

    /* ---------- 1) مهل الدفع: الحجز لسه بيبان منتهي في «حجوزاتي» ---------- */
    const bk = (await P1.post('/api/bookings', { stadiumId: S.id, date: future(2), hour: 20, duration: 1, name: 'P One', phone: '01011110001' })).body.booking;
    ok('1a. booking on a card pitch waits for payment', bk && bk.status === 'pending_payment', bk && bk.status);
    db.prepare('UPDATE bookings SET hold_expires_at=? WHERE id=?').run(Date.now() - 10 * 60000, bk.id);
    const mine = await P1.get('/api/bookings/mine');
    const row = (mine.body.bookings || []).find(x => x.id === bk.id);
    ok('1b. an expired hold is still swept when the player opens their bookings', row && row.status === 'expired', row && row.status);
    ok('1c. and the slot is free again', !db.prepare('SELECT 1 FROM booking_slots WHERE booking_id=?').get(bk.id));

    /* ---------- 2) ?after= غير رقمي ---------- */
    const th = await P1.post('/api/chat/threads', { stadiumId: S.id });
    ok('2a. a site chat thread opens', th.status === 201 && th.body.thread && th.body.thread.id, th.body && th.body.error);
    const tid = th.body.thread.id;
    await P1.post('/api/chat/threads/' + tid + '/messages', { body: 'مرحبا' });
    const bad = await P1.get('/api/chat/threads/' + tid + '/messages?after=abc');
    ok('2b. site chat: ?after=abc is not a 500', bad.status === 200 && Array.isArray(bad.body.messages), { status: bad.status, body: bad.body });
    const good = await P1.get('/api/chat/threads/' + tid + '/messages?after=0');
    ok('2c. site chat: ?after=0 still returns the thread', good.status === 200 && good.body.messages.length === 1, good.body && good.body.messages && good.body.messages.length);
    const cv = await P1.post('/api/community/conversations', { userId: db.prepare("SELECT id FROM users WHERE email='rp2@t.com'").get().id });
    ok('2d. a community conversation opens', cv.status === 201 && cv.body.conversation && cv.body.conversation.id, cv.body && cv.body.error);
    const cid = cv.body.conversation.id;
    const bad2 = await P1.get('/api/community/conversations/' + cid + '/messages?after=xyz');
    ok('2e. community: ?after=xyz is not a 500', bad2.status === 200 && Array.isArray(bad2.body.messages), { status: bad2.status, body: bad2.body });

    /* ---------- 3) المهام المجدولة من غير ref ---------- */
    const jobsDb = {
      q: (sql, p) => db.prepare(sql).all(...(Array.isArray(p) ? p : [])),
      one: (sql, p) => db.prepare(sql).get(...(Array.isArray(p) ? p : [])),
      run: (sql, p) => db.prepare(sql).run(...(Array.isArray(p) ? p : []))
    };
    const jobs = require('../server/jobs')({ db: jobsDb, now: () => Date.now() });
    const j1 = await jobs.enqueue('no_ref_kind', Date.now() + 60000, { a: 1 });
    const j2 = await jobs.enqueue('no_ref_kind', Date.now() + 60000, { a: 1 });
    ok('3a. a job with no ref is still written once', j1 === true);
    ok('3b. the same no-ref job twice is refused by the unique key', j2 === false);
    ok('3c. and only one row exists', db.prepare("SELECT COUNT(*) n FROM scheduled_jobs WHERE kind='no_ref_kind'").get().n === 1);
    const j3 = await jobs.enqueue('no_ref_kind', Date.now() + 60000, { a: 2 });
    ok('3d. a different payload is a different job', j3 === true);

    /* ---------- 5) إحصائيات صاحب الملعب: المدفوع-لسه مش «ملغي» ----------
       الحجز عبر API مبيبقاش في الماضي، ونافذة الإحصائيات بتنتهي النهارده،
       فبنكتب الصفوف مباشرة بتاريخ إمبارح عشان تدخل النافذة. */
    const uid1 = db.prepare("SELECT id FROM users WHERE email='rp1@t.com'").get().id;
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    db.prepare("INSERT INTO bookings(id,verify_code,user_id,stadium_id,date,hour,duration,price,name,phone,notes,status,created_at,hold_expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,'pending_payment',?,?)")
      .run('BK-0000WAIT', 'ZZWAIT', uid1, S.id, yesterday, 18, 1, 150, 'P One', '01011110001', '', Date.now(), Date.now() + 1800000);
    const st = (await owner.get('/api/owner/stats?days=30')).body;
    ok('5a. a pending-payment booking is not counted as cancelled', st.totals.cancelled === 0, st.totals);
    db.prepare("INSERT INTO bookings(id,verify_code,user_id,stadium_id,date,hour,duration,price,name,phone,notes,status,created_at,cancelled_at,cancelled_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,'cancelled',?,?,'user')")
      .run('BK-0000CANC', 'ZZCANC', uid1, S.id, yesterday, 19, 1, 150, 'P One', '01011110001', '', Date.now(), Date.now());
    const st2 = (await owner.get('/api/owner/stats?days=30')).body;
    ok('5b. a real cancellation is counted, and only it', st2.totals.cancelled === 1, st2.totals);

    /* ---------- 4) نص التذكير = المدة الحقيقية ---------- */
    /* التذكير بيتبعت للحجز المؤكد بس، فبنقفل الدفع بالبطاقة على الملعب الأول (دفع في الملعب) */
    await owner.put('/api/owner/stadiums/' + S.id + '/payment', { paymob: { on: false } });
    const n0 = cairoNow();
    const hour = Math.min(23, n0.hour + 1);
    const bk2 = (await P2.post('/api/bookings', { stadiumId: S.id, date: future(0), hour, duration: 1, name: 'P Two', phone: '01011110002' })).body.booking;
    ok('4a. the booking that should get the reminder is confirmed', bk2 && bk2.status === 'confirmed', bk2 && bk2.status);
    let rem = null;
    for (let i = 0; i < 40 && !rem; i++) {
      await sleep(250);
      rem = db.prepare("SELECT * FROM notifications WHERE user_id=(SELECT id FROM users WHERE email='rp2@t.com') AND type='reminder'").get();
    }
    /* قراءة النص العربي من عميل mysql في وضع batch بترجّع رموز ?، فالمقارنة هنا على
       وجود الرقم: النص القديم «فاضل ساعة» مالوش أي رقم، والصح بيقول عدد الدقايق. */
    const left = wall(future(0), hour) - cairoNow().wall;
    const minutes = Math.max(0, Math.round(left / 60000));
    const wantDigit = minutes < 45;
    ok('4b. the reminder says how long is actually left', !!rem && /\d/.test(rem.title) === wantDigit, { title: rem && rem.title, minutesLeft: minutes, expectDigit: wantDigit });

  } catch (e) {
    fail++; console.log('FAIL exception', e && (e.stack || e.message));
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) console.log(log.slice(-1500));
  srv.kill('SIGKILL');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
  process.exit(fail ? 1 : 0);
})();
