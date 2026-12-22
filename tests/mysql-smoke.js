/* فحص سريع شامل على MySQL: تسجيل صاحب ملعب بكود، حجز، منع التكرار، رمز التحقق، محادثة، إشعارات، ثقة، لوحة المالك والمسؤول. */
const crypto = require('crypto');
const B = 'http://127.0.0.1:3112';
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + JSON.stringify(x).slice(0, 200) : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function client() {
  return {
    sid: '',
    async call(method, url, body) {
      const h = { 'Content-Type': 'application/json' }; if (this.sid) h.Cookie = 'sid=' + this.sid;
      const r = await fetch(B + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
      const sc = r.headers.get('set-cookie'); if (sc) { const m = sc.match(/sid=([a-f0-9]*)/); if (m) this.sid = m[1]; }
      let j = null; try { j = await r.json(); } catch (e) {}
      return { status: r.status, body: j };
    },
    get(u) { return this.call('GET', u); },
    post(u, b) { return this.call('POST', u, b === undefined ? {} : b); },
    put(u, b) { return this.call('PUT', u, b); }
  };
}
const future = d => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);

(async () => {
  const admin = client(), owner = client(), player = client();
  const r1 = await admin.post('/api/login', { email: 'admin@3almelshabab.com', password: 'Adm1nTest99' });
  ok('دخول المسؤول', r1.status === 200 && r1.body.user.role === 'admin', r1.body);

  const code = await admin.post('/api/admin/codes', { label: 'فحص MySQL', days: 7 });
  ok('إنشاء كود تفعيل', code.status === 201 && /^OWN-/.test(code.body.code || ''), code.body);

  const reg = await owner.post('/api/owner/register', { name: 'صاحب الملعب', phone: '01098765432', email: 'owner1@t.com', password: 'Passw0rdX', code: code.body.code, stadiumName: 'ملعب الفحص', address: 'سوهاج' });
  ok('تسجيل صاحب ملعب بكود', reg.status === 201 && reg.body.user.role === 'owner', reg.body);

  const st = await owner.get('/api/owner/stadiums');
  ok('ملاعب المالك', st.status === 200 && st.body.stadiums.length === 1, st.body.stadiums && st.body.stadiums.length);
  const sid = st.body.stadiums[0].id;
  ok('حقول الفتح/الإغلاق', st.body.stadiums[0].open === 8 && st.body.stadiums[0].close === 24, st.body.stadiums[0]);

  const setPay = await owner.put('/api/owner/stadiums/' + sid + '/payment', { vodafone: { number: '01098765432', on: true } });
  ok('إعدادات الدفع للملعب', setPay.status === 200 && setPay.body.stadium.paySettings.vodafone.on === true, setPay.body.stadium && setPay.body.stadium.paySettings);

  const pub = await owner.put('/api/owner/stadiums/' + sid, { published: true, bookable: true });
  ok('نشر الملعب', pub.status === 200 && pub.body.stadium.published === true, pub.body.stadium && pub.body.stadium.published);

  /* اللاعب: تسجيل ثم جلسة مباشرة (كما تفعل الاختبارات) */
  const pr = await player.post('/api/register', { name: 'لاعب تجربة', email: 'p1@t.com', phone: '01011112222', password: 'Passw0rdX' });
  ok('تسجيل لاعب', pr.status === 201 && pr.body.needsVerification === true, pr.body && pr.body.user);

  const token = crypto.randomBytes(32).toString('hex');
  const { execSync } = require('child_process');
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const uid = pr.body.user.id;
  /* اسم القاعدة من DATABASE_URL (أو SMOKE_DB) — مفيش اسم ثابت في الكود */
  const DB = process.env.SMOKE_DB || (process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL).pathname.replace(/^\//, '') : 'alm2');
  const MP = process.env.MYSQL_PORT || '3307';
  execSync(`mysql -h127.0.0.1 -P${MP} -uroot ${DB} -e "UPDATE users SET email_verified=1 WHERE id=${uid}; INSERT INTO sessions(token_hash,user_id,expires_at) VALUES('${hash}',${uid},${Date.now() + 3600000})"`);
  player.sid = token;

  const me = await player.get('/api/me');
  ok('جلسة اللاعب تعمل', me.status === 200 && me.body.user && me.body.user.id === uid, me.body && me.body.user);
  ok('نقاط الثقة موجودة', me.body.user && me.body.user.trust && me.body.user.trust.score >= 50, me.body.user && me.body.user.trust);

  const date = future(3), hour = 18;
  const bk = await player.post('/api/bookings', { stadiumId: sid, date, hour, duration: 1, name: 'لاعب تجربة', phone: '01011112222', notes: '' });
  ok('إنشاء حجز (بانتظار الدفع)', bk.status === 201 && bk.body.booking.status === 'pending_payment', bk.body);
  const bid = bk.body.booking && bk.body.booking.id;
  ok('رمز التحقق على الحجز', !!(bk.body.booking && bk.body.booking.verifyCode), bk.body.booking && bk.body.booking.verifyCode);

  const dup = await player.post('/api/bookings', { stadiumId: sid, date, hour, duration: 1, name: 'لاعب تجربة', phone: '01011112222' });
  ok('منع حجز نفس الموعد مرتين', dup.status === 409, dup.body);

  const scan = await client().get('/api/verify/' + bk.body.booking.verifyCode);
  ok('فحص رمز الحجز (QR)', scan.status === 200 && scan.body.booking.id === bid, scan.body);

  const th = await player.post('/api/chat/threads', { stadiumId: sid });
  ok('فتح محادثة', th.status === 201 && th.body.thread.id > 0, th.body);
  const msg = await player.post('/api/chat/threads/' + th.body.thread.id + '/messages', { body: 'السلام عليكم' });
  ok('إرسال رسالة', msg.status === 201 && msg.body.message.body === 'السلام عليكم', msg.body);
  const msgs = await player.get('/api/chat/threads/' + th.body.thread.id + '/messages');
  ok('قراءة الرسائل', msgs.status === 200 && msgs.body.messages.length === 1, msgs.body && msgs.body.messages.length);

  const nf = await player.get('/api/notifications');
  ok('إشعار إنشاء الحجز', nf.status === 200 && nf.body.items.some(x => x.type === 'booking_created'), nf.body && nf.body.items.map(x => x.type));

  const pick = await player.post('/api/payments/booking/' + bid + '/method', { method: 'vodafone' });
  ok('اختيار الدفع اليدوي', pick.status === 200 && pick.body.manual && pick.body.manual.method === 'vodafone', pick.body && pick.body.manual);

  const png = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString('base64');
  const sub = await player.post('/api/payments/booking/' + bid + '/submit', { reference: 'TRX-99887', receipt: png });
  ok('إرسال رقم العملية + إيصال', sub.status === 200 && sub.body.manual && sub.body.manual.status === 'submitted' && sub.body.manual.hasReceipt === true, sub.body && sub.body.manual);

  const rcp = await player.get('/api/payments/booking/' + bid + '/receipt');
  ok('الإيصال يُقرأ من وحدة التخزين', rcp.status === 200, rcp.status);
  const rcpOther = await client().get('/api/payments/booking/' + bid + '/receipt');
  ok('الإيصال ممنوع لغير صاحبه', rcpOther.status === 401 || rcpOther.status === 403 || rcpOther.status === 404, rcpOther.status);

  const queue = await owner.get('/api/owner/payments');
  ok('طابور المالك يعرض التحويل', queue.status === 200 && queue.body.queue.length === 1 && queue.body.queue[0].reference === 'TRX-99887', queue.body && queue.body.queue);

  const conf = await owner.post('/api/owner/payments/' + bid + '/confirm');
  ok('تأكيد المالك للدفع', conf.status === 200 && conf.body.ok === true, conf.body);

  const mine = await player.get('/api/bookings/mine');
  const booked = mine.body.bookings.find(b => b.id === bid);
  ok('الحجز أصبح مؤكدًا والدفع اليدوي paid', booked && booked.status === 'confirmed' && booked.manualStatus === 'paid', booked && { status: booked.status, manual: booked.manualStatus });

  const ownerBookings = await owner.get('/api/owner/bookings');
  ok('صاحب الملعب يرى الحجز + ثقة العميل', ownerBookings.status === 200 && ownerBookings.body.bookings.length === 1 && ownerBookings.body.bookings[0].userTrust, ownerBookings.body.bookings && ownerBookings.body.bookings[0] && ownerBookings.body.bookings[0].userTrust);

  const cancel = await player.post('/api/bookings/' + bid + '/cancel');
  ok('إلغاء الحجز المؤكد', cancel.status === 200, cancel.body);

  const refunds = await owner.get('/api/owner/payments');
  ok('استرداد مستحق بعد الإلغاء', refunds.status === 200 && refunds.body.refunds.length === 1 && refunds.body.refunds[0].amount > 0, refunds.body && refunds.body.refunds);

  const ov = await admin.get('/api/admin/overview');
  ok('نظرة عامة للمسؤول', ov.status === 200 && ov.body.stats.bookings === 1 && ov.body.users.length >= 2, ov.body && ov.body.stats);

  const sug = await player.get('/api/suggestions');
  ok('مقترحات الملاعب', sug.status === 200 && Array.isArray(sug.body.suggestions), sug.body && sug.body.suggestions && sug.body.suggestions.length);

  const page = await player.get('/api/admin/overview');
  ok('المسؤول ممنوع على اللاعب', page.status === 403, page.status);

  console.log('\n== النتيجة: ' + pass + ' ناجح، ' + fail + ' فاشل');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERR', e); process.exit(2); });
