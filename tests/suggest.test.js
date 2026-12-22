/* اختبار مقترحات الملاعب (توصية من سجل اللاعب، بدون أي خدمة خارجية). خادم مؤقت وقاعدة مؤقتة. */
/* اختبارات الدخول القديمة بتشتغل على مسار كلمة المرور فقط. خطوة كود البريد ليها ملف مستقل: tests/login-otp.test.js */
process.env.OTP_REQUIRED = '0';
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('./sqlite-shim');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-sug-')), PORT = 4500 + Math.floor(Math.random() * 300), B = 'http://localhost:' + PORT;
const ADMIN_PW = 'Adm1nTest99', strong = 'Passw0rdX';
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + x : '')); };
const future = d => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);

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
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')], { env: Object.assign({}, process.env, { PORT, DATA_DIR: dir, ADMIN_PASSWORD: ADMIN_PW, OWNER_REG_LIMIT: '30', PAYMENT_DEMO: '0', NOTIFY_REMINDER_MS: '600000' }) });
  let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for (let i = 0; i < 80 && !log.includes('http://localhost'); i++) await new Promise(r => setTimeout(r, 100));
  const db = () => new DatabaseSync(path.join(dir, 'app.db'));
  const run = (sql, ...a) => { const d = db(); try { return d.prepare(sql).run(...a); } finally { d.close(); } };
  const one = (sql, ...a) => { const d = db(); try { return d.prepare(sql).get(...a); } finally { d.close(); } };
  try {
    const admin = new Client(), anon = new Client();
    ok('admin login', (await admin.post('/api/login', { email: 'admin@3almelshabab.com', password: ADMIN_PW })).status === 200);

    /* ثلاثة ملاعب من ثلاثة أصحاب + ملعب غير منشور + ملعب غير متاح */
    const mk = async (n, type, area, price) => {
      const code = (await admin.post('/api/admin/codes', { label: 'Sug owner ' + n, days: 7 })).body;
      const c = new Client();
      const r = await c.post('/api/owner/register', { name: 'Owner ' + n, phone: '0101234567' + n, email: 'sug' + n + '@t.com', password: strong, code: code.code, stadiumName: 'Sug Arena ' + n, address: 'Sohag, Egypt', locationAr: area, type: 'خماسي', players: 10, price, open: 8, close: 24 });
      ok('owner ' + n + ' registered with a stadium', r.status === 201, r.body && r.body.error);
      const s = (await c.get('/api/owner/stadiums')).body.stadiums[0];
      run('UPDATE stadiums SET type=?, location_ar=?, location=?, price=?, published=1, bookable=1 WHERE id=?', type, area, 'Sohag', price, s.id);
      return { id: s.id, client: c };
    };
    const A = await mk(1, '5', 'سوهاج', 150);
    const Bb = await mk(2, '5', 'سوهاج', 140);
    const C = await mk(3, '11', 'أسيوط', 300);
    const D = await mk(4, '5', 'سوهاج', 90);   // هيتقفل نشره تحت
    const E = await mk(5, '5', 'سوهاج', 95);   // هيتقفل توفره تحت
    run('UPDATE stadiums SET published=0 WHERE id=?', D.id);
    run('UPDATE stadiums SET bookable=0 WHERE id=?', E.id);

    /* لاعب عنده سجل: حجز في الملعب A (خماسي، سوهاج، 150) */
    const p1 = new Client();
    await p1.post('/api/register', { name: 'Player One', email: 'sg1@t.com', phone: '01011112222', password: strong });
    run("UPDATE users SET email_verified=1 WHERE email='sg1@t.com'");
    await p1.post('/api/login', { email: 'sg1@t.com', password: strong });
    const bk = await p1.post('/api/bookings', { stadiumId: A.id, date: future(2), hour: 12, duration: 1, name: 'Player One', phone: '01011112222' });
    ok('player books stadium A', bk.status === 201, JSON.stringify(bk.body).slice(0, 100));

    /* ---------- لاعب عنده سجل ---------- */
    let r = await p1.get('/api/suggestions');
    ok('suggestions endpoint answers for a logged-in player', r.status === 200 && Array.isArray(r.body.suggestions), String(r.status));
    const sug = r.body.suggestions || [], ids = sug.map(s => s.id);
    ok('three suggestions at most', sug.length === 3, sug.length);
    ok('the pitch they booked before is suggested first', ids[0] === A.id, ids.join(','));
    ok('the repeated pitch says why', sug[0] && sug[0].reasonKey === 'repeat' && /قبل كده/.test(sug[0].reason), sug[0] && sug[0].reason);
    ok('same type + same area pitch is also suggested', ids.includes(Bb.id), ids.join(','));
    const bSug = sug.find(s => s.id === Bb.id);
    ok('that one carries a type/area/price reason', bSug && ['type', 'area', 'price'].includes(bSug.reasonKey), bSug && bSug.reason);
    ok('unpublished pitch is never suggested', !ids.includes(D.id));
    ok('unavailable (not bookable) pitch is never suggested', !ids.includes(E.id));
    ok('every suggestion is published and bookable', sug.every(s => s.published && s.bookable), JSON.stringify(sug.map(s => [s.id, s.published, s.bookable])));
    ok('every suggestion has an Arabic reason line', sug.every(s => typeof s.reason === 'string' && s.reason.length > 3));

    /* ---------- لاعب جديد بدون سجل ---------- */
    const p2 = new Client();
    await p2.post('/api/register', { name: 'Player Two', email: 'sg2@t.com', phone: '01011113333', password: strong });
    run("UPDATE users SET email_verified=1 WHERE email='sg2@t.com'");
    await p2.post('/api/login', { email: 'sg2@t.com', password: strong });
    r = await p2.get('/api/suggestions');
    const s2 = r.body.suggestions || [];
    ok('brand-new player still gets 3 suggestions (popular / top rated)', r.status === 200 && s2.length === 3, s2.length);
    ok('new-player reasons are the fallback ones', s2.every(s => ['popular', 'rated'].includes(s.reasonKey)), JSON.stringify(s2.map(s => s.reasonKey)));
    ok('new player never sees the unpublished or unavailable pitch', !s2.map(s => s.id).includes(D.id) && !s2.map(s => s.id).includes(E.id));
    ok('suggestions differ from the history player only by scoring, not by leaks', s2.every(s => s.published && s.bookable));

    /* ---------- الصلاحيات ---------- */
    ok('anonymous gets 401', (await anon.get('/api/suggestions')).status === 401);
    ok('admin gets 403 (no suggestions for admins)', (await admin.get('/api/suggestions')).status === 403);
    ok('owner can ask for suggestions too', (await A.client.get('/api/suggestions')).status === 200);

    /* ---------- الشعبية: حجوزات آخر 30 يومًا ترفع الملعب ---------- */
    const p3 = new Client();
    await p3.post('/api/register', { name: 'Player Three', email: 'sg3@t.com', phone: '01011114444', password: strong });
    run("UPDATE users SET email_verified=1 WHERE email='sg3@t.com'");
    await p3.post('/api/login', { email: 'sg3@t.com', password: strong });
    for (let i = 0; i < 3; i++) {
      const u = new Client();
      await u.post('/api/register', { name: 'Pop ' + i, email: 'pop' + i + '@t.com', phone: '0105555000' + i, password: strong });
      run("UPDATE users SET email_verified=1 WHERE email='pop" + i + "@t.com'");
      await u.post('/api/login', { email: 'pop' + i + '@t.com', password: strong });
      const b = await u.post('/api/bookings', { stadiumId: C.id, date: future(3 + i), hour: 10 + i, duration: 1, name: 'Pop ' + i, phone: '0105555000' + i });
      ok('popular booking ' + (i + 1) + ' created', b.status === 201);
    }
    r = await p3.get('/api/suggestions');
    const s3 = r.body.suggestions || [];
    ok('the most booked pitch shows up for a new player', s3.some(s => s.id === C.id), JSON.stringify(s3.map(s => [s.id, s.reasonKey])));
    const cPick = s3.find(s => s.id === C.id);
    ok('and it says it is the most booked', cPick && cPick.reasonKey === 'popular', cPick && cPick.reason);
  } catch (e) { fail++; console.error('CRASH', e); }
  srv.kill();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
