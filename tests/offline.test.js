/* المرحلة 10: صفحة الأوفلاين في PWA.
   يثبت: المسار /offline بيرجّع صفحة عربية/إنجليزية بدون أي طلب خارجي، وعامل الخدمة
   بيخزّنها وقت التثبيت وبيعرضها لما الشبكة تقطع، من غير ما يلمس /menu أو الـAPI.
   التشغيل: node --no-warnings tests/offline.test.js */
const fs = require('fs'), path = require('path');
const { ok, summary, boot } = require('./community-helpers');
const R = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

(async () => {
  const env = await boot();
  const get = async (p, headers) => { const r = await fetch('http://localhost:' + env.port + p, { headers: headers || {} }); return { status: r.status, type: r.headers.get('content-type') || '', csp: r.headers.get('content-security-policy') || '', html: await r.text() }; };
  try {
    /* ---------- 1) الصفحة نفسها ---------- */
    const ar = await get('/offline');
    ok('مسار /offline بيرجّع 200', ar.status === 200 && /text\/html/.test(ar.type), ar.status);
    ok('الصفحة عربية RTL افتراضيًا', /<html lang="ar" dir="rtl">/.test(ar.html) && /مفيش اتصال بالإنترنت/.test(ar.html));
    ok('فيها زر رجوع للرئيسية', /href="\/"/.test(ar.html));
    ok('مفيش أي طلب خارجي في الصفحة', !/https?:\/\//.test(ar.html), (ar.html.match(/https?:\/\/[^"' ]+/g) || []).slice(0, 3));
    ok('الصفحة صغيرة (أقل من 4 كيلوبايت)', Buffer.byteLength(ar.html) < 4096, Buffer.byteLength(ar.html));
    ok('سياسة الأمان مطبقة عليها', /default-src 'self'/.test(ar.csp));

    const en = await get('/offline?lang=en');
    ok('النسخة الإنجليزية', /<html lang="en" dir="ltr">/.test(en.html) && /You are offline/.test(en.html));
    const auto = await get('/offline', { 'accept-language': 'en-US,en;q=0.9' });
    ok('بتتبع لغة المتصفح', /lang="en"/.test(auto.html), auto.html.slice(0, 80));
    const arAuto = await get('/offline', { 'accept-language': 'ar-EG,ar;q=0.9' });
    ok('عربي لما المتصفح عربي', /lang="ar"/.test(arAuto.html));

    /* ---------- 2) الصفحات العادية لسه شغالة ---------- */
    const home = await get('/stadiums');
    ok('صفحة الملاعب لسه شغالة', home.status === 200 && /text\/html/.test(home.type), home.status);
    ok('مسار غير معروف لسه صفحة الموقع', (await get('/offline-ish')).status === 200);

    /* ---------- 3) عامل الخدمة ---------- */
    const sw = R('frontend/public/sw.js');
    ok('عامل الخدمة بيستخدم /offline', /OFFLINE_URL\s*=\s*'\/offline'/.test(sw));
    ok('التخزين وقت التثبيت', /addEventListener\('install'[\s\S]{0,400}c\.add\(new Request\(OFFLINE_URL/.test(sw));
    ok('التنقل بيقع على الصفحة المخزّنة', /navigate'[\s\S]{0,700}caches\.open\(VERSION\)[\s\S]{0,200}c\.match\(OFFLINE_URL\)/.test(sw));
    ok('نسخة العامل اتغيرت', /VERSION = '3alm-sw-v10'/.test(sw));
    ok('حماية /menu موجودة زي ما هي', /pathname === '\/menu'/.test(sw) && /startsWith\('\/menu\/'\)/.test(sw));
    ok('الـAPI لسه بدون كاش', /startsWith\('\/api\/'\)\) return/.test(sw));
    ok('النسخة القديمة من الكاش بتتمسح', /filter\(k => k !== VERSION\)/.test(sw));
    ok('مفيش تخزين لصفحات الموقع', !/cache\.put\(req/.test(sw) && !/caches\.match\(req/.test(sw));

    /* ---------- 4) ربط الصفحة بالمانيفست ---------- */
    const html = R('frontend/index.html');
    ok('المانيفست مربوط', /rel="manifest"/.test(html));
    ok('لون الثيم موجود', /theme-color/.test(html));
  } catch (e) { console.error('FAIL خطأ غير متوقع:', e && e.stack); process.exitCode = 1; }
  finally { await env.stop(); }
  summary();
})();
