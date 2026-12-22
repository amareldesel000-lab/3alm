/* اختبار ترحيل بريد المسؤول عند تغيير ADMIN_EMAIL */
/* اختبارات الدخول القديمة بتشتغل على مسار كلمة المرور فقط. خطوة كود البريد ليها ملف مستقل: tests/login-otp.test.js */
process.env.OTP_REQUIRED = '0';
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('./sqlite-shim');
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  -> ' + x : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let port = 4900 + Math.floor(Math.random() * 90);
async function boot(dir, env) {
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')], { env: Object.assign({}, process.env, { PORT: String(++port), DATA_DIR: dir, ADMIN_PASSWORD: 'Adm1nTest99', PAYMENT_DEMO: '0' }, env) });
  let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for (let i = 0; i < 100 && !/http:\/\/localhost/.test(log); i++) await sleep(100);
  await sleep(100); srv.kill(); await sleep(200);
  return log;
}
const q = (dir, sql, ...a) => { const d = new DatabaseSync(path.join(dir, 'app.db')); try { return d.prepare(sql).get(...a); } finally { d.close(); } };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-adm-'));
  let log = await boot(dir, { ADMIN_EMAIL: 'old@t.com' });
  const h0 = q(dir, "SELECT pass_hash h FROM users WHERE role='admin'").h;
  ok('first boot creates the admin with ADMIN_EMAIL', q(dir, "SELECT email e FROM users WHERE role='admin'").e === 'old@t.com');
  log = await boot(dir, { ADMIN_EMAIL: '' });
  ok('empty ADMIN_EMAIL changes nothing', q(dir, "SELECT email e FROM users WHERE role='admin'").e === 'old@t.com');
  log = await boot(dir, { ADMIN_EMAIL: 'OLD@t.com' });
  ok('same email (any case) changes nothing', q(dir, "SELECT email e FROM users WHERE role='admin'").e === 'old@t.com' && !/تم تحديث بريد المسؤول/.test(log));
  const d = new DatabaseSync(path.join(dir, 'app.db'));
  d.prepare("INSERT INTO users(name,email,phone,role,pass_hash,created_at) VALUES('P','taken@t.com','','user','x',?)").run(Date.now()); d.close();
  log = await boot(dir, { ADMIN_EMAIL: 'taken@t.com' });
  ok('email used by another user: nothing changes', q(dir, "SELECT email e FROM users WHERE role='admin'").e === 'old@t.com' && q(dir, "SELECT role r FROM users WHERE email='taken@t.com'").r === 'user');
  ok('conflict logs an Arabic warning', /تعذّر تحديث بريد المسؤول: البريد taken@t.com مستخدم في حساب آخر/.test(log));
  log = await boot(dir, { ADMIN_EMAIL: 'New@T.com' });
  const row = q(dir, "SELECT email e, pass_hash h, email_verified v FROM users WHERE role='admin'");
  ok('admin email migrates', row.e === 'new@t.com');
  ok('password hash unchanged', row.h === h0);
  ok('email_verified untouched', row.v === 1);
  ok('boot logs the migration line', /تم تحديث بريد المسؤول إلى new@t\.com/.test(log), (log.match(/تم تحديث.*/) || [''])[0]);
  ok('still exactly one admin', q(dir, "SELECT COUNT(*) n FROM users WHERE role='admin'").n === 1);
  log = await boot(dir, { ADMIN_EMAIL: 'new@t.com' });
  ok('second boot is a no-op', !/تم تحديث بريد المسؤول/.test(log) && q(dir, "SELECT email e FROM users WHERE role='admin'").e === 'new@t.com');
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
