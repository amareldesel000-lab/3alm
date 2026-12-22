# 3.5.0 — التصفية النهائية / Finalization

**التاريخ:** 20 ديسمبر 2026 — **النسخة:** 3.5.0 (من 3.4.0)
**الاختبارات:** 1434 فحصًا، صفر فشل (1380 كانوا موجودين + 54 جداد).

## 1. أخطاء اتصلحت، وسببها

| # | الخطأ | السبب في الكود | الإصلاح |
|---|---|---|---|
| 1 | تحميل لا ينتهي في صفحة اللاعب وصفحة الفريق (وكذلك «ملفي وفريقي» وصفحة المباراة) | كل صفحة كانت `if (!data) return «جارٍ التحميل…»`، والخطأ كان بيتحوّل لـtoast بس والبيانات تفضل `null`. فأي فشل — جلسة انتهت (401)، لاعب محذوف أو مخفي أو فريق مؤرشف (404)، أو الشبكة قطعت — بيسيب السطر واقف للأبد. اتأكدت من الخادم: `/api/community/players/:id` بيرجّع 401 لغير المسجّل و404 لملف مش موجود، و`/api/community/teams/:id` بيرجّع 404 لفريق مش موجود. | `hooks/useLoader.js` (loading/ready/error + آخر طلب يفوز + إعادة محاولة) + `components/Loading.jsx` (`Skeleton` و`LoadError` برسالة حسب 401/403/404 وزرار «حاول تاني» وطريق رجوع). |
| 2 | التاب النشط مش ظاهر في أي شاشة | المكونات بتضيف `class="active"` والستايل في `style.css` معرّف لـ`.filter-tab.active-tab` بس. المتأثر: تبويبات «حجوزاتي»، تبويبات المجتمع (لاعبون/فرق/منشورات)، وارد/صادر التحديات، فلاتر المباريات، وأزرار أيام التفرغ في ملف اللاعب (كانت كلها مش ملوّنة). | قاعدة واحدة `.filter-tab.active` مع `active-tab`. اتأكدت بلقطة شاشة قبل وبعد. |
| 3 | أرقام النسخة متضاربة | `package.json` 3.4.0، `frontend/package.json` 3.0.0، `config.js` 3.4.0، وكاش عامل الخدمة `v5`. | كله بقى 3.5.0 والكاش `v6`، وفيه فحص بيتأكد من التطابق (`tests/finalization.test.js`). |
| 4 | بحث المجتمع بيبعت طلب لكل حرف، وممكن نتيجة قديمة تكتب فوق أحدث | `Community.jsx` كان بيبني الطلب من حالة الإدخال مباشرة في `useEffect`، من غير تأخير ومن غير ترتيب للردود. | `useDebounced` بـ300 مللي على النص والمنطقة، و`useLoader` بيرمي الردود القديمة (آخر طلب يفوز). |

## 2. اللي اتضاف

- **منشور «محتاج لاعبين»:** الكابتن ينشره من صفحة فريقه (مركز + ملاحظة)، ويشوف منشوره المفتوح ويقفله. الخادم كان بيقبل النوع ده من الأول ومكانش فيه شاشة تنشره.
- **التقديم على المنشورات:** لاعب يقدّم على منشور فريق («قدّم للفريق»)، وكابتن يدعي لاعب منشور لفريقه («ادعوه لفريقك» بعد اختيار الفريق). المسار `/api/community/posts/:id/apply` كان موجود من غير أي زر بيوصله.
- **فلتر نوع المنشور** في تبويب المنشورات (بدور على فريق / محتاج لاعبين).
- **ترقيم «عرض المزيد»** في المجتمع: `limit`/`offset` مع `total` من الخادم، بدل أول 20 نتيجة بس.
- **هياكل تحميل (skeleton)** وحالات خطأ في: صفحة اللاعب، صفحة الفريق، ملفي وفريقي، صفحة المباراة، التحديات، المباريات، والمجتمع.
- **منع الطلبات المكررة:** الأزرار بتتقفل وهي شغالة (صفحة الفريق، ملفي، التقديم على منشور، رسالة اللاعب).
- **20 نص إنجليزي جديد** للنصوص الجديدة، وترجمة أنظف لزرار «شوفه في المنشورات».

## 3. حاجات في قائمته كانت موجودة بالفعل

- منع الحجز المزدوج (`booking_slots` مفتاح أساسي) — موجود ومختبر.
- QR للتأكيد عند الحضور — موجود.
- الإلغاء والاسترداد وطلبات الإلغاء وخصم المبلغ — موجودة ومختبرة.
- **المعاملات:** قبول التحدي معاملة واحدة `FOR UPDATE` + قيود فريدة على المواعيد؛ مفيش حاجة اتضافت.
- التحقق من المدخلات ورسائل الخطأ على كل مسار في المجتمع.
- الترقيم في لوحة الأدمن ولوحة صاحب الملعب (`pagination.test.js`).
- الوضع النهاري/الليلي، الريسبونسيف، PWA، الإشعارات، الحظر والبلاغات، التقييمات، إحصائيات صاحب الملعب.
- **كل اللينكات الداخلية:** فحص آلي لكل `to="/..."` في المشروع — مفيش رابط مكسور.
- العربي والإنجليزي كاملين للشاشات الموجودة (والجديد اتضافت له ترجمة).

## 4. اللي مقدرتش أتحقق منه

1. `tests/mysql-storage.js` سكربت فحص يدوي، بيفترض خادم شغال على 3115 وقاعدة على 3307 — بيفشل بنفس السبب قبل أي شغل مني، ومش جزء من الـ1434. يعني `npm run test:all` بيقف عنده في الآخر؛ شغّلت باقي السويتات ملف ملف.
2. المتصفح: لقطات من Chrome headless بمقاسات 390×844 و1280×900 (نهاري وليلي، عربي وإنجليزي) — مش جهاز حقيقي. تجربة اللمس على آيفون/أندرويد لسه محتاجة تليفون.
3. النشر على Railway: هو اللي بيعمله.

---

## English

3.5.0 fixes four real bugs and closes two genuine gaps. The infinite loading was a state bug, not a network one: every community page rendered a loading line whenever its data was null and only toasted the error, so a 401, a 404 or a dropped connection left the spinner forever. A shared `useLoader` hook plus `Skeleton`/`LoadError` components now give loading, ready and error states with retry. The active-tab styling was defined for `.active-tab` while every component emits `.active`, so no tab was ever highlighted anywhere; one CSS rule fixes it. Version numbers were split across three files and now all read 3.5.0 (cache `v6`). Search now waits 300 ms and stale responses are discarded.

New: captains can post "players needed" from the team page and close it; players can apply to a post and captains can invite a posted player to their team (the endpoint existed with no UI); a post-type filter; "show more" pagination; skeletons and error states on seven screens; buttons lock while a request is in flight; 20 new English strings.

Already in place and left alone: double-booking prevention, QR check-in, cancellation and refund flows, transactional challenge acceptance with row locks and unique slot constraints, input validation, admin/owner pagination, dark and light mode, responsive layout, PWA, notifications, blocking and reports, ratings, owner statistics, and every internal link (checked automatically).

Not verified here: `tests/mysql-storage.js` is a manual script that expects a server on port 3115 and a database on 3307 (it failed the same way before this round); screenshots come from headless Chrome at 390×844 and 1280×900, not a physical phone; deployment is his.
