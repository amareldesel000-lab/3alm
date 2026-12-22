/* ============================================================================
   اختبار إشعارات المتصفح (Web Push) — من غير أي حزمة خارجية ومن غير قاعدة MySQL.
   ----------------------------------------------------------------------------
   بيشتغل على قاعدة SQLite مؤقتة في الذاكرة (node:sqlite المدمجة في Node 22)،
   وبيقف قدامه «خدمة دفع» وهمية على 127.0.0.1 بتستقبل الطلب وتفكّ التشفير بنفسها
   زي ما المتصفح بيعمل بالظبط. فالاختبار بيثبت:
     • الاشتراك بيتحفظ فعلًا، والاشتراك غير الصالح بيترفض.
     • الرسالة بتوصل مشفّرة (aes128gcm) وبتتفك صح، وبتحتوي نفس نص الإشعار.
     • توقيع VAPID (ES256) صحيح ومطابق لعنوان خدمة الدفع.
     • الاشتراك الميت (410) بيتحذف، والاشتراك اللي بيفشل دايمًا بيتحذف بعد حد المحاولات.
   التشغيل: node --no-warnings tests/push.test.js
   ========================================================================== */
const http = require('http'), crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

process.env.PUSH_MAX_FAILS = '2';
process.env.PUSH_MAX_SUBS_PER_USER = '3';

let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + JSON.stringify(x) : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const b64u = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/* ---------- قاعدة بيانات مؤقتة بنفس واجهة server/db.js ---------- */
function makeDb() {
  const d = new DatabaseSync(':memory:');
  d.exec(`CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE push_subs(
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, endpoint TEXT NOT NULL,
      endpoint_hash TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, ua TEXT DEFAULT '',
      created_at INTEGER NOT NULL, last_ok_at INTEGER, last_fail_at INTEGER,
      fail_count INTEGER DEFAULT 0, last_error TEXT DEFAULT '',
      UNIQUE(user_id, endpoint_hash));`);
  /* تحويل الصيغة الخاصة بـ MySQL للصيغة اللي SQLite تفهمها (نفس المعنى بالظبط) */
  const fix = sql => String(sql)
    .replace(/ON DUPLICATE KEY UPDATE v=VALUES\(v\)/g, 'ON CONFLICT(k) DO UPDATE SET v=excluded.v')
    .replace(/ON DUPLICATE KEY UPDATE p256dh=VALUES\(p256dh\), auth=VALUES\(auth\), ua=VALUES\(ua\), fail_count=0, last_error=''/g,
      "ON CONFLICT(user_id, endpoint_hash) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, ua=excluded.ua, fail_count=0, last_error=''");
  const all = (sql, p) => d.prepare(fix(sql)).all(...(p || []));
  return {
    raw: d,
    q: async (sql, p) => all(sql, p),
    one: async (sql, p) => all(sql, p)[0] || null,
    run: async (sql, p) => { const r = d.prepare(fix(sql)).run(...(p || [])); return { changes: r.changes, insertId: r.lastInsertRowid }; }
  };
}

/* ---------- خدمة دفع وهمية: بتفكّ التشفير زي المتصفح ---------- */
function hkdf(ikm, salt, info, len) { return Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from(info), len)); }
function makeSubscription() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return { ecdh, p256dh: ecdh.getPublicKey(), auth: crypto.randomBytes(16) };
}
function decrypt(body, sub) {
  const salt = body.subarray(0, 16), idlen = body[20];
  const keyid = body.subarray(21, 21 + idlen), data = body.subarray(21 + idlen);
  const shared = sub.ecdh.computeSecret(keyid);
  const ikm = hkdf(shared, sub.auth, Buffer.concat([Buffer.from('WebPush: info\x00'), sub.p256dh, keyid]), 32);
  const cek = hkdf(ikm, salt, 'Content-Encoding: aes128gcm\x00', 16);
  const nonce = hkdf(ikm, salt, 'Content-Encoding: nonce\x00', 12);
  const tag = data.subarray(data.length - 16), ct = data.subarray(0, data.length - 16);
  const dec = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  dec.setAuthTag(tag);
  const plain = Buffer.concat([dec.update(ct), dec.final()]);
  let end = plain.length; while (end > 0 && plain[end - 1] === 0x00) end--;   // الحشو
  return JSON.parse(plain.subarray(0, end - 1).toString('utf8'));              // آخر بايت = 0x02 (آخر سجل)
}

(async () => {
  const db = makeDb();
  const got = [];   // كل طلب وصل لخدمة الدفع
  const behavior = { next: 201 };   // نتحكم في رد خدمة الدفع من الاختبار
  const srv = http.createServer((req, res) => {
    const chunks = []; req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks), rec = { url: req.url, headers: req.headers, body, at: Date.now() };
      const id = +String(req.url || '').split('/').pop();
      try { rec.payload = decrypt(body, subs.find(s => s.id === id)); } catch (e) { rec.decryptError = e.message; }
      got.push(rec);
      const st = behavior.next; behavior.next = 201;
      res.writeHead(st, { 'Content-Type': 'text/plain' }); res.end(st === 201 ? '' : 'err');
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const subs = [];   // مفاتيح الأجهزة (الاختبار بيعرفها عشان يفك التشفير)

  const push = require('../server/push')({
    db, now: () => Date.now(),
    HttpError: class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
  });

  /* جهاز جديد: بنعمل زوج مفاتيح ونحفظه في الاختبار ونبني عليه اشتراك بصيغة المتصفح */
  let n = 0;
  async function device(userId, failMode) {
    const s = makeSubscription();
    const endpoint = 'http://127.0.0.1:' + port + '/push/' + (++n);
    const rec = { id: n, ...s, endpoint, user_id: userId, failMode };
    subs.push(rec);
    await db.run("INSERT INTO push_subs(user_id,endpoint,endpoint_hash,p256dh,auth,ua,created_at) VALUES(?,?,?,?,?,?,?)",
      [userId, endpoint, crypto.createHash('sha256').update(endpoint).digest('hex'), b64u(s.p256dh), b64u(s.auth), 'test', Date.now()]);
    return rec;
  }

  try {
    /* ---------- 1) الإعدادات والمفاتيح ---------- */
    const cfg = await push.config();
    ok('config: enabled + public key 65 bytes', cfg.enabled && unb64u(cfg.publicKey).length === 65 && unb64u(cfg.publicKey)[0] === 4);
    const cfg2 = await push.config();
    ok('VAPID keys stay the same across calls', cfg2.publicKey === cfg.publicKey);
    ok('VAPID private key saved in meta', !!(await db.one("SELECT v FROM meta WHERE k='vapid_priv'")));

    /* ---------- 2) الاشتراك ---------- */
    const user = { id: 7 };
    const subUser = { id: 5 };                       // مستخدم منفصل لاختبار الاشتراك نفسه
    const s1 = makeSubscription(), ep = 'https://push.example.test/abc123';
    const keys1 = { p256dh: b64u(s1.p256dh), auth: b64u(s1.auth) };
    await push.subscribe(subUser, { endpoint: ep, keys: keys1 }, 'ua1');
    ok('subscribe: device counted', (await push.status(subUser)).devices === 1);
    await push.subscribe(subUser, { endpoint: ep, keys: keys1 }, 'ua2');
    ok('same endpoint updates instead of duplicating', (await push.status(subUser)).devices === 1);
    ok('user-agent stored', (await db.one('SELECT ua FROM push_subs WHERE user_id=5')).ua === 'ua2');
    ok('keys stored as base64url', (await db.one('SELECT p256dh FROM push_subs WHERE user_id=5')).p256dh === b64u(s1.p256dh));
    const bad = [
      ['http endpoint', { endpoint: 'http://x.test/a', keys: keys1 }],
      ['bad p256dh', { endpoint: 'https://push.test/a', keys: { p256dh: b64u(Buffer.alloc(65)), auth: keys1.auth } }],
      ['bad auth length', { endpoint: 'https://push.test/b', keys: { p256dh: keys1.p256dh, auth: b64u(Buffer.alloc(8)) } }]
    ];
    for (const [name, b] of bad) {
      let threw = false; try { await push.subscribe(subUser, b, 'ua'); } catch (e) { threw = e.status === 400; }
      ok('reject invalid subscription: ' + name, threw);
    }
    /* حد أقصى للأجهزة: 3 في هذا الاختبار (PUSH_MAX_SUBS_PER_USER) */
    for (let i = 0; i < 3; i++) {
      const sx = makeSubscription();
      await push.subscribe(subUser, { endpoint: 'https://push.example.test/x' + i, keys: { p256dh: b64u(sx.p256dh), auth: b64u(sx.auth) } }, 'ua');
    }
    ok('max devices per user is enforced', (await push.status(subUser)).devices === 3, (await push.status(subUser)));

    /* ---------- 3) إرسال حقيقي مشفّر ---------- */
    const dev1 = await device(7);
    got.length = 0;
    const res1 = await push.send(7, { title: 'تم تأكيد حجزك', body: 'ملعب النور — 2026-12-20 الساعة 19:00', link: '/my-booking', tag: 'booking:BK-1:confirmed', type: 'booking_confirmed' });
    ok('send reports one delivery', res1.sent === 1 && res1.failed === 0, res1);
    ok('push service received the request', got.length === 1);
    const g = got[0];
    ok('Content-Encoding is aes128gcm', g.headers['content-encoding'] === 'aes128gcm');
    ok('payload decrypted to the same notification', g.payload && g.payload.title === 'تم تأكيد حجزك' && g.payload.link === '/my-booking', g.payload);
    ok('Topic header carries the notification ref', g.headers.topic === 'bookingBK-1confirmed', g.headers.topic);
    ok('TTL header present', +g.headers.ttl > 0);
    ok('urgency normal by default', g.headers.urgency === 'normal');

    /* توقيع VAPID */
    const authz = g.headers.authorization || '';
    const mt = authz.match(/^vapid t=([^,]+), k=(.+)$/);
    ok('Authorization is a VAPID header', !!mt);
    if (mt) {
      const [h, p, sig] = mt[1].split('.');
      const pub = unb64u(cfg.publicKey);
      const keyObj = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) }, format: 'jwk' });
      const valid = crypto.verify('sha256', Buffer.from(h + '.' + p), { key: keyObj, dsaEncoding: 'ieee-p1363' }, unb64u(sig));
      const claims = JSON.parse(unb64u(p).toString());
      ok('VAPID signature verifies with the public key', valid);
      ok('VAPID audience is the push service origin', claims.aud === 'http://127.0.0.1:' + port, claims.aud);
      ok('VAPID expiry is in the future', claims.exp * 1000 > Date.now());
      ok('VAPID subject is a mailto', /^mailto:/.test(claims.sub), claims.sub);
      ok('VAPID key in header matches config', mt[2] === cfg.publicKey);
    }

    /* تشفير مختلف كل مرة لنفس المحتوى (ملح ومفتاح جديدين) */
    got.length = 0;
    await push.send(7, { title: 'نفس النص', body: 'نفس النص', link: '/' });
    await push.send(7, { title: 'نفس النص', body: 'نفس النص', link: '/' });
    ok('ciphertext differs per send (fresh salt/key)', got.length === 2 && !got[0].body.equals(got[1].body));

    /* التذكير مستعجل */
    got.length = 0;
    await push.send(7, { title: 'فاضل ساعة على مباراتك', body: 'ملعب النور', link: '/my-booking', type: 'reminder' }, { urgent: true });
    ok('reminder goes out with high urgency', got[0].headers.urgency === 'high');

    /* ---------- 4) أكتر من جهاز ---------- */
    const dev2 = await device(7);
    got.length = 0;
    const res2 = await push.send(7, { title: 'تم استلام الدفع', body: 'ملعب النور', link: '/my-booking' });
    ok('two devices: both receive', res2.sent === 2 && got.length === 2, res2);
    ok('each device decrypts its own copy', got.every(x => x.payload && x.payload.title === 'تم استلام الدفع'));

    /* ---------- 5) الاشتراك الميت (410) ---------- */
    const before = (await push.status(user)).devices;
    behavior.next = 410;
    got.length = 0;
    await push.send(7, { title: 'اختبار الحذف', body: '', link: '/' });
    const after = (await push.status(user)).devices;
    ok('410 deletes the dead subscription', after === before - 1, { before, after });

    /* ---------- 6) فشل متكرر: يُسجَّل ثم يُحذف بعد الحد ---------- */
    const dev3 = await device(9);
    behavior.next = 500;
    await push.send(9, { title: 'فشل 1', body: '', link: '/' });
    let row = await db.one('SELECT fail_count,last_error FROM push_subs WHERE user_id=9');
    ok('failure is stored on the subscription', row && row.fail_count === 1 && row.last_error.length > 0, row);
    behavior.next = 500;
    await push.send(9, { title: 'فشل 2', body: '', link: '/' });
    ok('subscription removed after PUSH_MAX_FAILS failures', !(await db.one('SELECT 1 x FROM push_subs WHERE user_id=9')));
    void dev3;

    /* ---------- 7) إلغاء الاشتراك ---------- */
    const devX = await device(7);
    const n1 = (await push.status(user)).devices;
    await push.unsubscribe(user, { endpoint: devX.endpoint });
    ok('unsubscribe removes just that device', (await push.status(user)).devices === n1 - 1);
    await push.unsubscribe(user, {});
    ok('unsubscribe without endpoint removes all devices', (await push.status(user)).devices === 0);

    /* ---------- 8) مستخدم من غير أجهزة ---------- */
    got.length = 0;
    const none = await push.send(999, { title: 'مفيش أجهزة', body: '', link: '/' });
    ok('user with no devices: no request, no error', none.sent === 0 && got.length === 0);

    /* ---------- 9) الإشعار التجريبي ---------- */
    await device(11);
    got.length = 0;
    const t = await push.test({ id: 11 });
    ok('test push is delivered and reported ok', t.ok === true && got.length === 1, t);
  } catch (e) {
    fail++; console.error('FAIL exception:', e && (e.stack || e.message));
  } finally {
    srv.close();
    console.log('\n' + pass + ' passed, ' + fail + ' failed');
    process.exit(fail ? 1 : 0);
  }
})();
