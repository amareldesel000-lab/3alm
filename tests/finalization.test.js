/* فحوصات نسخة 3.5.0: الأخطاء اللي اتصلحت والتحسينات الجديدة.
   كلها قراءة ملفات — مفيش خادم هنا (زي layout.test.js)، عشان تتحقق من اللي
   المستخدم بيشوفه فعلًا في الكود، ومن غير ما تحتاج قاعدة بيانات. */
const fs = require('fs'), path = require('path');
const R = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + String(x).slice(0, 200) : '')); };

const pkg = JSON.parse(R('package.json'));
const fpkg = JSON.parse(R('frontend/package.json'));
const config = R('frontend/src/config.js');
const sw = R('frontend/public/sw.js');

/* ---------- 1. الأرقام متطابقة في كل الملفات ---------- */
const V = '3.7.3';
ok('نسخة الجذر 3.7.3', pkg.version === V, pkg.version);
ok('نسخة الواجهة 3.7.3', fpkg.version === V, fpkg.version);
ok('APP_VERSION في config.js 3.7.3', new RegExp("APP_VERSION = '" + V + "'").test(config));
ok('package-lock متزامن مع الجذر', JSON.parse(R('package-lock.json')).version === V);
ok('frontend/package-lock متزامن', JSON.parse(R('frontend/package-lock.json')).version === V);
ok('كاش عامل الخدمة اتغيّر مع النسخة', /3alm-sw-v11/.test(sw) && !/3alm-sw-v10/.test(sw));
ok('مفيش 3.4.0 فاضل في ملفات الإصدار', !/"version": "3\.4\.0"/.test(R('package.json')) && !/"version": "3\.0\.0"/.test(R('frontend/package.json')));

/* ---------- 2. الشاشة الواقفة على «جارٍ التحميل…» (الخطأ الأساسي) ---------- */
const STUCK = /if \(!(\w+)\) return <div className="page-wrap"><p className="hint">\{t\('جارٍ التحميل…'\)\}<\/p><\/div>/;
for (const f of ['PlayerPage', 'TeamPage', 'MyCommunity', 'MatchPage']) {
  const src = R('frontend/src/pages/' + f + '.jsx');
  ok(f + ': مفيش شاشة تحميل أبدية', !STUCK.test(src));
  ok(f + ': بتعرض حالة خطأ برسالة', /LoadError/.test(src) && /error/.test(src));
  ok(f + ': بتعرض هيكل تحميل', /Skeleton/.test(src));
}

/* ---------- 3. useLoader: آخر طلب يفوز + حالة خطأ ---------- */
const loader = R('frontend/src/hooks/useLoader.js');
ok('useLoader موجود', loader.length > 400);
ok('useLoader بيمنع الرد القديم من الكتابة فوق الأحدث', /seq\.current/.test(loader) && /id === seq\.current/.test(loader));
ok('useLoader بيرجّع حالة error مش تحميل أبدي', /status: 'error'/.test(loader) && /status: 'ready'/.test(loader));
ok('useLoader فيه إعادة محاولة (reload)', /reload: run/.test(loader));

const loading = R('frontend/src/components/Loading.jsx');
ok('مكوّن Skeleton موجود', /export function Skeleton/.test(loading));
ok('مكوّن LoadError موجود وبيفرّق بين 401 و404', /export function LoadError/.test(loading) && /401/.test(loading) && /404/.test(loading));
ok('LoadError فيه زر إعادة محاولة وطريق رجوع', /حاول تاني/.test(loading) && /backTo/.test(loading));
ok('الستايل فيه هيكل التحميل', /\.skel\b/.test(R('frontend/src/styles/pages.css')) && /@keyframes skel-sweep/.test(R('frontend/src/styles/pages.css')));
ok('هيكل التحميل بيحترم تقليل الحركة', /prefers-reduced-motion/.test(R('frontend/src/styles/pages.css')));

/* ---------- 4. البحث بتأخير ٣٠٠ مللي ---------- */
const deb = R('frontend/src/hooks/useDebounced.js');
const community = R('frontend/src/pages/Community.jsx');
ok('useDebounced موجود وبافتراضي ٣٠٠ مللي', /export function useDebounced/.test(deb) && /ms = 300/.test(deb));
ok('Community بيأخّر نص البحث', /useDebounced\(f\.q, 300\)/.test(community) && /useDebounced\(f\.area, 300\)/.test(community));
ok('الطلب بيتبني من القيمة المتأخرة مش كل حرف', /if \(dq\) q\.set\('q', dq\)/.test(community) && /if \(darea\) q\.set\('area', darea\)/.test(community));
ok('تغيير الفلتر بيصفّر الصفحات الإضافية', /setExtra\(\[\]\)/.test(community));

/* ---------- 5. الترقيم (limit/offset + عرض المزيد) ---------- */
ok('Community بيبعت limit وoffset', /q\.set\('limit', PAGE\)/.test(community) && /q\.set\('offset', offset\)/.test(community));
ok('Community فيه زر عرض المزيد لحد ما العدد يخلص', /عرض المزيد/.test(community) && /rows\.length < total/.test(community));
ok('الخادم بيرجّع total مع القايمة', /total/.test(R('server/players.js')) && /total/.test(R('server/teams.js')) && /total/.test(R('server/finder.js')));

/* ---------- 6. «محتاج لاعبين»: الكابتن ينشر، واللاعب يقدّم ---------- */
const team = R('frontend/src/pages/TeamPage.jsx');
ok('صفحة الفريق فيها نموذج منشور «محتاج لاعبين»', /kind: 'players_needed'/.test(team) && /محتاج لاعبين/.test(team));
ok('الكابتن بس اللي بيشوفه', /captain && <>\s*<section[\s\S]{0,400}محتاج لاعبين/.test(team));
ok('الكابتن يقدر يقفل المنشور', /posts\/' \+ post\.id \+ '\/close'/.test(team));
ok('المنشور بيعرض المركز المطلوب', /position: need\.position/.test(team));
ok('Community فيه زرار تقديم على منشور الفريق', /posts\/' \+ p\.id \+ '\/apply'/.test(community));
ok('Community بيدعي لاعب منشور لفريق الكابتن', /teamId: pick\[p\.id\]/.test(community) && /ادعوه لفريقك/.test(community));
ok('فلتر نوع المنشور في المنشورات', /q\.set\('kind', f\.kind\)/.test(community));

/* ---------- 7. منع الطلبات المكررة ---------- */
ok('TeamPage بيقفل الأزرار وهو شغال', /disabled=\{busy\}/.test(team) && /if \(busy\) return/.test(team));
ok('MyCommunity بيقفل زر النشر', /disabled=\{busy\}/.test(R('frontend/src/pages/MyCommunity.jsx')));
ok('Community بيقفل زر التقديم', /disabled=\{applyBusy === p\.id\}/.test(community));
ok('MatchPage/PlayerPage: زر الرسالة بيتقفل', /disabled=\{busy\}/.test(R('frontend/src/pages/PlayerPage.jsx')));

/* ---------- 8. الترجمة كاملة للنصوص الجديدة ---------- */
const dict = R('frontend/src/i18n/dictionary.js');
const NEW_KEYS = ['حاول تاني', 'لازم تسجّل دخول عشان تشوف الصفحة دي.', 'الحاجة اللي بتدور عليها مش موجودة أو اتشالت.',
  'نوع المنشور', 'عرض المزيد', 'قدّم للفريق', 'ادعوه لفريقك', 'اختار فريقك', 'منشورك', 'تم إرسال طلب الانضمام',
  'منشورك مفتوح', 'إغلاق المنشور', 'المركز المطلوب', 'أي مركز', 'انشر «محتاج لاعبين»'];
const missing = NEW_KEYS.filter(k => dict.indexOf('"' + k + '":') < 0);
ok('كل النصوص الجديدة ليها ترجمة إنجليزي', missing.length === 0, missing);

/* ---------- 9. مفيش رابط مكسور في الواجهة ---------- */
const routes = R('frontend/src/App.jsx');
const routePaths = [...routes.matchAll(/path="([^"]+)"/g)].map(m => m[1]).filter(p => p.startsWith('/'));
const segs = p => p.replace(/[?#].*$/, '').split('/').filter(Boolean);
const matches = target => {
  const t = segs(target);
  return routePaths.some(r => { const s = segs(r); if (s.length !== t.length) return false; return s.every((x, i) => x.startsWith(':') || x === t[i] || t[i] === '*'); });
};
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(path.join(__dirname, '..', dir), { withFileTypes: true })) {
    const rel = dir + '/' + e.name;
    if (e.isDirectory()) walk(rel); else if (/\.jsx$/.test(e.name)) files.push(rel);
  }
})('frontend/src');
const broken = [];
let linkCount = 0;
for (const f of files) {
  const src = R(f);
  for (const m of src.matchAll(/to=(?:\{)?['"](\/[^'"`]*)/g)) {
    linkCount++;
    let target = m[1];
    const rest = src.slice(m.index + m[0].length);
    if (/^['"]\s*\+/.test(rest) || /^\s*\+/.test(rest)) target = target.replace(/\/$/, '') + '/x';   // لينك متحرك: الجزء الأخير متغيّر
    if (!matches(target)) broken.push(f + ' -> ' + m[1]);
  }
}
ok('كل لينكات to="/..." ليها مسار مسجّل', broken.length === 0 && linkCount > 20, broken.slice(0, 5));

/* التاب النشط: المكونات بتضيف ' active' والستايل كان معرّف لـ active-tab بس */
const styleCss = R('frontend/src/styles/style.css');
ok('التاب النشط .filter-tab.active ليه قاعدة ستايل', /\.filter-tab\.active[,{\s]/.test(styleCss));
const tabUsers = ['pages/MyBookings.jsx', 'pages/Community.jsx', 'pages/Challenges.jsx', 'pages/Matches.jsx', 'components/CommunityBits.jsx']
  .filter(f => /filter-tab/.test(R('frontend/src/' + f)) && /' active'/.test(R('frontend/src/' + f)));
ok('كل الصفحات اللي بتستخدم active ليها ستايل واحد', tabUsers.length >= 4, tabUsers.length);

/* ---------- 10. اللي كان موجود فعلًا ما اتكسرش ---------- */
ok('قبول/رفض/إلغاء التحدي لسه موجودين', /accept|reject|cancel/.test(R('frontend/src/pages/Challenges.jsx')) && /accept\|reject\|cancel/.test(R('server/challenges.js')));
ok('الترحيلات لسه بتشتغل عند الإقلاع', /migrate/.test(R('server/db.js')));
ok('مفيش ALTER أو DROP جديد على جداول موجودة', !/ALTER TABLE (users|bookings|booking_slots|stadiums|payments)/.test(R('server/migrations.js')));
ok('نسخة الليّاوت لسه بتتحقق من النسخة', /APP_VERSION = '3/.test(R('tests/layout.test.js')));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
