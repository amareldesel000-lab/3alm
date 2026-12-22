/* فحوصات بنية الليّاوت والريسبونسيف: نتأكد من القواعد اللي بتخلي كل الصفحات تتظبط على أي مقاس.
   مفيش خادم هنا — بنقرأ الملفات نفسها. */
const fs = require('fs'), path = require('path');
const R = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + x : '')); };

const html = R('frontend/index.html');
const mainJsx = R('frontend/src/main.jsx');
const mobile = R('frontend/src/styles/mobile.css');
const pages = R('frontend/src/styles/pages.css');
const style = R('frontend/src/styles/style.css');
const all = [mobile, pages, style].join('\n');

ok('viewport meta موجود وبعرض الجهاز', /<meta[^>]+name=["']viewport["'][^>]+width=device-width/.test(html));
ok('الصفحة RTL وبالعربي', /dir=["']rtl["']/.test(html) && /lang=["']ar["']/.test(html));
ok('ملف الهاتف محمّل آخر ملف', mainJsx.lastIndexOf('mobile.css') > mainJsx.lastIndexOf('pages.css') && mainJsx.lastIndexOf('mobile.css') > mainJsx.lastIndexOf('style.css'));
ok('body عليه padding-bottom لمساحة الشريط السفلي', /body\s*\{[^}]*padding-bottom:\s*calc\(8[0-9]px/.test(mobile));
ok('الشريط السفلي ارتفاعه 48px على الأقل', /\.bottom-nav-item\s*\{[^}]*min-height:\s*48px/.test(mobile));
ok('أهداف اللمس 44px للأزرار الأيقونية', /\.icon-btn\s*\{[^}]*min-height:\s*44px/.test(mobile));
ok('الجداول بتتحول بطاقات على الهاتف', /\.table-wrap thead\s*\{\s*display:\s*none/.test(mobile) && /\.table-wrap tbody tr\s*\{/.test(mobile));
ok('كل خلية جدول ليها data-label في التنسيق', /td::before\s*\{\s*content:\s*attr\(data-label\)/.test(mobile));
ok('الجدول بيسكرول جوه نفسه على الشاشات الواسعة', /\.table-wrap\s*\{\s*overflow-x:\s*auto/.test(pages));
ok('الجدول ليه حد أدنى للعرض قبل ما يصغر', /\.table-wrap table\s*\{\s*min-width:\s*640px/.test(pages));
ok('شرائح الحالة ما تتكسرش سطرين', /\.status,\s*\.badge,\s*\.btn-small[^{]*\{[^}]*white-space:\s*nowrap/.test(mobile));
ok('الحوار ما يطلعش أطول من الشاشة', /\.modal\s*\{[^}]*max-height:\s*calc\(100dvh/.test(mobile));
ok('عناصر الشبكة مسموح لها تصغر (min-width:0)', /\.cards-3 > \*[^{]*\{[^}]*min-width:\s*0/.test(mobile));
ok('إحصائيات الرئيسية مضبوطة على الهواتف الصغيرة', /\.stat-item\s*\{[^}]*padding:\s*14px 6px/.test(mobile));
ok('بطاقات الأرقام اتنين في الصف على الهاتف', /\.admin-grid\s*\{\s*grid-template-columns:\s*1fr 1fr/.test(mobile));
ok('مفيش min-width ثابت أكبر من 480px على حاوية عامة', !/\.(page-wrap|card|panel|section|container)\b[^{]*\{[^}]*min-width:\s*(\d{3,})px/.test(all));
ok('مفيش عرض ثابت بالبكسل على الحاويات الأساسية', !/\.(page-wrap|card|panel)\b[^{]*\{[^}]*(?<!max-)(?<!min-)width:\s*\d{3,}px/.test(all));
ok('body عليه overflow-x: hidden كشبكة أمان', /body\s*\{[^}]*overflow-x:\s*hidden/.test(style));

const admin = R('frontend/src/pages/Admin.jsx'), myb = R('frontend/src/pages/MyBookings.jsx'), own = R('frontend/src/pages/OwnerDashboard.jsx');
ok('جداول الأدمن فيها data-label', (admin.match(/data-label/g) || []).length >= 2);
ok('جدول حجوزاتي فيه data-label', (myb.match(/data-label/g) || []).length >= 6);
ok('جداول لوحة صاحب الملعب فيها data-label', (own.match(/data-label/g) || []).length >= 6);

const routes = R('frontend/src/App.jsx');
ok('صفحة 404 موجودة', /path="\*"/.test(routes));
ok('مسار الإشعارات والرسائل مسجلين', /path="\/notifications"/.test(routes) && /path="\/messages"/.test(routes));

/* مجتمع الكورة: كل مسار موجود ومحمي بحساب لاعب */
const COMMUNITY_ROUTES = ['/community', '/community/me', '/community/players/:id', '/community/teams/:id', '/community/challenges', '/community/matches', '/community/matches/:id', '/community/messages'];
ok('كل مسارات المجتمع مسجلة', COMMUNITY_ROUTES.every(r => routes.includes('path="' + r + '"')), COMMUNITY_ROUTES.filter(r => !routes.includes('path="' + r + '"')));
const layout = R('frontend/src/layouts/MainLayout.jsx');
const gated = ['/community', '/community/me', '/community/challenges', '/community/matches', '/community/messages'];
ok('مسارات المجتمع محمية بحساب لاعب', gated.every(r => new RegExp("'" + r + "': 'user'").test(layout)), gated.filter(r => !new RegExp("'" + r + "': 'user'").test(layout)));
ok('المجتمع في القائمة الجانبية', /navBadge\('\/community\/messages'/.test(layout));
ok('عنوان صفحة المجتمع', /'\/community': 'مجتمع الكورة'/.test(layout));
ok('صفحات المجتمع بلا فهرسة', ['Community', 'MyCommunity', 'TeamPage', 'PlayerPage', 'Challenges', 'Matches', 'MatchPage', 'CommunityMessages']
  .every(f => /robots="noindex,nofollow"/.test(R('frontend/src/pages/' + f + '.jsx'))));
ok('رقم النسخة اترفع', /APP_VERSION = '3\.7\.2'/.test(R('frontend/src/config.js')));

/* مفيش مسافة أفقية زايدة في ملفات الستايل على الموبايل: ممنوع width ثابت أكبر من 360px */
const fixed = [...all.matchAll(/(?<!max-)(?<!min-)(?<![-\w])width:\s*(\d{3,})px/g)].map(m => +m[1]).filter(n => n > 360);
const ALLOWED = [520, 640];   // 520 رسمة الملعب في الهيرو، 640 الحد الأدنى لجدول بيتسكرول جوه نفسه
ok('مفيش عروض ثابتة أكبر من 360px غير المسموح', fixed.filter(n => !ALLOWED.includes(n)).length === 0, JSON.stringify(fixed));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
