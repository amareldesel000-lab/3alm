/* اختبار المحادثات بين اللاعب وصاحب الملعب: الإرسال، الرد، الصلاحيات، التنقية، والحدود. */
/* اختبارات الدخول القديمة بتشتغل على مسار كلمة المرور فقط. خطوة كود البريد ليها ملف مستقل: tests/login-otp.test.js */
process.env.OTP_REQUIRED = '0';
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('./sqlite-shim');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-chat-')), PORT = 4700 + Math.floor(Math.random() * 200), B = 'http://localhost:' + PORT;
const ADMIN_PW = 'Adm1nTest99', strong = 'Passw0rdX';
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + x : '')); };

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
  const run = (sql, ...a) => { const d = new DatabaseSync(path.join(dir, 'app.db')); try { return d.prepare(sql).run(...a); } finally { d.close(); } };
  const mkOwner = async (n, label) => {
    const admin = new Client(); await admin.post('/api/login', { email: 'admin@3almelshabab.com', password: ADMIN_PW });
    const code = (await admin.post('/api/admin/codes', { label, days: 7 })).body;
    const c = new Client();
    const r = await c.post('/api/owner/register', { name: 'Owner ' + n, phone: '0101234567' + n, email: 'ch-own' + n + '@t.com', password: strong, code: code.code, stadiumName: 'Chat Arena ' + n, address: 'Sohag, Egypt', locationAr: 'سوهاج', type: 'خماسي', players: 10, price: 150, open: 8, close: 24 });
    const s = (await c.get('/api/owner/stadiums')).body.stadiums[0];
    return { c, s, id: null };
  };
  try {
    const admin = new Client();
    ok('admin login', (await admin.post('/api/login', { email: 'admin@3almelshabab.com', password: ADMIN_PW })).status === 200);
    const o1 = await mkOwner(1, 'chat owner 1'), o2 = await mkOwner(2, 'chat owner 2');
    ok('two owners with stadiums', !!o1.s && !!o2.s);

    const p1 = new Client();
    await p1.post('/api/register', { name: 'Chat Player', email: 'ch-p1@t.com', phone: '01011112222', password: strong });
    run("UPDATE users SET email_verified=1 WHERE email='ch-p1@t.com'");
    await p1.post('/api/login', { email: 'ch-p1@t.com', password: strong });
    const p2 = new Client();
    await p2.post('/api/register', { name: 'Chat Player 2', email: 'ch-p2@t.com', phone: '01011113333', password: strong });
    run("UPDATE users SET email_verified=1 WHERE email='ch-p2@t.com'");
    await p2.post('/api/login', { email: 'ch-p2@t.com', password: strong });

    /* ---------- بدء المحادثة من صفحة الملعب ---------- */
    let r = await p1.post('/api/chat/threads', { stadiumId: o1.s.id });
    ok('player opens a thread from the pitch page', r.status === 201 && r.body.thread.id > 0, JSON.stringify(r.body).slice(0, 140));
    const tid = r.body.thread.id;
    ok('thread shows the stadium name', r.body.thread.stadiumName === o1.s.name, r.body.thread.stadiumName);
    ok('opening the same thread again reuses it', (await p1.post('/api/chat/threads', { stadiumId: o1.s.id })).body.thread.id === tid);
    ok('owner cannot start a thread (players only)', (await o1.c.post('/api/chat/threads', { stadiumId: o1.s.id })).status === 403);
    ok('anonymous cannot start a thread', (await new Client().post('/api/chat/threads', { stadiumId: o1.s.id })).status === 401);

    /* ---------- إرسال رسالة من اللاعب ---------- */
    r = await p1.post('/api/chat/threads/' + tid + '/messages', { body: 'السلام عليكم، الملعب متاح بكرة؟' });
    ok('player sends a message', r.status === 201 && r.body.message.body.indexOf('السلام') === 0, JSON.stringify(r.body).slice(0, 120));
    r = await p1.post('/api/chat/threads/' + tid + '/messages', { body: '<b>عريض</b><script>alert(1)</script>سؤال' });
    ok('HTML tags are stripped from messages', r.status === 201 && !/[<>]/.test(r.body.message.body) && /سؤال/.test(r.body.message.body), r.body && r.body.message.body);
    r = await p1.post('/api/chat/threads/' + tid + '/messages', { body: 'x'.repeat(1500) });
    ok('message length is capped at 1000', r.status === 201 && r.body.message.body.length === 1000, r.body && r.body.message.body.length);
    r = await p1.post('/api/chat/threads/' + tid + '/messages', { body: '   ' });
    ok('empty message is refused', r.status === 400, r.status);

    /* ---------- صاحب الملعب يرى وي回复 ---------- */
    let oThreads = (await o1.c.get('/api/chat/threads')).body;
    ok('owner sees the thread in the list', oThreads.threads.length === 1 && oThreads.threads[0].id === tid);
    ok('owner sees an unread badge per thread', oThreads.threads[0].unread === 3, oThreads.threads[0].unread);
    ok('owner total unread is in /api/me', (await o1.c.get('/api/me')).body.user.chatUnread === 3);
    let msgs = (await o1.c.get('/api/chat/threads/' + tid + '/messages')).body;
    ok('owner reads the messages in order', msgs.messages.length === 3 && msgs.messages[0].senderName === 'Chat Player', JSON.stringify(msgs.messages.map(m => m.senderName)));
    r = await o1.c.post('/api/chat/threads/' + tid + '/messages', { body: 'وعليكم السلام، متاح من 6 العصر' });
    ok('owner replies', r.status === 201, JSON.stringify(r.body).slice(0, 120));
    msgs = (await p1.get('/api/chat/threads/' + tid + '/messages')).body;
    ok('player sees the owner reply', msgs.messages.length === 4 && msgs.messages[3].senderName === 'Owner 1' && /متاح/.test(msgs.messages[3].body), JSON.stringify(msgs.messages.map(m => m.senderName)));
    ok('messages are marked mine/not mine correctly', msgs.messages[3].mine === false && msgs.messages[0].mine === true);

    /* ---------- تعليم كمقروء ---------- */
    r = await p1.post('/api/chat/threads/' + tid + '/read', {});
    ok('mark as read clears the thread unread', r.status === 200 && r.body.unread === 0 && r.body.total === 0, JSON.stringify(r.body));
    ok('owner still has their own unread cleared? no — owner reads after opening', (await o1.c.get('/api/me')).body.user.chatUnread === 3);
    await o1.c.post('/api/chat/threads/' + tid + '/read', {});
    ok('owner marks read too', (await o1.c.get('/api/me')).body.user.chatUnread === 0);

    /* ---------- الصلاحيات ---------- */
    ok('a third player cannot read the thread (403)', (await p2.get('/api/chat/threads/' + tid + '/messages')).status === 403);
    ok('a third player cannot post in it (403)', (await p2.post('/api/chat/threads/' + tid + '/messages', { body: 'أنا مين' })).status === 403);
    ok('a third player does not see it in their list', (await p2.get('/api/chat/threads')).body.threads.length === 0);
    ok('another owner cannot read it either (403)', (await o2.c.get('/api/chat/threads/' + tid + '/messages')).status === 403);
    ok('anonymous cannot read (401)', (await new Client().get('/api/chat/threads/' + tid + '/messages')).status === 401);
    ok('anonymous cannot send (401)', (await new Client().post('/api/chat/threads/' + tid + '/messages', { body: 'hi' })).status === 401);
    ok('admin can read for moderation', (await admin.get('/api/chat/threads/' + tid + '/messages')).status === 200);
    ok('admin cannot write in the thread', (await admin.post('/api/chat/threads/' + tid + '/messages', { body: 'إدارة' })).status === 403);

    /* ---------- حد المعدل ---------- */
    let limited = 0;
    for (let i = 0; i < 24; i++) {
      const x = await p1.post('/api/chat/threads/' + tid + '/messages', { body: 'رسالة رقم ' + i });
      if (x.status === 429) limited++;
    }
    ok('rate limit kicks in after 20 messages a minute', limited > 0, limited + ' blocked');
    ok('the rate-limited message was not stored', !(await p1.get('/api/chat/threads/' + tid + '/messages')).body.messages.some(m => /رسالة رقم 23/.test(m.body)));

    /* ---------- صاحب الملعب يبدأ محادثة؟ لا، لكن يرد على محادثة موجودة فقط ---------- */
    ok('owner cannot create threads with players', (await o1.c.post('/api/chat/threads', { ownerId: o1.id })).status === 403);
  } catch (e) { fail++; console.error('CRASH', e); }
  srv.kill();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
