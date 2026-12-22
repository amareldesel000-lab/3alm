/* عامل الخدمة (Service Worker) — بيخلي الموقع يتثبت كأبليكيشن على الموبايل، وبيستقبل إشعارات المتصفح.
   سياسة التخزين: مفيش تخزين لكود الموقع ولا للصفحات، كل طلب بيروح للسيرفر،
   فأي نشر جديد بيوصل للمستخدم فورًا ومافيش صفحات قديمة عالقة.
   نفس العامل ده بيخدم الموقع في التاب العادي والموقع المتثبت على الشاشة الرئيسية،
   فالاشتراك والإشعارات شغالين في الحالتين. */
const VERSION = '3alm-sw-v10';

/* التثبيت: مفيش تفعيل تلقائي. النسخة الجديدة بتستنى لحد ما الصفحة تعرض
   شريط "فيه تحديث جديد" والمستخدم يدوس "تحديث" — عشان محدش يتقطع في نص حجز.
   لو مفيش صفحة مفتوحة، المتصفح بيفعّل النسخة الجديدة لوحده عادي. */
/* صفحة الأوفلاين: الصفحة الوحيدة اللي بتتخزّن. صغيرة، مالهاش أي طلب خارجي،
   وبتتعرض بدل خطأ المتصفح لما الشبكة تقطع. باقي الموقع كله لسه من غير كاش. */
const OFFLINE_URL = '/offline';
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    try { const c = await caches.open(VERSION); await c.add(new Request(OFFLINE_URL, { cache: 'no-store' })); } catch (e) { /* أول تثبيت بدون نت: نكمل */ }
    /* بنستنى رسالة SKIP_WAITING من شريط التحديث */ 
  })());
});

self.addEventListener('message', event => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // نمسح أي كاش قديم من نسخة سابقة، ونحتفظ بكاش النسخة الحالية (صفحة الأوفلاين)
    try { const keys = await caches.keys(); await Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))); } catch (e) {}
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;                       // POST/PUT بيعدي عادي للسيرفر
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;        // أي حاجة من موقع تاني (الخطوط) بتعدي زي ما هي
  if (url.pathname.startsWith('/api/')) return;           // بيانات الـAPI دايمًا طازة من السيرفر
  /* صفحة منيو المطعم صفحة مستقلة تمامًا (ملف واحد بدون طلبات): عامل الخدمة مايتدخلش فيها
     لا أونلاين ولا أوفلاين، فالطلب بيروح للشبكة زي أي طلب عادي. */
  if (url.pathname === '/menu' || url.pathname.startsWith('/menu/')) return;

  // التنقل بين الصفحات: نحاول الشبكة الأول؛ لو مفيش نت نعرض صفحة بسيطة بدل خطأ المتصفح
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try { return await fetch(req, { cache: 'no-store' }); }
      catch (e) {
        /* مفيش نت: صفحة الأوفلاين المخزّنة، ولو مش موجودة رد بسيط بديل */
        try {
          const c = await caches.open(VERSION);
          const hit = await c.match(OFFLINE_URL);
          if (hit) return hit;
        } catch (e2) { /* لا شيء */ }
        return new Response('<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>عالم الشباب</title></head><body style="margin:0;background:#080d0b;color:#edfff4;font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center;padding:24px"><div><h1 style="color:#00e676;font-size:20px">مفيش اتصال بالإنترنت</h1><p>اتأكد من الشبكة وجرب تاني.</p></div></body></html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
    })());
    return;
  }
  // أي ملف تاني (JS/CSS/صور): من الشبكة على طول، بدون كاش
  event.respondWith(fetch(req, { cache: 'no-store' }));
});

/* ---------- إشعارات المتصفح (Web Push) ----------
   الرسالة بتوصل من السيرفر مشفّرة (aes128gcm) والمتصفح بيفكّها قبل ما يوصلها هنا.
   المحتوى نفسه هو نفس نص الإشعار الموجود جوّه الموقع: title و body و link. */
self.addEventListener('push', event => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { try { d = { body: event.data.text() }; } catch (e2) { d = {}; } }
  const title = d.title || 'عالم الشباب';
  const opts = {
    body: d.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/favicon-32.png',
    dir: 'rtl',
    lang: 'ar',
    vibrate: [80, 40, 80],
    data: { url: d.link || '/', type: d.type || '' }
  };
  if (d.tag) opts.tag = String(d.tag).slice(0, 60);   // نفس المرجع = إشعار واحد بدل تكرار
  event.waitUntil((async () => {
    await self.registration.showNotification(title, opts);
    /* لو فيه صفحة مفتوحة: نخليها تحدّث عدّاد الإشعارات من غير ما نعمل لها تحديث */
    try {
      const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      list.forEach(c => { try { c.postMessage({ type: 'PUSH', data: { title, link: d.link || '/', type: d.type || '' } }); } catch (e) {} });
    } catch (e) { /* لا شيء */ }
  })());
});

/* الضغط على الإشعار: نفتح الصفحة المطلوبة.
   - لو التطبيق مفتوح (تاب أو متثبت): نوجّه نفس النافذة ونركّز عليها، فالمتثبت بيفضل جوه التطبيق.
   - لو مقفول: openWindow بيفتحه؛ وللموقع المتثبت المتصفح بيفتحه في التطبيق نفسه لأنه داخل نطاقه. */
async function openNotification(data) {
  let url;
  try { url = new URL((data && data.url) || '/', self.location.origin).href; } catch (e) { url = self.location.origin + '/'; }
  const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const c of list) {
    if (new URL(c.url).origin !== self.location.origin) continue;
    try { if (c.url !== url && typeof c.navigate === 'function') await c.navigate(url); }
    catch (e) { continue; }                    // النافذة دي مش قابلة للتوجيه: نجرّب اللي بعدها
    try { await c.focus(); } catch (e) {}      // التركيز ممكن يفشل (نافذة مش في المقدمة) — التوجيه تم خلاص
    return url;
  }
  if (self.clients.openWindow) { await self.clients.openWindow(url); return url; }
  return '';
}

self.addEventListener('notificationclick', event => {
  const n = event.notification;
  try { n.close(); } catch (e) {}
  event.waitUntil(openNotification((n && n.data) || {}));
});
