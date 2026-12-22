/* أدوات مشتركة لاختبارات مجتمع الكورة (المراحل 2-8): خادم حقيقي + قاعدة MySQL
   حقيقية + عميل HTTP بجلسة + وصول مباشر للجداول. نفس نمط باقي اختبارات المشروع
   (DATA_DIR مؤقت وقاعدة مستقلة لكل مجموعة) لكن في مكان واحد بدل تكراره. */
/* اختبارات الدخول القديمة بتشتغل على مسار كلمة المرور فقط. خطوة كود البريد ليها ملف مستقل: tests/login-otp.test.js */
process.env.OTP_REQUIRED = '0';
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('./sqlite-shim');

let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + JSON.stringify(x).slice(0, 220) : '')); };
const summary = () => { console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function dbApi(dir) {
  const open = () => new DatabaseSync(path.join(dir, 'app.db'));
  /* بيقبل القيم كوسائط منفصلة أو كمصفوفة واحدة، عشان الاختبارات تتكتب بأي شكل */
  const norm = a => (a.length === 1 && Array.isArray(a[0]) ? a[0] : a);
  const wrap = fn => (sql, ...a) => { const d = open(); try { return fn(d, sql, norm(a)); } finally { d.close(); } };
  return {
    all: wrap((d, sql, a) => d.prepare(sql).all(...a)),
    one: wrap((d, sql, a) => d.prepare(sql).get(...a)),
    run: wrap((d, sql, a) => d.prepare(sql).run(...a)),
    exec: wrap((d, sql) => { d.exec(sql); return null; }),
    err: (sql) => { const d = open(); try { d.exec(sql); return null; } catch (e) { return String((e && e.message) || e); } finally { d.close(); } }
  };
}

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
    put(u, b) { return c.call('PUT', u, b === undefined ? {} : b); },
    del(u, b) { return c.call('DELETE', u, b === undefined ? {} : b); }
  };
  return c;
}

/* خادم على قاعدة مؤقتة مستقلة. بيرجّع { port, dir, db, log, stop } */
async function boot(envExtra) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-cm-'));
  const PORT = 3800 + Math.floor(Math.random() * 900);
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')], {
    env: Object.assign({}, process.env, { PORT, DATA_DIR: dir, ADMIN_PASSWORD: 'Adm1nTest99', OWNER_REG_LIMIT: '30', PAYMENT_DEMO: '0' }, envExtra || {})
  });
  let log = '';
  srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for (let i = 0; i < 150 && !log.includes('http://localhost'); i++) await sleep(100);
  if (!log.includes('http://localhost')) { console.error('SERVER DID NOT START\n' + log.slice(-1500)); process.exit(1); }
  const db = dbApi(dir);
  return {
    port: PORT, dir, db, get log() { return log; },
    stop: () => new Promise(r => { if (srv.exitCode !== null) return r(); srv.once('exit', r); srv.kill('SIGKILL'); })
  };
}

/* مسؤول مسجل الدخول */
async function admin(port) {
  const c = client(port);
  const r = await c.post('/api/login', { email: 'admin@3almelshabab.com', password: 'Adm1nTest99' });
  if (r.status !== 200) throw new Error('admin login failed: ' + JSON.stringify(r.body));
  return c;
}

/* لاعب جديد: تسجيل + تأكيد البريد مباشرة في القاعدة + دخول. بيرجّع العميل ورقم الحساب */
async function player(env, email, name) {
  const c = client(env.port);
  const r = await c.post('/api/register', { name: name || email.split('@')[0], email, phone: '010' + String(Math.floor(Math.random() * 89999999) + 10000000), password: 'Passw0rdX' });
  if (r.status !== 201) throw new Error('register failed: ' + JSON.stringify(r.body));
  env.db.run("UPDATE users SET email_verified=1 WHERE email=?", email);
  const l = await c.post('/api/login', { email, password: 'Passw0rdX' });
  if (l.status !== 200) throw new Error('login failed: ' + JSON.stringify(l.body));
  return { c, id: env.db.one('SELECT id FROM users WHERE email=?', email).id };
}

/* صاحب ملعب جاهز: كود تفعيل من المسؤول + تسجيل + ملعب منشور بسعر 150 للساعة.
   بيرجّع { c (العميل), id (رقم الحساب), stadium (الملعب المنشور) }. */
async function owner(env, email, stadiumName) {
  const adm = await admin(env.port);
  const code = (await adm.post('/api/admin/codes', { label: 'owner ' + email, days: 7 })).body;
  if (!code || !code.code) throw new Error('code failed: ' + JSON.stringify(code));
  const c = client(env.port);
  const r = await c.post('/api/owner/register', {
    name: 'Owner ' + email, phone: '010' + String(Math.floor(Math.random() * 89999999) + 10000000), email,
    password: 'Passw0rdX', code: code.code, stadiumName: stadiumName || 'Arena ' + email,
    address: 'Sohag, Egypt', locationAr: 'سوهاج', type: 'خماسي', players: 10, price: 150, open: 8, close: 24
  });
  if (r.status !== 201) throw new Error('owner register failed: ' + JSON.stringify(r.body));
  const st = (await c.get('/api/owner/stadiums')).body.stadiums[0];
  await c.put('/api/owner/stadiums/' + st.id, { name: st.name, address: 'Sohag, Nile St.', type: '5', price: 150, open: 8, close: 24, surface: 'Turf', size: '60x40', desc: 'x', features: [], published: true, bookable: true });
  /* من 3.6.0 الدفع بالبطاقة هو الافتراضي، والحجز على ملعب بيقبل الدفع بيستنى الدفع. اختبارات المجتمع
     مش عن الدفع، فبنخلي الملعب «دفع في الملعب» (اختيار صاحب الملعب) عشان الحجز يتأكد فورًا.
     الاختبار اللي عايز مسار الدفع بيفعّلها بنفسه. */
  await c.put('/api/owner/stadiums/' + st.id + '/payment', { paymob: { on: false } });
  const id = env.db.one('SELECT id FROM users WHERE email=?', email).id;
  return { c, id, stadium: (await c.get('/api/owner/stadiums')).body.stadiums[0] };
}

module.exports = { ok, summary, sleep, dbApi, client, boot, admin, player, owner };
