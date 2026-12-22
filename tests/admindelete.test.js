/* اختبار حذف الملعب وحذف أصحاب الملاعب من لوحة التحكم. يشغّل خادمًا مؤقتًا بقاعدة بيانات مؤقتة ولا يمس بياناتك. */
/* اختبارات الدخول القديمة بتشتغل على مسار كلمة المرور فقط. خطوة كود البريد ليها ملف مستقل: tests/login-otp.test.js */
process.env.OTP_REQUIRED = '0';
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('./sqlite-shim');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-del-')), PORT = 3800 + Math.floor(Math.random() * 400), B = 'http://localhost:' + PORT;
const ADMIN_PW = 'Adm1nTest99', strong = 'Passw0rdX';
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  -> ' + extra : '')); };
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
  del(u, b) { return this.call('DELETE', u, b); }
}
const ownerBody = (n, code) => ({ name: 'Owner ' + n, phone: '0109876543' + (n % 10), email: 'own' + n + '@t.com', password: strong, code,
  stadiumName: 'Arena ' + n, address: 'Sohag, Egypt', locationAr: 'سوهاج', type: 'خماسي', players: 10, price: 200, open: 8, close: 24 });

(async () => {
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')], { env: Object.assign({}, process.env, { PORT, DATA_DIR: dir, ADMIN_PASSWORD: ADMIN_PW, OWNER_REG_LIMIT: '30', PAYMENT_DEMO: '0' }) });
  let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for (let i = 0; i < 80 && !log.includes('http://localhost'); i++) await new Promise(r => setTimeout(r, 100));
  const q = (sql, ...a) => { const d = new DatabaseSync(path.join(dir, 'app.db')); try { return d.prepare(sql).get(...a); } finally { d.close(); } };
  const all = (sql, ...a) => { const d = new DatabaseSync(path.join(dir, 'app.db')); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
  const run = (sql, ...a) => { const d = new DatabaseSync(path.join(dir, 'app.db')); try { return d.prepare(sql).run(...a); } finally { d.close(); } };
  const orphans = () => { const d = new DatabaseSync(path.join(dir, 'app.db')); try { return d.prepare('PRAGMA foreign_key_check').all().length; } finally { d.close(); } };
  try {
    const admin = new Client(), anon = new Client();
    ok('admin login', (await admin.post('/api/login', { email: 'admin@3almelshabab.com', password: ADMIN_PW })).status === 200);
    const gen = async label => (await admin.post('/api/admin/codes', { label, days: 7 })).body;

    /* ---------- ملاعب وحجوزات ---------- */
    const c1 = await gen('del test 1');
    const o1 = new Client(); let r = await o1.post('/api/owner/register', ownerBody(1, c1.code));
    ok('owner 1 registered with a stadium', r.status === 201, r.body && r.body.error);
    const s1 = (await o1.get('/api/owner/stadiums')).body.stadiums[0];
    const openIt = async (c, st) => c.call('PUT', '/api/owner/stadiums/' + st.id, { name: st.name, address: 'Sohag, Nile St.', type: '7', price: 130, open: 10, close: 23, surface: 'Turf', size: '60x40', desc: 'x', features: [], published: true, bookable: true });
    ok('owner publishes stadium 1', (await openIt(o1, s1)).status === 200);

    const user = new Client();
    await user.post('/api/register', { name: 'Player One', email: 'p1@t.com', phone: '01011112222', password: strong });
    run("UPDATE users SET email_verified=1 WHERE email='p1@t.com'");
    await user.post('/api/login', { email: 'p1@t.com', password: strong });
    const day = future(4);
    r = await user.post('/api/bookings', { stadiumId: s1.id, date: day, hour: 12, duration: 1, name: 'Player One', phone: '01011112222' });
    ok('player books stadium 1', r.status === 201, JSON.stringify(r.body).slice(0, 120));
    const b1 = r.body.booking;
    r = await user.post('/api/bookings', { stadiumId: s1.id, date: future(5), hour: 14, duration: 1, name: 'Player One', phone: '01011112222' });
    ok('player books stadium 1 again', r.status === 201);

    /* ---------- 1) حذف ملعب ---------- */
    r = await user.del('/api/admin/stadiums/' + s1.id);
    ok('non-admin (player) cannot delete a stadium (403)', r.status === 403, String(r.status));
    r = await o1.del('/api/admin/stadiums/' + s1.id);
    ok('owner cannot delete a stadium from the admin route (403)', r.status === 403, String(r.status));

    const ov = (await admin.get('/api/admin/overview')).body;
    const row = ov.stadiums.find(x => x.id === s1.id);
    ok('overview gives the stadium booking count for the confirm dialog', row && row.bookings === 2, row && String(row.bookings));

    r = await admin.del('/api/admin/stadiums/' + s1.id);
    ok('admin deletes the stadium', r.status === 200 && r.body.bookings === 2, JSON.stringify(r.body).slice(0, 120));
    ok('stadium row is gone', !q('SELECT 1 FROM stadiums WHERE id=?', s1.id));
    ok('its bookings are gone', q('SELECT COUNT(*) n FROM bookings WHERE stadium_id=?', s1.id).n === 0);
    ok('its slots are gone', q('SELECT COUNT(*) n FROM booking_slots WHERE stadium_id=?', s1.id).n === 0);
    ok('its blocks are gone', q('SELECT COUNT(*) n FROM stadium_blocks WHERE stadium_id=?', s1.id).n === 0);
    ok('payment rows for those bookings are gone', q('SELECT COUNT(*) n FROM payments WHERE booking_id=?', b1.id).n === 0);
    ok('no orphan rows left behind', orphans() === 0, String(orphans()));
    ok('the owner account itself is untouched', !!q("SELECT 1 FROM users WHERE email='own1@t.com' AND role='owner'"));
    ok('deleting a missing stadium gives a clear 404', (await admin.del('/api/admin/stadiums/sdoesnotexist')).status === 404);
    ok('server logs the stadium deletion in Arabic', /\[حذف ملعب\]/.test(log));

    /* ---------- 2) صاحب ملعب بدون ملاعب: يُحذف ---------- */
    const c2 = await gen('del test 2');
    const o2 = new Client(); r = await o2.post('/api/owner/register', ownerBody(2, c2.code));
    const s2 = (await o2.get('/api/owner/stadiums')).body.stadiums[0];
    ok('owner 2 registered with a stadium', r.status === 201 && !!s2);
    ok('admin deletes owner 2 stadium first', (await admin.del('/api/admin/stadiums/' + s2.id)).status === 200);
    const o2id = q("SELECT id FROM users WHERE email='own2@t.com'").id;
    r = await admin.del('/api/admin/users/' + o2id);
    ok('owner with no stadiums is deleted', r.status === 200 && !q('SELECT 1 FROM users WHERE id=?', o2id), JSON.stringify(r.body).slice(0, 120));
    ok('their sessions are gone with them', q('SELECT COUNT(*) n FROM sessions WHERE user_id=?', o2id).n === 0);

    /* ---------- 3) صاحب ملعب عنده ملاعب: يُرفض ---------- */
    const c3 = await gen('del test 3');
    const o3 = new Client(); r = await o3.post('/api/owner/register', ownerBody(3, c3.code));
    const s3 = (await o3.get('/api/owner/stadiums')).body.stadiums[0];
    await openIt(o3, s3);
    const o3id = q("SELECT id FROM users WHERE email='own3@t.com'").id;
    r = await user.post('/api/bookings', { stadiumId: s3.id, date: future(6), hour: 16, duration: 1, name: 'Player One', phone: '01011112222' });
    ok('player books owner 3 stadium', r.status === 201);
    r = await admin.del('/api/admin/users/' + o3id);
    ok('deleting an owner who still has stadiums is refused (409)', r.status === 409, String(r.status));
    ok('the refusal names the count in Arabic', /صاحب الملعب عنده 1 ملعب/.test((r.body && r.body.error) || ''), (r.body || {}).error);
    ok('the refusal reports how many stadiums', (r.body || {}).ownsStadiums === 1);
    ok('the owner is still there', !!q('SELECT 1 FROM users WHERE id=?', o3id));
    ok('the stadium is still there', !!q('SELECT 1 FROM stadiums WHERE id=?', s3.id));
    ok('the stadium bookings are still there', q('SELECT COUNT(*) n FROM bookings WHERE stadium_id=?', s3.id).n === 1);

    /* ---------- 4) حذف صاحب الملعب مع ملاعبه ---------- */
    r = await admin.del('/api/admin/users/' + o3id, { withStadiums: true });
    ok('delete owner with stadiums cascades (200)', r.status === 200 && r.body.stadiums === 1 && r.body.bookings === 1, JSON.stringify(r.body).slice(0, 140));
    ok('owner is gone', !q('SELECT 1 FROM users WHERE id=?', o3id));
    ok('their stadium is gone', !q('SELECT 1 FROM stadiums WHERE id=?', s3.id));
    ok('its bookings are gone', q('SELECT COUNT(*) n FROM bookings WHERE stadium_id=?', s3.id).n === 0);
    ok('its slots are gone', q('SELECT COUNT(*) n FROM booking_slots WHERE stadium_id=?', s3.id).n === 0);
    ok('no orphan rows left behind', orphans() === 0, String(orphans()));
    ok('server logs the owner deletion in Arabic', /\[حذف حساب\] تم حذف صاحب الملعب/.test(log));
    ok('the owner code stays as a record but loses its holder', q('SELECT used_by u FROM owner_codes WHERE used_by=?', o3id) === undefined);

    /* ---------- 5) المسؤول محمي ---------- */
    const adminId = q("SELECT id FROM users WHERE role='admin' ORDER BY id LIMIT 1").id;
    r = await admin.del('/api/admin/users/' + adminId);
    ok('admin cannot delete himself', r.status === 400 && !!q('SELECT 1 FROM users WHERE id=?', adminId), (r.body || {}).error);
    run("INSERT INTO users(name,email,phone,role,pass_hash,created_at) VALUES('Admin Two','admin2@t.com','','admin','scrypt$x',?)", Date.now());
    const admin2 = q("SELECT id FROM users WHERE email='admin2@t.com'").id;
    r = await admin.del('/api/admin/users/' + admin2);
    ok('another admin account cannot be deleted either', r.status === 400 && !!q('SELECT 1 FROM users WHERE id=?', admin2), (r.body || {}).error);
    ok('admins are never removed, so the last admin is always safe', q("SELECT COUNT(*) n FROM users WHERE role='admin'").n === 2);
    ok('suspending still works alongside the new delete', (await admin.post('/api/admin/users/' + q("SELECT id FROM users WHERE email='p1@t.com'").id + '/suspend')).status === 200);
    ok('a player can still be deleted the old way', (await admin.del('/api/admin/users/' + q("SELECT id FROM users WHERE email='p1@t.com'").id)).status === 200);

    /* ---------- 6) لاعب عادي لا يحذف حسابات ---------- */
    const user2 = new Client();
    await user2.post('/api/register', { name: 'Player Two', email: 'p2@t.com', phone: '01011113333', password: strong });
    run("UPDATE users SET email_verified=1 WHERE email='p2@t.com'");
    await user2.post('/api/login', { email: 'p2@t.com', password: strong });
    const p1 = q("SELECT id FROM users WHERE email='p2@t.com'").id;
    ok('a player cannot delete accounts (403)', (await user2.del('/api/admin/users/' + p1)).status === 403);
    ok('the target account survives', !!q('SELECT 1 FROM users WHERE id=?', p1));
  } catch (e) { fail++; console.error('CRASH', e); }
  srv.kill();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
