/* اختبار الإشعارات الذكية: لحظات الإنشاء والتأكيد والإلغاء، عدّاد غير المقروء، والتذكير قبل المباراة (مرة واحدة فقط). */
/* اختبارات الدخول القديمة بتشتغل على مسار كلمة المرور فقط. خطوة كود البريد ليها ملف مستقل: tests/login-otp.test.js */
process.env.OTP_REQUIRED = '0';
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { DatabaseSync } = require('./sqlite-shim');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-ntf-')), PORT = 4600 + Math.floor(Math.random() * 300), B = 'http://localhost:' + PORT;
const ADMIN_PW = 'Adm1nTest99', strong = 'Passw0rdX';
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + x : '')); };
const future = d => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const sleep = ms => new Promise(r => setTimeout(r, ms));

class Client {
  constructor() { this.sid = ''; }
  async call(method, url, body) {
    const h = { 'Content-Type': 'application/json' }; if (this.sid) h.Cookie = 'sid=' + this.sid;
    const r = await fetch(B + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) { const m = sc.match(/sid=([a-f0-9]*)/); if (m) this.sid = m[1]; }
    let j = null; try { j = await r.json(); } catch (e) {} return { status: r.status, body: j };
  }
  get(u) { return this.call('GET', u); }
  post(u, b) { return this.call('POST', u, b === undefined ? {} : b); }
}

(async () => {
  /* بريد وهمي محلي: نلتقط كل رسالة بدل إرسالها */
  const mails = [];
  const cap = http.createServer((req, res) => {
    let b = ''; req.on('data', d => b += d);
    req.on('end', () => { try { mails.push(JSON.parse(b)); } catch (e) { mails.push({ raw: String(b).slice(0, 300) }); } res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"id":"test"}'); });
  });
  await new Promise(r => cap.listen(0, '127.0.0.1', r));
  const capPort = cap.address().port;

  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')], {
    env: Object.assign({}, process.env, { PORT, DATA_DIR: dir, ADMIN_PASSWORD: ADMIN_PW, OWNER_REG_LIMIT: '30', PAYMENT_DEMO: '0',
      NOTIFY_REMINDER_MS: '1200', NOTIFY_REMINDER_WINDOW_MS: String(60 * 60000),
      RESEND_API_KEY: 'test-key', RESEND_API_URL: 'http://127.0.0.1:' + capPort + '/emails', MAIL_FROM: '3ALM ELSHABAB <no-reply@3alm.test>' })
  });
  let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for (let i = 0; i < 80 && !log.includes('http://localhost'); i++) await sleep(100);
  const db = () => new DatabaseSync(path.join(dir, 'app.db'));
  const run = (sql, ...a) => { const d = db(); try { return d.prepare(sql).run(...a); } finally { d.close(); } };
  const one = (sql, ...a) => { const d = db(); try { return d.prepare(sql).get(...a); } finally { d.close(); } };
  const all = (sql, ...a) => { const d = db(); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
  try {
    const admin = new Client();
    ok('admin login', (await admin.post('/api/login', { email: 'admin@3almelshabab.com', password: ADMIN_PW })).status === 200);
    const code = (await admin.post('/api/admin/codes', { label: 'Notify owner', days: 7 })).body;
    const owner = new Client();
    ok('owner registered', (await owner.post('/api/owner/register', { name: 'Owner N', phone: '01012345678', email: 'own-n@t.com', password: strong, code: code.code, stadiumName: 'Notify Arena', address: 'Sohag, Egypt', locationAr: 'سوهاج', type: 'خماسي', players: 10, price: 150, open: 8, close: 24 })).status === 201);
    const stad = (await owner.get('/api/owner/stadiums')).body.stadiums[0];
    await owner.call('PUT', '/api/owner/stadiums/' + stad.id, { name: stad.name, address: 'Sohag, Nile St.', type: '5', price: 150, open: 8, close: 24, surface: 'Turf', size: '60x40', desc: 'x', features: [], published: true, bookable: true });
    /* الاختبار عن الإشعارات مش عن الدفع: نوقف الدفع الإلكتروني عشان الحجوزات تتأكد فورًا زي ما بيتوقع */
    await owner.call('PUT', '/api/owner/stadiums/' + stad.id + '/payment', { paymob: { on: false } });

    const player = new Client();
    await player.post('/api/register', { name: 'Player N', email: 'pl-n@t.com', phone: '01011112222', password: strong });
    run("UPDATE users SET email_verified=1 WHERE email='pl-n@t.com'");
    await player.post('/api/login', { email: 'pl-n@t.com', password: strong });
    const pid = one("SELECT id FROM users WHERE email='pl-n@t.com'").id, oid = one("SELECT id FROM users WHERE email='own-n@t.com'").id;

    /* ---------- 1) إنشاء حجز: إشعار للاعب ولصاحب الملعب ---------- */
    let r = await player.post('/api/bookings', { stadiumId: stad.id, date: future(2), hour: 12, duration: 1, name: 'Player N', phone: '01011112222' });
    ok('booking created', r.status === 201, JSON.stringify(r.body).slice(0, 100));
    const bk1 = r.body.booking.id;
    let me = (await player.get('/api/me')).body.user;
    ok('player sees an unread badge', me.notifUnread === 1, me.notifUnread);
    ok('owner sees an unread badge too', (await owner.get('/api/me')).body.user.notifUnread === 1);
    let list = (await player.get('/api/notifications')).body;
    ok('booking-created notification is stored in Arabic', list.items.length === 1 && list.items[0].type === 'booking_created' && /تم إنشاء حجزك/.test(list.items[0].title), JSON.stringify(list.items[0]));
    ok('notification carries the pitch and the slot', /Notify Arena/.test(list.items[0].body) && /الساعة 12:00/.test(list.items[0].body), list.items[0].body);
    ok('owner got the new-booking notification', /حجز جديد/.test((await owner.get('/api/notifications')).body.items[0].title));

    /* ---------- 2) تعليم كمقروء ---------- */
    const nid = list.items[0].id;
    r = await player.post('/api/notifications/read', { ids: [nid] });
    ok('mark one as read clears the badge', r.status === 200 && r.body.unread === 0, JSON.stringify(r.body));
    ok('the item is flagged read', (await player.get('/api/notifications')).body.items[0].readAt > 0);

    /* ---------- 3) إلغاء اللاعب: صاحب الملعب يعرف ---------- */
    r = await player.post('/api/bookings/' + bk1 + '/cancel');
    ok('player cancels the booking', r.status === 200, JSON.stringify(r.body));
    let oList = (await owner.get('/api/notifications')).body;
    ok('owner is told the customer cancelled', oList.items.some(x => x.type === 'booking_cancelled' && /العميل ألغى/.test(x.title)), JSON.stringify(oList.items.map(x => x.title)));
    ok('owner unread count went up', oList.unread >= 2, oList.unread);
    r = await owner.post('/api/notifications/read', {});
    ok('mark-all clears the owner badge', r.status === 200 && r.body.unread === 0);

    /* ---------- 4) إلغاء صاحب الملعب: اللاعب يعرف + بريد ---------- */
    r = await player.post('/api/bookings', { stadiumId: stad.id, date: future(3), hour: 14, duration: 1, name: 'Player N', phone: '01011112222' });
    const bk2 = r.body.booking.id;
    const before = mails.length;
    r = await owner.post('/api/owner/bookings/' + bk2 + '/cancel', { reason: 'صيانة الملعب' });
    ok('owner cancels the booking', r.status === 200, JSON.stringify(r.body));
    list = (await player.get('/api/notifications')).body;
    ok('player is told the owner cancelled', list.items.some(x => x.type === 'booking_cancelled' && /صاحب الملعب ألغى/.test(x.title)), JSON.stringify(list.items.map(x => x.title)));
    await sleep(300);
    ok('cancellation email went out to the player', mails.slice(before).some(m => m.subject && /ألغى حجزك/.test(m.subject) && m.to && m.to.includes('pl-n@t.com')), JSON.stringify(mails.slice(before).map(m => m.subject)));

    /* ---------- 5) تأكيد الدفع من صاحب الملعب ---------- */
    r = await player.post('/api/bookings', { stadiumId: stad.id, date: future(4), hour: 16, duration: 1, name: 'Player N', phone: '01011112222' });
    const bk3 = r.body.booking.id;
    run("UPDATE bookings SET status='pending_payment' WHERE id=?", bk3);
    run("INSERT INTO manual_payments(id,booking_id,user_id,method,amount,status,created_at,updated_at) VALUES('MP-T1',?,?,'vodafone',150,'submitted',?,?)", bk3, pid, Date.now(), Date.now());
    r = await owner.post('/api/owner/payments/' + bk3 + '/confirm');
    ok('owner confirms the payment', r.status === 200, JSON.stringify(r.body));
    list = (await player.get('/api/notifications')).body;
    ok('player is told the booking is confirmed', list.items.some(x => x.type === 'booking_confirmed' && /تم تأكيد حجزك/.test(x.title)), JSON.stringify(list.items.map(x => x.type)));
    await sleep(300);
    ok('confirmation email went out', mails.some(m => m.subject && /تم تأكيد حجزك/.test(m.subject)));

    /* ---------- 6) رفض الدفع ---------- */
    r = await player.post('/api/bookings', { stadiumId: stad.id, date: future(5), hour: 18, duration: 1, name: 'Player N', phone: '01011112222' });
    const bk4 = r.body.booking.id;
    run("UPDATE bookings SET status='pending_payment' WHERE id=?", bk4);
    run("INSERT INTO manual_payments(id,booking_id,user_id,method,amount,status,created_at,updated_at) VALUES('MP-T2',?,?,'vodafone',150,'submitted',?,?)", bk4, pid, Date.now(), Date.now());
    r = await owner.post('/api/owner/payments/' + bk4 + '/reject', { reason: 'التحويل مش وصل' });
    ok('owner rejects the payment', r.status === 200, JSON.stringify(r.body));
    list = (await player.get('/api/notifications')).body;
    ok('player is told the payment was rejected', list.items.some(x => x.type === 'payment_rejected'), JSON.stringify(list.items.map(x => x.type)));

    /* ---------- 7) التذكير قبل المباراة: مرة واحدة فقط ---------- */
    const cp = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date()).map(x => [x.type, x.value]));
    const wall = Date.UTC(+cp.year, +cp.month - 1, +cp.day, +cp.hour, 0) + 1 * 3600000;   // التذكير الافتراضي بقى ساعة قبل المباراة (كان ساعتين)
    const d2 = new Date(wall), rdate = d2.toISOString().slice(0, 10), rhour = d2.getUTCHours();
    run("INSERT INTO bookings(id,user_id,stadium_id,date,hour,duration,price,name,phone,notes,status,created_at) VALUES('BK-AAAA0001',?,?,?,?,1,150,'Player N','01011112222','','confirmed',?)", pid, stad.id, rdate, rhour, Date.now());
    run('INSERT INTO booking_slots(stadium_id,date,hour,booking_id) VALUES(?,?,?,?)', stad.id, rdate, rhour, 'BK-AAAA0001');
    await sleep(3500);   // 3 دورات تقريبًا من وظيفة التذكير
    let rem = all("SELECT * FROM notifications WHERE user_id=? AND type='reminder'", pid);
    ok('reminder fires for the match one hour away', rem.length === 1, rem.length);
    ok('reminder mentions the pitch', rem[0] && /Notify Arena/.test(rem[0].body), rem[0] && rem[0].body);
    await sleep(2500);   // دورات إضافية: ممنوع يتكرر
    rem = all("SELECT * FROM notifications WHERE user_id=? AND type='reminder'", pid);
    ok('reminder never fires twice for the same booking', rem.length === 1, rem.length);
    await sleep(300);
    /* النص بقى بيقول المدة الحقيقية (مش «ساعة» دايمًا)، فبنتوقع النص من نفس الوقت المتبقي */
    const cpp = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date()).map(x => [x.type, x.value]));
    const leftMs = wall - Date.UTC(+cpp.year, +cpp.month - 1, +cpp.day, +cpp.hour, +cpp.minute);
    const lead = leftMs >= 105 * 60000 ? 'ساعتين' : leftMs >= 45 * 60000 ? 'ساعة' : Math.max(0, Math.round(leftMs / 60000)) + ' دقيقة';
    const remMails = mails.filter(m => m.subject && m.subject.includes('فاضل ' + lead));
    ok('reminder email sent exactly once', remMails.length === 1, { count: remMails.length, lead, minutesLeft: Math.round(leftMs / 60000) });
    ok('reminder email went to the player', remMails[0] && remMails[0].to && remMails[0].to.includes('pl-n@t.com'));

    /* ---------- 8) لا أحد يقرأ إشعارات غيره ---------- */
    const other = new Client();
    await other.post('/api/register', { name: 'Other', email: 'other-n@t.com', phone: '01099998888', password: strong });
    run("UPDATE users SET email_verified=1 WHERE email='other-n@t.com'");
    await other.post('/api/login', { email: 'other-n@t.com', password: strong });
    const oList2 = (await other.get('/api/notifications')).body;
    ok('another player sees none of these notifications', oList2.items.length === 0 && oList2.unread === 0, JSON.stringify(oList2).slice(0, 120));
    const pUnread = (await player.get('/api/me')).body.user.notifUnread;
    r = await other.post('/api/notifications/read', { ids: [nid] });
    ok('marking someone else\'s id does nothing', r.status === 200 && (await player.get('/api/me')).body.user.notifUnread === pUnread);
    ok('anonymous gets 401', (await new Client().get('/api/notifications')).status === 401);
  } catch (e) { fail++; console.error('CRASH', e); }
  srv.kill(); cap.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
