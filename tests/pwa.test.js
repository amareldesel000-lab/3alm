/* فحوصات تثبيت الموقع كأبليكيشن (PWA): المانيفست والأيقونات وعامل الخدمة وربطهم في البناء.
   مفيش خادم هنا — بنقرأ الملفات ونتأكد إن كل حاجة موجودة ومظبوطة. */
const fs = require('fs'), path = require('path');
const R = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + x : '')); };

const html = R('frontend/index.html');
const mainJsx = R('frontend/src/main.jsx');
const sw = R('frontend/public/sw.js');
const server = R('server/server.js');
const manifestRaw = R('frontend/public/manifest.webmanifest');
let man = null; try { man = JSON.parse(manifestRaw); } catch (e) {}
const pngSize = f => { const b = fs.readFileSync(path.join(__dirname, '..', 'frontend/public', f)); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; };

ok('ملف المانيفست JSON صحيح', !!man);
ok('المانيفست فيه اسم كامل واسم مختصر', !!man && man.name.length > 3 && !!man.short_name);
ok('اللغة عربي والاتجاه RTL', !!man && man.lang === 'ar' && man.dir === 'rtl');
ok('display = standalone (يفتح full screen)', !!man && man.display === 'standalone');
ok('start_url و scope على الجذر', !!man && man.start_url === '/' && man.scope === '/');
ok('ألوان المانيفست مطابقة للتصميم', !!man && man.background_color === '#080d0b' && man.theme_color === '#080d0b');

const icons = (man && man.icons) || [];
const sizes = icons.map(i => i.sizes);
ok('فيه أيقونة 192 وفيه 512', sizes.includes('192x192') && sizes.includes('512x512'), JSON.stringify(sizes));
ok('فيه أيقونة maskable لأندرويد', icons.some(i => (i.purpose || '').includes('maskable')));
ok('كل أيقونة في المانيفست موجودة بالحجم الصح', icons.every(i => {
  try { const s = pngSize(i.src.replace(/^\//, '')); return s.w === +i.sizes.split('x')[0] && s.h === +i.sizes.split('x')[1]; } catch (e) { return false; }
}));
ok('أيقونة آيفون 180 موجودة', (() => { try { const s = pngSize('icons/apple-touch-icon-180.png'); return s.w === 180 && s.h === 180; } catch (e) { return false; } })());

ok('الصفحة مربوطة بالمانيفست', /<link[^>]+rel=["']manifest["'][^>]+href=["']\/manifest\.webmanifest["']/.test(html));
ok('الصفحة فيها theme-color', /<meta[^>]+name=["']theme-color["'][^>]+content=["']#080d0b["']/.test(html));
ok('الصفحة فيها apple-touch-icon', /<link[^>]+rel=["']apple-touch-icon["']/.test(html));
ok('الصفحة فيها apple-mobile-web-app-capable', /name=["']apple-mobile-web-app-capable["'][^>]+content=["']yes["']/.test(html));
ok('الصفحة فيها وصف للجوجل', /<meta[^>]+name=["']description["']/.test(html));

/* الأيقونات الجديدة: صورة المشاركة والمقاس الكبير، ومفيش أي إشارة لملفات الأيقونات القديمة */
ok('صورة المشاركة og:image بتشاور على /icons/og-1200x630.png', /<meta[^>]+property=["']og:image["'][^>]+content=["']\/icons\/og-1200x630\.png["']/.test(html));
ok('صورة المشاركة مقاسها 1200×630 ومحتواها موجود', (() => { try { const s = pngSize('icons/og-1200x630.png'); return s.w === 1200 && s.h === 630; } catch (e) { return false; } })());
ok('أيقونة 1024 موجودة', (() => { try { const s = pngSize('icons/icon-1024.png'); return s.w === 1024 && s.h === 1024; } catch (e) { return false; } })());
ok('مفيش إشارة لملفات الأيقونات القديمة (favicon.ico / favicon-48)', !/favicon\.ico|favicon-48/.test(html) && !/favicon\.ico|favicon-48/.test(manifestRaw) && !/favicon\.ico|favicon-48/.test(R('frontend/src/main.jsx')));
ok('كل الأيقونات اللي في public/icons مذكورة في الصفحة أو المانيفست', ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon-180.png', 'favicon-32.png', 'favicon-16.png', 'icon-1024.png', 'og-1200x630.png'].every(f => (html + manifestRaw).includes('/icons/' + f)));

ok('عامل الخدمة بيسجل من main.jsx', /serviceWorker\.register\(\s*'\/sw\.js'/.test(mainJsx));
ok('التسجيل في نسخة البناء بس', /import\.meta\.env\.PROD/.test(mainJsx));
ok('عامل الخدمة فيه معالج fetch', /addEventListener\(\s*'fetch'/.test(sw));
ok('عامل الخدمة بيعمل skipWaiting و clients.claim', /skipWaiting\(\)/.test(sw) && /clients\.claim\(\)/.test(sw));

/* شريط التحديث: النسخة الجديدة بتستنى، والصفحة هي اللي بتطلب التفعيل، ومفيش تحميل تلقائي */
const bar = R('frontend/src/components/UpdateBar.jsx');
ok('عامل الخدمة ما بيفعّلش نفسه لوحده في install', !/addEventListener\(\s*['"]install['"][\s\S]{0,120}skipWaiting/.test(sw));
ok('عامل الخدمة بيفعّل نفسه لما الصفحة تطلب SKIP_WAITING', /addEventListener\(\s*['"]message['"]/.test(sw) && /SKIP_WAITING/.test(sw) && /skipWaiting\(\)/.test(sw));
ok('شريط التحديث موجود وبيقرأ حالة الانتظار', /reg\.waiting/.test(bar) && /updatefound/.test(bar) && /'installed'/.test(bar));
ok('الشريط بيفحص التحديث لما التطبيق يرجع للمقدمة وبكل فترة', /visibilitychange/.test(bar) && /setInterval\(\s*check/.test(bar) && /reg\.update\(\)/.test(bar));
ok('الشريط بيعمل تحميل مرة واحدة بعد التفعيل', /controllerchange/.test(bar) && /location\.reload\(\)/.test(bar));
ok('الشريط ما بيظهرش لو المتصفح مش داعم', /'serviceWorker' in navigator/.test(bar) && /return null/.test(bar));
ok('نصوص الشريط عربي', /فيه تحديث جديد/.test(bar) && /تحديث/.test(bar));
ok('الشريط متركب في التطبيق كله', /<UpdateBar/.test(R('frontend/src/App.jsx')));
/* التخزين الوحيد المسموح: صفحة الأوفلاين /offline (صفحة صغيرة بدون أي طلب خارجي).
   كود الموقع وصفحاته لسه من غير أي كاش — الشرط ده بيتأكد إن مفيش cache.put لأي طلب ولا addAll. */
ok('مفيش تخزين لكود الموقع (مفيش cache.put ولا addAll)', !/cache\.put|addAll/.test(sw));
ok('التخزين الوحيد هو صفحة الأوفلاين', (sw.match(/caches\.open\(/g) || []).length <= 2 && /OFFLINE_URL = '\/offline'/.test(sw));
ok('طلبات الـAPI بتعدي من غير تدخل', /startsWith\('\/api\/'\)/.test(sw));
ok('عامل الخدمة ما بيتدخلش في /menu', /pathname === '\/menu'/.test(sw) && /startsWith\('\/menu\/'\)/.test(sw));

/* صفحة منيو المطعم المستقلة: ملف واحد بدون أي طلبات خارجية */
const menuHtml = R('frontend/public/menu/index.html');
const menuExt = (menuHtml.match(/https?:\/\/[^"'\s)]+/g) || []).filter(u => !u.startsWith('http://www.w3.org'));
ok('صفحة المنيو موجودة كصفحة واحدة', /<html[^>]+dir="rtl"/.test(menuHtml) && /id="q"/.test(menuHtml) && /id="tabs"/.test(menuHtml));
ok('صفحة المنيو من غير أي طلبات خارجية', menuExt.length === 0, JSON.stringify(menuExt.slice(0, 3)));
ok('صفحة المنيو من غير سكربتات من مواقع تانية أو فورمات', !/<script[^>]+src=/i.test(menuHtml) && !/<form/i.test(menuHtml) && !/eval\(|new Function/.test(menuHtml));
ok('فيه صفحة بديلة لو مفيش نت', /مفيش اتصال بالإنترنت/.test(sw));

ok('السيرفر بيعرف نوع ملف المانيفست', /\.webmanifest['"]?\s*:\s*['"]application\/manifest\+json/.test(server));
ok('السيرفر بيخدم sw.js كجافاسكريبت', /\.js['"]?\s*:\s*['"]text\/javascript/.test(server));

/* كل مسارات الموقع لسه موجودة — التطبيق بيفتح على نفس الصفحات */
const routes = R('frontend/src/App.jsx');
ok('مسار الأدمن لسه موجود', /path="\/admin"/.test(routes));
ok('مسارات الحجز والملاعب موجودة', /path="\/booking"/.test(routes) && /path="\/stadiums"/.test(routes));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
