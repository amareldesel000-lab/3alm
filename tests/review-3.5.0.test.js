/* اختبارات مراجعة الكود لنسخة 3.5.0 — تغطي الإصلاحات اللي اتعملت بعد المراجعة:
   1) قفل موعد الفريق في المباراة بيغطي كل ساعات المدة، مش ساعة البداية بس.
   2) مباراة بتعدّي آخر اليوم (hour + duration > 24) بترفض من أول لحظة.
   3) كوكي معطوب مايعملش 500 (كان decodeURIComponent بيرمي URIError).
   4) رموز الدخول وأكواد الـ OTP ما تتطبعش كاملة في سجل الخادم.
   تشغيل: node --no-warnings tests/review-3.5.0.test.js */
const H = require('./community-helpers');
const { ok, summary, boot, player, owner } = H;
const net = require('net');
const mail = require('../server/mail');
const sms = require('../server/sms');

const future = d => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* طلب HTTP خام (عشان نبعت هيدرز مش سليمة زي كوكي بترميز غلط) */
function raw(port, req, ms = 5000) {
  return new Promise(res => {
    const s = net.connect(port, '127.0.0.1', () => s.write(req));
    let out = ''; const t = setTimeout(() => { s.destroy(); res(out); }, ms);
    s.on('data', d => out += d);
    s.on('close', () => { clearTimeout(t); res(out); });
    s.on('error', () => { clearTimeout(t); res(out); });
  });
}

(async () => {
  /* ---------- 4) إخفاء الرموز في السجل (بدون خادم) ---------- */
  const token = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0';
  const txt = mail.redact('افتح الرابط: https://x.up.railway.app/reset/' + token + '\nأو /api/auth/verify-email?token=' + token);
  ok('mail.redact: reset link token hidden', !txt.includes(token) && txt.includes('••••••'), txt);
  ok('mail.redact: keeps the readable parts', txt.includes('https://x.up.railway.app/reset/') && txt.includes('verify-email?token='), txt);
  const body = mail.templates.reset({ name: 'Ahmed', link: 'https://x.up.railway.app/reset/' + token, minutes: 30 }).text;
  const logged = mail.redact(body);
  ok('mail.redact: real reset template hides its token', body.includes(token) && !logged.includes(token));

  /* المفتاح الصريح للتجربة المحلية: MAIL_LOG_TOKENS=1 بيرجّع الطباعة الكاملة */
  const full = [], keepLog = console.log;
  console.log = (...a) => full.push(a.join(' '));
  try { process.env.MAIL_LOG_TOKENS = '1'; mail._logMessage({ to: 'x@t.com', subject: 's', text: 'https://x/reset/' + token }, 'test'); } finally { console.log = keepLog; delete process.env.MAIL_LOG_TOKENS; }
  ok('MAIL_LOG_TOKENS=1 prints the link in full (local debugging only)', full.length === 1 && full[0].includes(token), full[0] && full[0].slice(0, 60));
  const hidden = [];
  console.log = (...a) => hidden.push(a.join(' '));
  try { mail._logMessage({ to: 'x@t.com', subject: 's', text: 'https://x/reset/' + token }, 'test'); } finally { console.log = keepLog; }
  ok('without the flag the same line is redacted', hidden.length === 1 && !hidden[0].includes(token), hidden[0] && hidden[0].slice(0, 60));

  const loggedSms = [];
  const realLog = console.log; console.log = (...a) => loggedSms.push(a.join(' '));
  try { await sms.send({ to: '01011112222', text: 'كود استعادة كلمة المرور: 482913\nصالح 10 دقائق' }); } finally { console.log = realLog; }
  ok('sms: OTP is masked in the log', loggedSms.length === 1 && !loggedSms[0].includes('482913') && loggedSms[0].includes('••••••'), loggedSms[0]);

  /* ---------- خادم حقيقي ---------- */
  const env = await boot();
  try {
    /* 3) كوكي بترميز غير صالح: كان بيرجع 500 */
    const bad = await raw(env.port, 'GET /api/me HTTP/1.1\r\nHost: localhost\r\nCookie: sid=%E0%A4%A\r\nConnection: close\r\n\r\n');
    ok('malformed cookie header does not 500', /^HTTP\/1\.1 200/.test(bad), bad.split('\r\n')[0]);
    const bad2 = await raw(env.port, 'GET /api/me HTTP/1.1\r\nHost: localhost\r\nCookie: sid=%zz; other=ok\r\nConnection: close\r\n\r\n');
    ok('cookie with a bad escape still answers 200', /^HTTP\/1\.1 200/.test(bad2), bad2.split('\r\n')[0]);
    ok('no stack trace was logged for the bad cookie', !/URIError/.test(env.log), env.log.slice(-200));

    /* ---------- 1) مدة المباراة ---------- */
    const ow = await owner(env, 'own@t.com', 'Arena One');
    const p1 = await player(env, 'p1@t.com', 'Player One');
    const p2 = await player(env, 'p2@t.com', 'Player Two');
    const tA = (await p1.c.post('/api/community/teams', { name: 'Team Alpha', level: 'average', format: '7', size: 7 })).body.team;
    const tB = (await p2.c.post('/api/community/teams', { name: 'Team Bravo', level: 'average', format: '7', size: 7 })).body.team;
    ok('teams created', !!(tA && tB));

    const day = future(3);
    const ch1 = await p1.c.post('/api/community/challenges', { fromTeamId: tA.id, toTeamId: tB.id, date: day, hour: 18, duration: 3, stadiumId: ow.stadium.id });
    ok('3-hour challenge created at 18:00', ch1.status === 201, ch1.body);
    const acc1 = await p2.c.post('/api/community/challenges/' + ch1.body.challenge.id + '/accept', {});
    ok('3-hour challenge accepted', acc1.status === 200 && !!acc1.body.matchId, acc1.body);
    const mid = acc1.body.matchId;
    const slots = env.db.all('SELECT team_id, hour FROM match_slots WHERE match_id=? ORDER BY team_id, hour', mid);
    ok('match locks every hour of its duration (18,19,20 for both teams)', slots.length === 6 && [18, 19, 20].every(h => slots.filter(s => s.hour === h).length === 2), slots);

    const ch2 = await p1.c.post('/api/community/challenges', { fromTeamId: tA.id, toTeamId: tB.id, date: day, hour: 19, duration: 1 });
    const acc2 = ch2.status === 201 ? await p2.c.post('/api/community/challenges/' + ch2.body.challenge.id + '/accept', {}) : null;
    ok('a second match in hour 19 (inside the 18–21 match) is refused', acc2 && acc2.status === 409, { challenge: ch2.status, accept: acc2 && acc2.status });

    const ch3 = await p1.c.post('/api/community/challenges', { fromTeamId: tA.id, toTeamId: tB.id, date: day, hour: 21, duration: 1 });
    const acc3 = ch3.status === 201 ? await p2.c.post('/api/community/challenges/' + ch3.body.challenge.id + '/accept', {}) : null;
    ok('the hour right after the match (21:00) is still free', acc3 && acc3.status === 200, { challenge: ch3.status, accept: acc3 && acc3.status });

    /* 2) مباراة بتعدّي آخر اليوم */
    const late = await p1.c.post('/api/community/challenges', { fromTeamId: tA.id, toTeamId: tB.id, date: future(4), hour: 23, duration: 3 });
    ok('hour 23 + 3h is rejected (runs past midnight)', late.status === 400, { status: late.status, body: late.body });

    /* إلغاء المباراة بيحرر كل الساعات المقفولة */
    await p1.c.post('/api/community/matches/' + mid + '/cancel', {});
    const left = env.db.all('SELECT hour FROM match_slots WHERE match_id=?', mid);
    ok('cancelling the match frees all its hours', left.length === 0, left);
    /* نفس التحدي المعلّق (ch2) اللي اترفض قبل كده: دلوقتي الساعة 19 اتحررت فلازم يتقبل */
    const acc4 = ch2.status === 201 ? await p2.c.post('/api/community/challenges/' + ch2.body.challenge.id + '/accept', {}) : null;
    ok('after cancelling, the pending challenge for hour 19 can be accepted', acc4 && acc4.status === 200, { accept: acc4 && acc4.status, body: acc4 && acc4.body });
  } catch (e) { console.error('EXCEPTION', e); }
  await env.stop();
  await sleep(50);
  summary();
})();
