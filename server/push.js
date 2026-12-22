'use strict';
/* ============================================================================
   إشعارات المتصفح (Web Push) — طبقة التوصيل فقط.
   ----------------------------------------------------------------------------
   المبدأ: «الإشعار الذكي» موجود بالفعل في server/notify.js، وكل حدث مهم بيكتب
   صف في جدول notifications (تأكيد الحجز، الدفع، طلب الإلغاء وقراره، تذكير المباراة).
   الملف ده بياخد نفس الإشعار بعد ما يتكتب ويوصّله لموبايل/كمبيوتر المستخدم،
   فمفيش أي منطق إشعارات جديد هنا ومفيش جدول إشعارات موازي.

   - الاشتراك: جدول push_subs (صف لكل متصفح/جهاز للمستخدم).
   - الإرسال فوري دايمًا، ليل ونهار، من غير أي تأجيل أو ساعات هدوء.
   - الفشل يُسجَّل على الاشتراك نفسه (آخر فشل + عدّاد)، والاشتراك الميت (404/410
     أو اللي بيفشل دايمًا) بيتحذف لوحده.
   - التشفير aes128gcm (RFC 8291) وتوقيع VAPID (ES256) بمكتبة crypto المدمجة،
     بدون أي حزمة خارجية — نفس أسلوب باقي الخادم.
   - كل الدوال آمنة: أي فشل يُسجَّل ولا يوقف الطلب الأساسي ولا الخادم.
   ============================================================================ */
const crypto = require('crypto');
const http = require('http'), https = require('https');

/* ---------- أدوات ترميز ---------- */
const b64u = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function unb64u(s) {
  const t = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(t)) return null;
  return Buffer.from(t, 'base64');
}

/* ---------- VAPID: مفاتيح التوقيع ----------
   المفاتيح لازم تفضل ثابتة: لو اتغيرت، كل الاشتراكات القديمة بترفض (403).
   المصدر بالأولوية: متغيرات البيئة VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY (Base64 URL-safe)،
   وإلا تُولَّد مرة واحدة وتُحفظ في جدول meta فتفضل ثابتة مع كل إعادة تشغيل ونشر. */
function parseVapidKeys(pubRaw, privRaw) {
  const pub = unb64u(pubRaw), priv = unb64u(privRaw);
  if (!pub || !priv || pub.length !== 65 || pub[0] !== 0x04 || priv.length !== 32) return null;
  return {
    publicKey: b64u(pub),
    privateKey: b64u(priv),
    jwk: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)), d: b64u(priv) }
  };
}

function genVapidKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const p = publicKey.export({ format: 'jwk' }), s = privateKey.export({ format: 'jwk' });
  const raw = Buffer.concat([Buffer.from([0x04]), unb64u(p.x), unb64u(p.y)]);
  return { publicKey: b64u(raw), privateKey: b64u(unb64u(s.d)), jwk: { kty: 'EC', crv: 'P-256', x: p.x, y: p.y, d: s.d } };
}

module.exports = function createPush(d) {
  const { db, now } = d;

  /* ---------- الإعدادات ---------- */
  const envNum = (k, dflt) => { const v = +process.env[k]; return Number.isFinite(v) ? v : dflt; };
  const TTL = Math.max(60, envNum('PUSH_TTL_SECONDS', 86400));          // مدة صلاحية الرسالة عند خدمة الدفع
  const MAX_SUBS = Math.max(1, envNum('PUSH_MAX_SUBS_PER_USER', 10));   // أقصى عدد أجهزة للمستخدم الواحد
  const MAX_FAILS = Math.max(1, envNum('PUSH_MAX_FAILS', 6));           // بعدها الاشتراك يُحذف كاشتراك ميت
  const SUBJECT = (process.env.VAPID_SUBJECT || 'mailto:no-reply@3almelshabab.com').trim();

  /* ---------- المفاتيح (تُحمَّل مرة واحدة) ---------- */
  let keys = null, keysBusy = null;
  async function loadKeys() {
    if (keys) return keys;
    if (keysBusy) return keysBusy;
    keysBusy = (async () => {
      const fromEnv = parseVapidKeys(process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
      if (fromEnv) { keys = fromEnv; return keys; }
      try {
        const pub = await db.one("SELECT v FROM meta WHERE k='vapid_pub'");
        const priv = await db.one("SELECT v FROM meta WHERE k='vapid_priv'");
        const stored = pub && priv ? parseVapidKeys(pub.v, priv.v) : null;
        if (stored) { keys = stored; return keys; }
        const made = genVapidKeys();
        await db.run("INSERT INTO meta(k,v) VALUES('vapid_pub',?) ON DUPLICATE KEY UPDATE v=VALUES(v)", [made.publicKey]);
        await db.run("INSERT INTO meta(k,v) VALUES('vapid_priv',?) ON DUPLICATE KEY UPDATE v=VALUES(v)", [made.privateKey]);
        console.log('[إشعارات المتصفح] تم توليد مفاتيح VAPID وحفظها في قاعدة البيانات (ثابتة من الآن).');
        keys = made; return keys;
      } catch (e) {
        console.error('[إشعارات المتصفح] تعذّر تحميل مفاتيح VAPID:', e.message);
        return null;
      } finally { keysBusy = null; }
    })();
    return keysBusy;
  }

  async function config() {
    const k = await loadKeys();
    return { enabled: !!k, publicKey: k ? k.publicKey : '' };
  }

  /* ---------- تشفير الحمولة (RFC 8291 / aes128gcm) ---------- */
  function encrypt(payload, p256dh, auth) {
    const uaPublic = unb64u(p256dh), authSecret = unb64u(auth);
    if (!uaPublic || uaPublic.length !== 65 || uaPublic[0] !== 0x04) throw new Error('مفتاح الجهاز غير صالح');
    if (!authSecret || authSecret.length !== 16) throw new Error('سر المصادقة غير صالح');
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    const asPublic = ecdh.getPublicKey();
    const shared = ecdh.computeSecret(uaPublic);
    const salt = crypto.randomBytes(16);
    const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, authSecret, Buffer.concat([Buffer.from('WebPush: info\x00'), uaPublic, asPublic]), 32));
    const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\x00'), 16));
    const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\x00'), 12));
    const plain = Buffer.concat([Buffer.from(JSON.stringify(payload), 'utf8'), Buffer.from([0x02])]);   // 0x02 = آخر سجل
    const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
    const body = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
    const rs = Buffer.alloc(4); rs.writeUInt32BE(4096, 0);
    return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
  }

  /* ---------- توقيع VAPID ---------- */
  function vapidHeader(endpoint) {
    const aud = new URL(endpoint).origin;
    const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
    const body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SUBJECT }));
    const key = crypto.createPrivateKey({ key: keys.jwk, format: 'jwk' });
    const sig = crypto.sign('sha256', Buffer.from(head + '.' + body), { key, dsaEncoding: 'ieee-p1363' });
    return 'vapid t=' + head + '.' + body + '.' + b64u(sig) + ', k=' + keys.publicKey;
  }

  /* ---------- طلب HTTP لخدمة الدفع ---------- */
  function post(url, headers, body) {
    return new Promise(resolve => {
      let u; try { u = new URL(url); } catch (e) { return resolve({ status: 0, error: 'عنوان الجهاز غير صالح' }); }
      const lib = u.protocol === 'https:' ? https : http;
      const req = lib.request({ method: 'POST', hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search, headers, timeout: 10000 }, res => {
        let text = ''; res.setEncoding('utf8');
        res.on('data', c => { if (text.length < 400) text += c; });
        res.on('end', () => resolve({ status: res.statusCode, text }));
      });
      req.on('timeout', () => { req.destroy(new Error('انتهت مهلة الاتصال')); });
      req.on('error', e => resolve({ status: 0, error: e.message }));
      req.end(body);
    });
  }

  /* ---------- إرسال لاشتراك واحد ---------- */
  async function deliver(sub, payload, urgency) {
    if (!keys) { await loadKeys(); if (!keys) return { ok: false, error: 'مفاتيح VAPID غير متاحة' }; }
    let body, auth;
    try {
      body = encrypt(payload, sub.p256dh, sub.auth);
      auth = vapidHeader(sub.endpoint);
    } catch (e) { return { ok: false, gone: true, error: e.message }; }   // مفتاح تالف: الاشتراك ميت
    const headers = {
      'Authorization': auth,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'TTL': String(TTL),
      'Urgency': urgency || 'normal',
      'Content-Length': body.length
    };
    const topic = payload.tag ? String(payload.tag).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) : '';
    if (topic) headers['Topic'] = topic;
    const r = await post(sub.endpoint, headers, body);
    if (r.status >= 200 && r.status < 300) return { ok: true };
    if (r.status === 404 || r.status === 410) return { ok: false, gone: true, error: 'الاشتراك انتهى (' + r.status + ')' };
    return { ok: false, error: (r.error || r.text || '').slice(0, 200) || ('رفضت خدمة الدفع الرسالة (' + r.status + ')') };
  }

  /* ---------- الاشتراكات ---------- */
  const hashEndpoint = e => crypto.createHash('sha256').update(String(e)).digest('hex');

  async function subscribe(user, b, ua) {
    const endpoint = typeof b.endpoint === 'string' ? b.endpoint.trim() : '';
    let u; try { u = new URL(endpoint); } catch (e) { u = null; }
    if (!u || u.protocol !== 'https:' || endpoint.length > 500) throw new d.HttpError(400, 'بيانات الاشتراك غير صالحة');
    const kin = b.keys || {};
    const p256dh = unb64u(kin.p256dh), auth = unb64u(kin.auth);
    if (!p256dh || p256dh.length !== 65 || p256dh[0] !== 0x04 || !auth || auth.length !== 16) throw new d.HttpError(400, 'بيانات الاشتراك غير صالحة');
    const h = hashEndpoint(endpoint), agent = String(ua || '').slice(0, 200);
    await db.run('INSERT INTO push_subs(user_id,endpoint,endpoint_hash,p256dh,auth,ua,created_at) VALUES(?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE p256dh=VALUES(p256dh), auth=VALUES(auth), ua=VALUES(ua), fail_count=0, last_error=\'\'',
      [user.id, endpoint, h, b64u(p256dh), b64u(auth), agent, now()]);
    /* حد أقصى للأجهزة: نحذف الأقدم */
    const rows = await db.q('SELECT id FROM push_subs WHERE user_id=? ORDER BY created_at DESC, id DESC', [user.id]);
    for (const r of rows.slice(MAX_SUBS)) await db.run('DELETE FROM push_subs WHERE id=?', [r.id]);
    const c = await db.one('SELECT COUNT(*) n FROM push_subs WHERE user_id=?', [user.id]);
    return { ok: true, devices: c ? c.n : 1 };
  }

  async function unsubscribe(user, b) {
    const endpoint = typeof b.endpoint === 'string' ? b.endpoint.trim() : '';
    if (!endpoint) { const r = await db.run('DELETE FROM push_subs WHERE user_id=?', [user.id]); return { ok: true, removed: r.changes, devices: 0 }; }
    const r = await db.run('DELETE FROM push_subs WHERE user_id=? AND endpoint_hash=?', [user.id, hashEndpoint(endpoint)]);
    const c = await db.one('SELECT COUNT(*) n FROM push_subs WHERE user_id=?', [user.id]);
    return { ok: true, removed: r.changes, devices: c ? c.n : 0 };
  }

  async function status(user) {
    const c = await db.one('SELECT COUNT(*) n, MAX(last_ok_at) lastOk, MAX(last_fail_at) lastFail FROM push_subs WHERE user_id=?', [user.id]);
    return { devices: c ? c.n : 0, lastOk: (c && c.lastOk) || null, lastFail: (c && c.lastFail) || null };
  }

  /* ---------- الإرسال ----------
     فوري: بنجيب أجهزة المستخدم ونبعت لكل واحد على طول. الإشعار نفسه اتسجل
     بالفعل في جدول notifications، فلو الإرسال فشل المستخدم بيلاقيه جوّه الموقع. */
  async function send(userId, n, opts) {
    if (!userId || !n || !n.title) return { sent: 0, failed: 0 };
    let sent = 0, failed = 0;
    try {
      const subs = await db.q('SELECT * FROM push_subs WHERE user_id=?', [userId]);
      if (!subs.length) return { sent: 0, failed: 0 };
      const payload = { title: String(n.title).slice(0, 200), body: String(n.body || '').slice(0, 400), link: String(n.link || '').slice(0, 255), tag: n.tag || undefined, type: String(n.type || '') };
      const urgency = (opts && opts.urgent) ? 'high' : 'normal';
      for (const s of subs) {
        const r = await deliver(s, payload, urgency);
        if (r.ok) {
          sent++;
          await db.run('UPDATE push_subs SET last_ok_at=?, fail_count=0, last_error=\'\' WHERE id=?', [now(), s.id]);
          continue;
        }
        if (r.gone) { await db.run('DELETE FROM push_subs WHERE id=?', [s.id]); console.log('[إشعارات المتصفح] حذف اشتراك ميت للمستخدم ' + userId + ': ' + r.error); continue; }
        failed++;
        await db.run('UPDATE push_subs SET last_fail_at=?, fail_count=fail_count+1, last_error=? WHERE id=?', [now(), String(r.error).slice(0, 300), s.id]);
        const fc = await db.one('SELECT fail_count FROM push_subs WHERE id=?', [s.id]);
        if (fc && fc.fail_count >= MAX_FAILS) { await db.run('DELETE FROM push_subs WHERE id=?', [s.id]); console.log('[إشعارات المتصفح] حذف اشتراك بيفشل دايمًا بعد ' + fc.fail_count + ' محاولات'); }
        else console.error('[إشعارات المتصفح] فشل الإرسال للمستخدم ' + userId + ':', r.error);
      }
    } catch (e) { console.error('[إشعارات المتصفح] تعذّر الإرسال:', e.message); }
    return { sent, failed };
  }

  /* إشعار تجريبي من صفحة الحساب: يتأكد إن الجهاز فعلًا بيستقبل */
  async function test(user) {
    const subs = await db.q('SELECT id FROM push_subs WHERE user_id=?', [user.id]);
    if (!subs.length) throw new d.HttpError(400, 'مفيش جهاز مشترك على الحساب ده');
    const r = await send(user.id, { title: 'الإشعارات شغالة ✅', body: 'دي تجربة من عالم الشباب — كده هيوصلك تأكيد الحجز وتذكير المباراة.', link: '/notifications', type: 'test' });
    return Object.assign({ ok: r.sent > 0 }, r);
  }

  /* ---------- الصيانة ---------- */
  async function prune() {
    try {
      await db.run('DELETE FROM push_subs WHERE last_fail_at IS NOT NULL AND fail_count>=? AND last_ok_at IS NULL AND created_at<?', [MAX_FAILS, now() - 7 * 86400000]);
    } catch (e) { console.error('[إشعارات المتصفح] التنظيف:', e.message); }
  }

  function start() {
    const pv = setInterval(() => { prune().catch(() => {}); }, 6 * 3600000);
    if (pv.unref) pv.unref();
    return pv;
  }

  return { config, loadKeys, subscribe, unsubscribe, status, send, test, prune, start, encrypt, vapidHeader, MAX_SUBS };
};
