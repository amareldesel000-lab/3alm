/* اختبار ترقيم صفحات جداول لوحة التحكم (12 صفًا في الصفحة). يشغّل خادمًا مؤقتًا بقاعدة بيانات مؤقتة ولا يمس بياناتك. */
/* اختبارات الدخول القديمة بتشتغل على مسار كلمة المرور فقط. خطوة كود البريد ليها ملف مستقل: tests/login-otp.test.js */
process.env.OTP_REQUIRED = '0';
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('./sqlite-shim');
const crypto = require('crypto');
const sha = x => crypto.createHash('sha256').update(x).digest('hex');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-pg-')), PORT = 4300 + Math.floor(Math.random() * 400), B = 'http://localhost:' + PORT;
const ADMIN_PW = 'Adm1nTest99', strong = 'Passw0rdX';
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  -> ' + extra : '')); };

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
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')], { env: Object.assign({}, process.env, { PORT, DATA_DIR: dir, ADMIN_PASSWORD: ADMIN_PW, PAYMENT_DEMO: '0' }) });
  let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for (let i = 0; i < 80 && !log.includes('http://localhost'); i++) await new Promise(r => setTimeout(r, 100));
  const db = () => new DatabaseSync(path.join(dir, 'app.db'));
  const run = (sql, ...a) => { const d = db(); try { return d.prepare(sql).run(...a); } finally { d.close(); } };
  const one = (sql, ...a) => { const d = db(); try { return d.prepare(sql).get(...a); } finally { d.close(); } };
  /* جلسة جاهزة لحساب معيّن (بنفس طريقة الخادم: توكن عشوائي + هاش SHA-256) */
  const sessionFor = uid => { const t = crypto.randomBytes(32).toString('hex'); run('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)', sha(t), uid, Date.now() + 86400000); const c = new Client(); c.sid = t; return c; };
  try {
    const admin = new Client(), anon = new Client();
    ok('admin login', (await admin.post('/api/login', { email: 'admin@3almelshabab.com', password: ADMIN_PW })).status === 200);
    const adminId = one("SELECT id FROM users WHERE role='admin'").id;

    /* ---------- بيانات تجريبية: 13 صاحب ملعب، 15 لاعب، 14 ملعب، 25 حجز، 20 دفعة، 14 رسالة ---------- */
    const now = Date.now();
    for (let i = 1; i <= 13; i++) run("INSERT INTO users(name,email,phone,role,pass_hash,created_at) VALUES(?,?,?,'owner','x',?)", 'Owner ' + i, 'own' + i + '@pg.com', '0100000' + String(i).padStart(4, '0'), now + i);
    for (let i = 1; i <= 15; i++) run("INSERT INTO users(name,email,phone,role,pass_hash,created_at) VALUES(?,?,?,'user','x',?)", 'Player ' + i, 'pl' + i + '@pg.com', '0110000' + String(i).padStart(4, '0'), now + 100 + i);
    const ownerId = one("SELECT id FROM users WHERE email='own1@pg.com'").id;
    const playerId = one("SELECT id FROM users WHERE email='pl1@pg.com'").id;
    for (let i = 1; i <= 14; i++) {
      run('INSERT INTO stadiums(id,owner_id,name,location,location_ar,type,type_label,players,price,rating,features,images,bookable,published,open_hour,close_hour,surface,size,description,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,0,?,?,1,1,8,24,?,?,?,?,?)',
        's' + i.toString(16).padStart(10, '0'), ownerId, 'Stadium ' + i, 'Sohag', 'سوهاج', '11', 'خماسي', 10, 200, '[]', '[]', 'Turf', '60x40', '', now + i, now + i);
    }
    const stadiumId = one("SELECT id FROM stadiums ORDER BY id LIMIT 1").id;
    for (let i = 1; i <= 25; i++) {
      const bid = 'BK-' + i.toString(16).toUpperCase().padStart(8, '0');
      run("INSERT INTO bookings(id,user_id,stadium_id,date,hour,duration,price,name,phone,notes,status,created_at) VALUES(?,?,?,?,?,1,200,'Player 1','01100000001','','confirmed',?)",
        bid, playerId, stadiumId, '2027-01-' + String((i % 28) + 1).padStart(2, '0'), 10 + (i % 8), now + i);
      if (i <= 20) run("INSERT INTO payments(id,booking_id,user_id,amount_cents,currency,status,mode,created_at,updated_at) VALUES(?,?,?,20000,'EGP','paid','test',?,?)", 'PAY-' + i.toString(16).toUpperCase().padStart(8, '0'), bid, playerId, now + i, now + i);
    }
    for (let i = 1; i <= 14; i++) run("INSERT INTO messages(name,email,subject,message,created_at) VALUES(?,?,?,?,?)", 'Person ' + i, 'm' + i + '@pg.com', 'Subject ' + i, 'Body ' + i, now + i);
    /* 16 كود: 13 نشط + 3 ملغى (فلتر + ترقيم) */
    const codeIds = [];
    for (let i = 1; i <= 16; i++) { const c = await admin.post('/api/admin/codes', { label: 'Code label ' + i, days: 7 }); codeIds.push(c.body.id); }
    for (const id of codeIds.slice(13)) await admin.post('/api/admin/codes/' + id + '/revoke');

    /* ---------- 1) بدون معاملات صفحة: كل الصفوف زي الأول (توافق قديم) ---------- */
    const N_USERS = one('SELECT COUNT(*) n FROM users').n, N_ST = one('SELECT COUNT(*) n FROM stadiums').n;
    let r = await admin.get('/api/admin/overview'), ov = r.body;
    ok('legacy call returns every row', ov.users.length === N_USERS && ov.bookings.length === 25 && ov.stadiums.length === N_ST, [ov.users.length, ov.bookings.length, ov.stadiums.length].join(','));
    ok('legacy call still reports totals', ov.pages && ov.pages.users.total === N_USERS && ov.pages.bookings.total === 25 && ov.pages.stadiums.total === N_ST);
    ok('legacy call keeps the full codes array', ov.codes.length === 16);

    /* ---------- 2) حجم الصفحة الافتراضي 12 ---------- */
    r = await admin.get('/api/admin/overview?p_users=1'); ov = r.body;
    ok('default page size is 12', ov.users.length === 12, ov.users.length);
    ok('meta: size 12, total and page count are right', ov.pages.users.size === 12 && ov.pages.users.total === N_USERS && ov.pages.users.pages === Math.ceil(N_USERS / 12), JSON.stringify(ov.pages.users));
    const p1 = ov.users.map(u => u.id);
    r = await admin.get('/api/admin/overview?p_users=2'); ov = r.body;
    const p2 = ov.users.map(u => u.id);
    ok('page 2 returns the next 12 rows', ov.users.length === 12 && ov.pages.users.page === 2);
    ok('page 1 and page 2 do not overlap', p2.every(id => !p1.includes(id)), p1.slice(0, 3) + ' | ' + p2.slice(0, 3));
    r = await admin.get('/api/admin/overview?p_users=3'); ov = r.body;
    ok('last page returns the remainder (5)', ov.users.length === 5 && ov.pages.users.pages === 3, ov.users.length);
    r = await admin.get('/api/admin/overview?p_users=9'); ov = r.body;
    ok('out-of-range page returns no rows but the right total', ov.users.length === 0 && ov.pages.users.total === N_USERS && ov.pages.users.pages === Math.ceil(N_USERS / 12), JSON.stringify(ov.pages.users));
    r = await admin.get('/api/admin/overview?p_users=1&size=5'); ov = r.body;
    ok('size param is honoured (5 per page)', ov.users.length === 5 && ov.pages.users.size === 5 && ov.pages.users.pages === Math.ceil(N_USERS / 5), JSON.stringify(ov.pages.users));
    r = await admin.get('/api/admin/overview?p_users=1&size=9999'); ov = r.body;
    ok('absurd size falls back to 12', ov.users.length === 12 && ov.pages.users.size === 12);

    /* ---------- 3) الحجوزات: 25 صفًا على 3 صفحات ---------- */
    r = await admin.get('/api/admin/overview?p_bookings=1&p_bookings=1'); ov = r.body;
    const b1 = ov.bookings.map(b => b.id);
    ok('bookings page 1 has 12 rows, total 25, pages 3', ov.bookings.length === 12 && ov.pages.bookings.total === 25 && ov.pages.bookings.pages === 3);
    r = await admin.get('/api/admin/overview?p_bookings=2'); const b2 = r.body.bookings.map(b => b.id);
    r = await admin.get('/api/admin/overview?p_bookings=3'); const b3 = r.body.bookings.map(b => b.id);
    ok('bookings pages 2 and 3 add up with no overlap', b2.length === 12 && b3.length === 1 && new Set([...b1, ...b2, ...b3]).size === 25, [b1.length, b2.length, b3.length].join(','));
    ok('bookings rows still carry their booking data', r.body.bookings[0].price === 200 && r.body.bookings[0].stadiumId === stadiumId && !!r.body.bookings[0].userEmail, JSON.stringify(r.body.bookings[0] || {}).slice(0, 160));

    /* ---------- 4) الملاعب وأصحابها والرسائل والمدفوعات ---------- */
    r = await admin.get('/api/admin/overview?p_stadiums=2'); ov = r.body;
    ok('stadiums page 2 has the remainder, right total', ov.stadiums.length === N_ST - 12 && ov.pages.stadiums.total === N_ST && ov.pages.stadiums.pages === Math.ceil(N_ST / 12), [ov.stadiums.length, JSON.stringify(ov.pages.stadiums)].join(' '));
    r = await admin.get('/api/admin/overview?p_owners=1'); ov = r.body;
    ok('owners page 1 has 12 rows, total 13', ov.owners.length === 12 && ov.pages.owners.total === 13 && ov.pages.owners.pages === 2, JSON.stringify(ov.pages.owners));
    r = await admin.get('/api/admin/overview?p_messages=1'); ov = r.body;
    ok('messages page 1 has 12 rows, total 14', ov.messages.length === 12 && ov.pages.messages.total === 14 && ov.pages.messages.pages === 2);
    r = await admin.get('/api/admin/overview?p_payments=1'); ov = r.body;
    const pay1 = ov.payments.map(p => p.id);
    ok('payments page 1 has 12 rows, total 20', ov.payments.length === 12 && ov.pages.payments.total === 20 && ov.pages.payments.pages === 2, JSON.stringify(ov.pages.payments));
    r = await admin.get('/api/admin/overview?p_payments=2'); ov = r.body;
    ok('payments page 2 has the other 8, no overlap', ov.payments.length === 8 && ov.payments.every(p => !pay1.includes(p.id)));

    /* ---------- 5) الفلتر ثم الترقيم: أكواد نشطة / ملغاة ---------- */
    r = await admin.get('/api/admin/overview?p_codes_active=1'); ov = r.body;
    const ca1 = ov.codesActive.map(c => c.id);
    ok('codes filter first, then paginate (active: 12 of 13)', ov.codesActive.length === 12 && ov.pages.codesActive.total === 13 && ov.pages.codesActive.pages === 2, JSON.stringify(ov.pages.codesActive));
    r = await admin.get('/api/admin/overview?p_codes_active=2'); ov = r.body;
    ok('active codes page 2 has the last one', ov.codesActive.length === 1 && ca1.includes(ov.codesActive[0].id) === false);
    r = await admin.get('/api/admin/overview?p_codes_dead=1'); ov = r.body;
    ok('revoked/expired codes are a separate filtered list (3)', ov.codesDead.length === 3 && ov.pages.codesDead.total === 3 && ov.pages.codesDead.pages === 1);
    ok('filtered pages do not leak into each other', ca1.every(id => !ov.codesDead.map(c => c.id).includes(id)));
    r = await admin.get('/api/admin/overview?p_codes_used=1'); ov = r.body;
    ok('used codes list is empty and reports total 0', ov.codesUsed.length === 0 && ov.pages.codesUsed.total === 0);

    /* ---------- 6) كل جدول له صفحته المستقلة ---------- */
    r = await admin.get('/api/admin/overview?p_users=2&p_bookings=3&p_stadiums=1'); ov = r.body;
    ok('tables paginate independently in one request', ov.users.length === 12 && ov.pages.users.page === 2 && ov.bookings.length === 1 && ov.pages.bookings.page === 3 && ov.stadiums.length === 12 && ov.pages.stadiums.page === 1);

    /* ---------- 7) أرقام النظرة العامة على كل البيانات لا على الصفحة ---------- */
    ok('stats cover all rows, not just the page', ov.stats.bookings === 25 && ov.stats.confirmed === 25 && ov.stats.value === 5000 && ov.stats.owners === 13 && ov.stats.players === 15 && ov.stats.messages === 14 && ov.stats.activeCodes === 13,
      JSON.stringify(ov.stats));

    /* ---------- 8) غير المسؤول لا يصل ---------- */
    const player = sessionFor(one("SELECT id FROM users WHERE email='pl1@pg.com'").id);
    const owner = sessionFor(one("SELECT id FROM users WHERE email='own1@pg.com'").id);
    ok('the player session works on its own data', (await player.get('/api/bookings/mine')).status === 200);
    ok('player cannot read the paginated admin overview (403)', (await player.get('/api/admin/overview?p_users=1')).status === 403);
    ok('owner cannot read the paginated admin overview (403)', (await owner.get('/api/admin/overview?p_users=1')).status === 403);
    ok('anonymous cannot read the paginated admin overview (401)', (await anon.get('/api/admin/overview?p_users=1')).status === 401);

    /* ---------- 9) صفحة فاضية بعد حذف آخر صف ---------- */
    r = await admin.get('/api/admin/overview?p_messages=2'); ov = r.body;
    ok('messages page 2 exists before deletion (2 rows)', ov.messages.length === 2);
  } catch (e) { fail++; console.error('CRASH', e); }
  srv.kill();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
