# خطة تنفيذ: نظام المجتمع والمباريات في 3ALM ELSHABAB
# Implementation Plan: Football Community and Matchmaking for 3ALM ELSHABAB

| | |
|---|---|
| المشروع / Project | 3alm El Shabab (عالم الشباب), version 3.1.0 |
| الأرشيف المرجعي / Reference archive | `3alm-elshabab-push-3.1.0-6e0eddd7.zip` |
| التاريخ / Date | 19 December 2026 |
| نوع العمل / Work type | فحص وخطة فقط. لم يُكتب كود ميزة، ولم يُعدَّل أي ملف في المشروع. / Audit and plan only. No feature code written, no project file modified. |
| طريقة الفحص / Method | قراءة كل وحدات الخادم، ومخطط قاعدة البيانات، وكل المسارات، وواجهة React، ومجموعات الاختبار. / Read every server module, the schema, every route, the React app and the test suites. |

**كل أرقام السطور (مثل `server.js:410`) تشير إلى الملفات داخل الأرشيف المرفق نفسه.**
**All line numbers (e.g. `server.js:410`) refer to files inside the attached archive.**

---

**المحتويات / Contents**

| | |
|---|---|
| 0 | الملخص / Summary |
| 1 | الفحص: المكدس، المصادقة، قاعدة البيانات، الـAPI، الواجهة، الاختبارات، تعارضات الأسماء، الملفات المتأثرة |
| 2 | تصميم قاعدة البيانات: القواعد، آلية الترحيل، 15 جدولاً، العلاقات، منع التكرار |
| 3 | خطة المراحل: 10 مراحل، كل واحدة بملفاتها ومساراتها واختبارها ومعيار قبولها |
| 4 | المخاطر وكيف نتجنبها |
| 5 | قرارات مفتوحة محتاجة كلمة منك |
| 6 | تعريف الإنجاز |
| أ | الـDDL الكامل للمرحلة 1 |
| ب | فهرس الأدلة: كل ادعاء ومكانه في الكود |

---

## 0. الملخص / Summary

**بالعربي**

- المشروع خادم Node.js خام بدون أي إطار (`http.createServer`)، مع `mysql2` وواجهة React/Vite، ويُقدَّم كله من خدمة واحدة على Railway. لا Express، ولا ORM، ولا Supabase.
- كل الجداول تُنشأ عند كل تشغيل داخل `server/db.js` بـ`CREATE TABLE IF NOT EXISTS`، وإضافة الأعمدة بـ`ensureCol`. لا يوجد نظام ترحيل مرقّم اليوم، فهنضيف واحد additive بجانبه من غير ما نلمس القديم.
- المصادقة كوكي `sid` مجزّأة في جدول `sessions`، والصلاحيات تُفحص على الخادم بدالة واحدة `needRole`. مفيش JWT ومفيش صلاحيات في الواجهة.
- البرومبت طلب ١٢ جدول. اثنان منهم موجودان فعلاً بأسماء متعارضة: `messages` (فورم تواصل العملاء) و`notifications` (الإشعارات الذكية). هنعيد استخدام `notifications` زي ما هي، ورسايل المجتمع هتتعمل باسم `conversation_messages` لأن الاسم `messages` محجوز.
- فيه أجزاء جاهزة يُعاد استخدامها بدل تكرارها: `notify.add` و`push.send` للإشعارات، و`chat_threads/chat_messages` كموديل للمحادثات، و`storage.js` للصور، و`pageOf/sqlPage` للترقيم.
- الخطة ١٠ مراحل. المرحلة ١ جداول وترحيلات فقط، والمراحل ٢ إلى ٨ API، والمرحلة ٩ واجهة، والمرحلة ١٠ تحقق نهائي ونشر.
- **لا يوجد أي `ALTER` ولا `DROP` على أي جدول موجود.** جداول `users` و`stadiums` و`bookings` وكل ما يخص الحجز تفضل زي ما هي بالحرف.
- لا يكتب كود المجتمع أي صف في `bookings` أو `booking_slots`. المباراة تفضل منفصلة عن محرك الحجز، والربط اختياري بعمود `matches.booking_id` فقط.

**English**

- The project is a bare Node.js server (`http.createServer`) with `mysql2` and a React/Vite front end, served as one Railway service. No Express, no ORM, no Supabase.
- Tables are created on every boot inside `server/db.js` with `CREATE TABLE IF NOT EXISTS`, and columns are added with `ensureCol`. There is no numbered migration system today, so we add an additive one beside it without touching the old path.
- Auth is a hashed `sid` cookie in the `sessions` table. Authorization is a single server-side helper, `needRole`. No JWT, no client-side permissions.
- The brief asks for 12 tables. Two of those names are already taken: `messages` (the customer contact form) and `notifications` (the smart notification log). We reuse `notifications` unchanged and name community messages `conversation_messages`, because `messages` is not free.
- Several pieces already exist and will be reused rather than duplicated: `notify.add` and `push.send` for notifications, `chat_threads`/`chat_messages` as the messaging model, `storage.js` for images, `pageOf`/`sqlPage` for pagination.
- The plan has 10 phases. Phase 1 is schema and migrations only, phases 2 to 8 are API, phase 9 is UI, phase 10 is final verification and deploy.
- **There is no `ALTER` and no `DROP` on any existing table.** `users`, `stadiums`, `bookings` and everything the booking flow touches stay exactly as they are.
- No community code writes a row into `bookings` or `booking_slots`. A match stays separate from the booking engine, with an optional link through `matches.booking_id` only.

---

## 1. الفحص / Audit

### 1.1 المكدس وتشغيل العملية / Stack and process

**بالعربي**

- `package.json` يطلب Node.js 22 أو أحدث، والاعتماديات الخارجية اثنتان فقط: `mysql2` و`nodemailer`. مفيش إطار ويب ومفيش Socket.io اليوم.
- رأس `server/server.js:1-5` يقولها صريح: خادم بدون أطر خارجية، والمخطط في `server/db.js`، والملفات في `server/storage.js`.
- العملية الواحدة تقدّم الـAPI والواجهة المبنية `frontend/dist` (السطر `server.js:12`) والصفحات القديمة في `public/` لو `SERVE_LEGACY=1`.
- الإقلاع: `bootstrap()` → `db.migrate()` (`server.js:47`) → إنشاء حساب المسؤول إن لزم (`server.js:56`) → بذر الملاعب (`server.js:81`) → `server.listen` → `notify.start()` و`push.start()` (`server.js:1156-1157`).
- `.env` يُقرأ عند الإقلاع (`server.js:10`)، وكل المتغيرات موثّقة في `.env.example`.

**English**

- `package.json` requires Node.js 22+, with exactly two runtime dependencies: `mysql2` and `nodemailer`. No web framework, no Socket.io today.
- The header comment at `server/server.js:1-5` states it: no external frameworks, schema in `server/db.js`, files in `server/storage.js`.
- One process serves the API, the built React app in `frontend/dist` (`server.js:12`), and the legacy pages in `public/` when `SERVE_LEGACY=1`.
- Boot: `bootstrap()` → `db.migrate()` (`server.js:47`) → admin account if missing (`server.js:56`) → stadium seed (`server.js:81`) → `server.listen` → `notify.start()` and `push.start()` (`server.js:1156-1157`).
- `.env` is loaded at boot (`server.js:10`). Every variable is documented in `.env.example`.

### 1.2 تركيب الوحدات / Module wiring

**بالعربي**

كل الوحدات تُبنى بالحقن من `server/server.js`، والترتيب مقصود:

| الترتيب | الوحدة | السطر | بتاخد إيه |
|---|---|---|---|
| 1 | `push` | `server.js:363` | `db, now, HttpError` |
| 2 | `notify` | `server.js:365` | `db, now, mail, cairoNow, wall, appUrl, push` |
| 3 | `chat` | `server.js:366` | `db, now, HttpError, bad, send, readBody, needRole, limited` |
| 4 | `payments` | `server.js:367` | نفس المجموعة + `notify` + `BOOKING_SQL` |
| 5 | `manual` | `server.js:368` | نفس المجموعة + `storage` + `notify` |

`notify` لازم يتعمل قبل `payments` و`manual` لأنهم بيبعتوا إشعارات. أي وحدة جديدة لازم تمشي على نفس النمط: دالة مصنع تستقبل التبعيات كـobject، زي ما `server/chat.js:5-6` بيعمل بالحرف.

**English**

Every module is built by dependency injection from `server/server.js`, and the order matters (table above). `notify` must exist before `payments` and `manual` because both send notifications. New modules follow the same shape: a factory function receiving its dependencies as one object, exactly as `server/chat.js:5-6` does.

### 1.3 المصادقة والجلسات / Auth and sessions

**بالعربي**

- كلمات المرور `scrypt` بملح لكل حساب (`server.js:36-37`)، وفي تجزئة وهمية للرد بزمن ثابت.
- الجلسة: توكن عشوائي 32 بايت بصيغة hex، يُخزَّن مجزّأً SHA-256 في `sessions`، ويُرسَل في كوكي `sid` بـ`HttpOnly; SameSite=Lax` (`server.js:134-138`).
- قراءة المستخدم: join بين `sessions` و`users` بشرط `expires_at > now` و`status='active'` (`server.js:130-133`).
- الصلاحيات: `needRole(user, ...roles)` (`server.js:140`)، والأدوار ثلاثة: `user`, `owner`, `admin` (`db.js:95`). الواجهة تخفي الأزرار، والخادم هو اللي بيرفض فعلاً.
- CSRF: أي طلب غير GET على `/api` (ما عدا webhook الدفع) لازم يكون `Origin` مطابق للـ`Host` (`server.js:410`).
- تحديد المعدل في الذاكرة عبر `limited()` وخريطة `hits` (`server.js:109-117`)، أي أنه لكل عملية، ويتصفّر مع إعادة التشغيل.
- مفيش JWT ومفيش Supabase ومفيش مخزن هوية خارجي. دخول جوجل بيتحقق من التوكن على الخادم في `server/google.js`.

**English**

- Passwords: `scrypt` with a per-user salt (`server.js:36-37`), plus a dummy hash for constant-time rejection.
- Session: a random 32-byte hex token, stored SHA-256 hashed in `sessions`, sent as a `sid` cookie with `HttpOnly; SameSite=Lax` (`server.js:134-138`).
- Session lookup joins `sessions` and `users` requiring `expires_at > now` and `status='active'` (`server.js:130-133`).
- Authorization: `needRole(user, ...roles)` (`server.js:140`) over three roles: `user`, `owner`, `admin` (`db.js:95`). The UI hides buttons; the server is what actually refuses.
- CSRF: every non-GET `/api` request except the Paymob webhook must carry an `Origin` matching `Host` (`server.js:410`).
- Rate limiting is in-process, a `Map` driven by `limited()` (`server.js:109-117`). It resets on restart.
- No JWT, no Supabase, no external identity store. Google sign-in verifies the credential server side in `server/google.js`.

### 1.4 قاعدة البيانات / Database

**بالعربي**

- اتصال واحد من `DATABASE_URL` (`db.js:11-49`)، مع إعادة محاولة للقراءات عند فقد الاتصال (`db.js:54-60`)، ومعاملة جاهزة `db.tx` (`db.js:68-84`).
- المخطط مصفوفة `CREATE TABLE IF NOT EXISTS` (`db.js:89-383`) تُنفَّذ عند كل إقلاع (`db.js:421-423`). الأعمدة الجديدة تُضاف بـ`ensureCol` عبر `information_schema` (`db.js:386-389`).
- `DB_NO_FK=1` يشيل قيود المفاتيح الأجنبية بتعبير نمطي (`db.js:401`) لقواعد TiDB القديمة.
- **مفيش أي عمود مولّد في المشروع كله**، والسبب مكتوب في التعليق `db.js:341-342`: TiDB ما بيدعمهاش. أي حل تصميمي لازم يحترم القيد ده.
- المعرفات: `BIGINT AUTO_INCREMENT` للمستخدمين والجلسات، و`VARCHAR(40)` بمعرّفات مقروءة لباقي الكيانات: الملاعب `s` + hex (`server.js:328`)، الحجوزات `BK-` + hex (`server.js:647`).
- الوقت: `BIGINT` بعدد ميلي ثانية (`now()` في `server.js:31`). مفيش `DATETIME` في المشروع.
- 19 جدول موجود حالياً:

| الجدول | الغرض | السطر |
|---|---|---|
| `users` | الحسابات والأدوار | `db.js:90` |
| `sessions` | الجلسات المجزّأة | `db.js:103` |
| `owner_codes` | أكواد تفعيل أصحاب الملاعب | `db.js:111` |
| `stadiums` | الملاعب | `db.js:128` |
| `bookings` | الحجوزات | `db.js:161` |
| `booking_slots` | قفل المواعيد (المفتاح الأساسي يمنع التكرار) | `db.js:190` |
| `stadium_blocks` | إغلاق مواعيد من صاحب الملعب | `db.js:201` |
| `messages` | **فورم تواصل العملاء** | `db.js:213` |
| `trust_events` | نقاط الثقة | `db.js:223` |
| `auth_tokens` | تأكيد البريد والاستعادة وOTP | `db.js:235` |
| `file_blobs` | الصور والإيصالات داخل القاعدة | `db.js:250` |
| `manual_payments` | التحويل اليدوي وإيصالاته | `db.js:259` |
| `payments` | Paymob | `db.js:280` |
| `payment_events` | أحداث الدفع (منع التكرار) | `db.js:303` |
| `chat_threads` | محادثة لاعب ↔ صاحب ملعب | `db.js:316` |
| `chat_messages` | رسايل تلك المحادثة | `db.js:329` |
| `notifications` | **الإشعارات الذكية** | `db.js:343` |
| `push_subs` | اشتراكات إشعارات المتصفح | `db.js:362` |
| `meta` | إعدادات صغيرة (مفاتيح VAPID) | `db.js:379` |

- طرق منع التكرار الموجودة اليوم، وهي النمط اللي هنقلده: المفتاح الأساسي لـ`booking_slots` (`db.js:195`) مع معاملة (`server.js:648-652`)؛ `uniq_notif_once` على `(user_id,type,ref_key)` (`db.js:354`) مع `INSERT IGNORE` (`notify.js:20`)؛ `uniq_trust_once` (`db.js:230`)؛ ومطالبة الكود بشرط `WHERE status='active'` والتحقق من `changes===1` (`server.js:625`).

**English**

- One pool from `DATABASE_URL` (`db.js:11-49`), a single retry for reads on a dropped connection (`db.js:54-60`), and a `db.tx` transaction helper (`db.js:68-84`).
- The schema is an array of `CREATE TABLE IF NOT EXISTS` statements (`db.js:89-383`) applied on every boot (`db.js:421-423`). New columns are added by `ensureCol` through `information_schema` (`db.js:386-389`).
- `DB_NO_FK=1` strips foreign keys with a regex (`db.js:401`) for older TiDB builds.
- **There is not one generated column in the project**, and `db.js:341-342` says why: TiDB does not support them. Any design here has to respect that.
- IDs: `BIGINT AUTO_INCREMENT` for users and sessions; readable `VARCHAR(40)` ids for domain rows, e.g. stadiums `s` + hex (`server.js:328`), bookings `BK-` + hex (`server.js:647`).
- Time: `BIGINT` epoch milliseconds (`now()` at `server.js:31`). No `DATETIME` anywhere.
- 19 tables exist today (table above, with line references).
- Existing duplicate prevention, and the pattern we will copy: the `booking_slots` primary key (`db.js:195`) inside a transaction (`server.js:648-652`); `uniq_notif_once` on `(user_id,type,ref_key)` (`db.js:354`) with `INSERT IGNORE` (`notify.js:20`); `uniq_trust_once` (`db.js:230`); and the owner-code claim that checks `changes===1` (`server.js:625`).

### 1.5 سطح الـAPI / API surface

**بالعربي**

- موجّه واحد `api()` (`server.js:407`) بسلسلة شروط `if`، وفيه 35 تعريف مسار بين السطور 409 و940، وفوقهم مجموعات مفوّضة لوحدات: الدفع (`server/payments.js:224`)، والتحويل اليدوي (`server/manual.js:103` و`roleRoute` في `manual.js:338`)، ودفعات المالك (`server/push.js`).
- أدوات مشتركة: `send()` (`server.js:119`)، `readBody()` بحد أقصى للحجم (`server.js:120-127`)، `HttpError` بحالات 400/401/403/404/409/413/415/429 (`server.js:99`)، `ipOf()` (`server.js:117`)، والترقيم `pageOf/pageMeta/sqlPage` (`server.js:307-325`).
- مخرجات الكيانات تُمرّر عبر `stadiumOut` (`server.js:142`) و`bookingOut` (`server.js:148`) و`pubUser` (`server.js:139`). `pubUser` بيطلع البريد والتليفون، وده مقصود لأنه للذات فقط، ولازم يتاخد باله في مسارات المجتمع.

| المجموعة | أمثلة | الصلاحية | السطور |
|---|---|---|---|
| عام | `/api/stadiums`, `/api/slots`, `/api/stats`, `/api/contact` | بدون دخول | `server.js:417-448` |
| حسابات | `/api/register`, `/api/login`, `/api/auth/google`, `/api/logout` | بدون دخول | `server.js:449-507` |
| استعادة وتأكيد | `/api/auth/forgot`, `/api/auth/otp`, `/api/auth/reset`, `/api/auth/verify-email` | بدون دخول | `server.js:508-588` |
| حسابي | `/api/me`, `/api/me/password` | `user/owner/admin` | `server.js:416, 589-605` |
| الحجوزات | `POST /api/bookings`, `/api/bookings/mine`, إلغاء وطلب إلغاء | `user/owner/admin` | `server.js:634-708` |
| إشعارات المتصفح | `/api/push/*` | `user/owner/admin` | `server.js:709-724` |
| الإشعارات | `GET /api/notifications`, `POST /api/notifications/read` | `user/owner/admin` | `server.js:725-734` |
| المحادثات | `/api/chat/threads`, رسائل، مقروء | `user/owner/admin` | `server.js:735-745` |
| مقترحات | `GET /api/suggestions` | `user/owner` | `server.js:746-750` |
| صاحب الملعب | `/api/owner/*` | `owner` | `server.js:751-828` |
| المسؤول | `/api/admin/*` | `admin` | `server.js:829-940` |
| الدفع | `/api/payments/*` | حسب المسار | `server.js:414` |

**English**

- One dispatcher, `api()` (`server.js:407`), an `if` chain with 35 route declarations between lines 409 and 940, plus delegated groups: payments (`server/payments.js:224`), manual transfers (`server/manual.js:103`, `roleRoute` at `manual.js:338`), and push (`server/push.js`).
- Shared helpers: `send()` (`server.js:119`), `readBody()` with a size cap (`server.js:120-127`), `HttpError` with 400/401/403/404/409/413/415/429 (`server.js:99`), `ipOf()` (`server.js:117`), and pagination via `pageOf/pageMeta/sqlPage` (`server.js:307-325`).
- Entity output goes through `stadiumOut` (`server.js:142`), `bookingOut` (`server.js:148`) and `pubUser` (`server.js:139`). `pubUser` includes email and phone because it is only ever returned for the caller themselves; community endpoints must not reuse it for other people.

### 1.6 الواجهة / Front end

**بالعربي**

- React 19 و`react-router-dom` 6 وVite 6 (`frontend/package.json`).
- المسارات في `frontend/src/App.jsx:42-73`، والهيكل والقائمة وحماية الصفحات في `frontend/src/layouts/MainLayout.jsx:13-20` (خرائط `PAGE` و`AUTH` و`TITLE`) و`MainLayout.jsx:42-43` (التحويل لصفحة الدخول).
- البيانات: `StoreContext` بينادي `/api/me` و`/api/stadiums` و`/api/slots` و`/api/stats` كل 20 ثانية (`StoreContext.jsx:18` و`:30`).
- صفحة الرسائل بتسأل كل 5 ثوانٍ، ومكتوب في أولها: «بلا WebSocket» (`Messages.jsx:3`).
- الترجمة: العربية هي المصدر، والترجمة وقت العرض من قاموس (`frontend/src/i18n/translate.js:1-20`، والقاموس 479 سطر). أي نص عربي جديد لازم له سطر في القاموس، وإلا هيظهر عربي في الواجهة الإنجليزية.
- PWA: `frontend/public/sw.js` فيه `push` و`notificationclick`، و`MainLayout.jsx:34-39` بيسمع رسالة `PUSH` من الـservice worker ويحدّث العدادات من غير تحديث الصفحة.
- رقم النسخة `APP_VERSION = '3.1.0'` في `frontend/src/config.js:9` هو اللي بيشغّل شريط «فيه تحديث جديد».

**English**

- React 19, `react-router-dom` 6 and Vite 6 (`frontend/package.json`).
- Routes in `frontend/src/App.jsx:42-73`; shell, navigation and page gates in `frontend/src/layouts/MainLayout.jsx:13-20` (the `PAGE`, `AUTH` and `TITLE` maps) and `MainLayout.jsx:42-43` (redirect to login).
- Data: `StoreContext` calls `/api/me`, `/api/stadiums`, `/api/slots` and `/api/stats` every 20 seconds (`StoreContext.jsx:18`, `:30`).
- The messages page polls every 5 seconds and says so in its header comment: no WebSocket (`Messages.jsx:3`).
- i18n: Arabic is the source language, translated at render time from a dictionary (`frontend/src/i18n/translate.js:1-20`; the dictionary is 479 lines). Every new Arabic string needs a dictionary entry or it will show Arabic in the English UI.
- PWA: `frontend/public/sw.js` handles `push` and `notificationclick`; `MainLayout.jsx:34-39` listens for the `PUSH` message from the service worker and refreshes the badges without a reload.
- The version string `APP_VERSION = '3.1.0'` at `frontend/src/config.js:9` is what drives the "new version available" bar.

### 1.7 الاختبارات / Tests

**بالعربي**

- `npm run test:all` بيشغّل 17 أمر اختبار، والـREADME بيحصي 747 فحصاً (`README.md:103-107`). كلها على MySQL حقيقي عبر shim بيستدعي عميل `mysql` (`tests/sqlite-shim.js:1-14`).
- النمط: تفتح الخادم على منفذ عشوائي بقاعدة مستقلة (`DATA_DIR` مؤقت)، وتضربه عبر HTTP، وتقرأ الجداول مباشرة (`tests/api.test.js:1-30`).
- دي شبكة الأمان بتاعتنا: `npm run test:all` قبل وبعد كل مرحلة. أي رقم يقل أو فحص يفشل = توقف.

**English**

- `npm run test:all` runs 17 test commands, and the README counts 747 checks (`README.md:103-107`). All of them run against real MySQL through a shim that shells out to the `mysql` client (`tests/sqlite-shim.js:1-14`).
- The pattern: spawn the server on a random port with its own temporary `DATA_DIR` database, drive it over HTTP, and read the tables directly (`tests/api.test.js:1-30`).
- This is our safety net: `npm run test:all` before and after every phase. A lower count or a failing check means stop.

### 1.8 ما هو موجود بالفعل ويُعاد استخدامه / What already exists and gets reused

| المكوّن | المكان | يُستخدم إزاي في المجتمع |
|---|---|---|
| الإشعارات الذكية | `notify.add` (`notify.js:13-29`) يكتب صفاً واحداً في `notifications` ويبعته للجهاز | نفس الدالة لأحداث المجتمع. أنواع جديدة فقط، بدون جدول جديد |
| التوصيل للموبايل | `push.send` داخل `notify.add` (`notify.js:23-25`) | شغّال بالفعل على أندرويد والكمبيوتر، وعلى الآيفون بعد التثبيت |
| المحادثات | `chat_threads`/`chat_messages` و`/api/chat/*` | موديل للتصميم، مش إعادة استخدام مباشرة (شوف 1.9) |
| نقاط الثقة | `trust_events` و`trustOf` (`server.js:179-198`) | تفضل للاعب، وتقييم الفريق نظام منفصل |
| الترقيم | `pageOf`/`sqlPage` (`server.js:307-325`) | كل قوائم المجتمع |
| التخزين | `createStorage` (`server.js:15`، `storage.js`) | شعار الفريق وصورة اللاعب |
| التوصيات | `suggestFor` (`server.js:1111-1136`) | نمط مطابقة الفرق بالنتيجة |
| لوحة الإدارة | `/api/admin/*` (`server.js:829-940`)، الإيقاف (`server.js:901`)، الحذف النهائي `purgeData` (`server.js:250`) | مراجعة البلاغات وإدارة الحسابات |

**English**

The table maps each existing piece to its community use: `notify.add` for every community event (new types only, no new table); `push.send` already inside it for phone delivery; `chat_threads`/`chat_messages` as the design model but not reused directly; `trust_events` stays player-only with team rating kept separate; `pageOf`/`sqlPage` for every list; `createStorage` for team logos and player photos; `suggestFor` as the pattern for scored team matching; and the admin routes, including suspend (`server.js:901`) and `purgeData` (`server.js:250`), for report handling and account deletion.

### 1.9 تعارضات الأسماء: أهم نتيجة في الفحص / Name collisions: the most important finding

**بالعربي**

| الاسم المطلوب في البرومبت | الواقع في المشروع | القرار |
|---|---|---|
| `messages` | موجود: فورم تواصل العملاء (`db.js:213`)، يُكتب من `POST /api/contact` (`server.js:440`) ويُقرأ ويُحذف من لوحة الإدارة (`server.js:851` و`:936`) | **لا نستخدم الاسم.** رسايل المجتمع في `conversation_messages` |
| `notifications` | موجود: سجل الإشعارات الذكية (`db.js:343`) مع قيد `uniq_notif_once` | **نعيد استخدامه كما هو.** أنواع جديدة، بدون جدول موازٍ |
| `conversations` | غير موجود، لكن فيه `chat_threads` بديل جزئي (`db.js:316`) | جدول جديد `conversations` + `conversation_participants` |
| - | `chat_threads` عليه `UNIQUE (player_id, owner_id)` (`db.js:323`) و`openThread` بيرفض أي دور غير `user` (`chat.js:47-48`) | لو حاولنا نوسّعه لمحادثات الفرق، هنكسر محادثة اللاعب مع صاحب الملعب. يفضل كما هو |
| `players` | غير موجود. الهوية الحقيقية في `users` بدور `user` (`db.js:90-101`) | `players` جدول ملف شخصي 1:1 مفتاحه `user_id`، مش هوية جديدة |
| `matches` | غير موجود | جدول جديد، وممنوع يكتب في `bookings` |

**English**

The table above is the core finding. `messages` is the customer contact form (`db.js:213`, written at `server.js:440`, read and deleted at `server.js:851` and `:936`), so the community message table cannot use that name and becomes `conversation_messages`. `notifications` already exists (`db.js:343`) and is reused with new types, not duplicated. `chat_threads` has `UNIQUE (player_id, owner_id)` (`db.js:323`) and `openThread` rejects any role but `user` (`chat.js:47-48`), so widening it to team conversations would break the player-to-pitch-owner chat; it stays as it is. `players` is new but the identity is `users` with role `user` (`db.js:90-101`), so `players` is a 1:1 profile keyed by `user_id`, not a second identity table. `matches` is new and must never write to `bookings`.

### 1.10 الملفات اللي كل ميزة هتلمسها / File impact per feature

**جداول/ملفات جديدة:**

```
server/migrations.js        ترحيلات مرقّمة (جداول المجتمع فقط)
server/authz.js             فحص الملكية والأدوار لمجتمع الكورة
server/players.js           ملف اللاعب
server/teams.js             الفرق والأعضاء والدعوات والطلبات
server/finder.js            منشورات البحث عن فريق/لاعبين + الفلاتر
server/challenges.js        التحديات وقبولها
server/matches.js           المباريات والنتائج والتقييم
server/messaging.js         المحادثات + Socket.io
server/reports.js           البلاغات والحظر
server/realtime.js          تشغيل Socket.io على نفس خادم http
```

**ملفات موجودة هتتغير، وكل تغيير محدود:**

| الملف | التغيير | السطر |
|---|---|---|
| `server/db.js` | نداء `migrations.run(db)` بعد حلقة المخطط | بعد `db.js:423` |
| `server/server.js` | تركيب الوحدات الجديدة | `server.js:363-368` |
| `server/server.js` | مجموعات المسارات الجديدة قبل 404 الأخير | `server.js:935` |
| `server/server.js` | إضافة الجداول الجديدة لـ`FK_MAP` في `purgeData` | `server.js:258-266` |
| `server/server.js` | `connect-src` لو احتاج WebSocket صريح | `server.js:948` |
| `package.json` | `socket.io` | `package.json` |
| `frontend/package.json` | `socket.io-client` | - |
| `frontend/src/App.jsx` | مسارات جديدة | `App.jsx:42-73` |
| `frontend/src/layouts/MainLayout.jsx` | عناصر قائمة | `MainLayout.jsx:13-20, 84-96` |
| `frontend/src/i18n/dictionary.js` | نصوص إنجليزية جديدة | - |
| `frontend/src/config.js` | رفع `APP_VERSION` | `config.js:9` |

**مفيش تغيير في:** `server/notify.js` و`server/push.js` و`server/chat.js` و`server/payments.js` و`server/manual.js` و`server/storage.js` و`server/mail.js` و`server/google.js` و`sw.js` و`policy.json`.

**English**

New files are listed above. The second table lists every existing file that changes and the exact line where the change lands: the migration call right after `db.js:423`, module wiring at `server.js:363-368`, new route groups before the final 404 at `server.js:935`, new tables added to `FK_MAP` inside `purgeData` at `server.js:258-266`, `connect-src` at `server.js:948` if an explicit WebSocket source is needed, `socket.io` in `package.json`, `socket.io-client` in `frontend/package.json`, routes in `App.jsx:42-73`, nav items in `MainLayout.jsx:13-20` and `:84-96`, strings in `dictionary.js`, and the version in `config.js:9`.

**Unchanged:** `server/notify.js`, `server/push.js`, `server/chat.js`, `server/payments.js`, `server/manual.js`, `server/storage.js`, `server/mail.js`, `server/google.js`, `sw.js`, `policy.json`.

---

## 2. تصميم قاعدة البيانات / Schema design

### 2.1 القواعد المتبعة / Conventions

**بالعربي**

1. كل جدول `InnoDB` و`utf8mb4_unicode_ci`، بنفس صيغة الجداول الموجودة.
2. الوقت `BIGINT` ميلي ثانية، بدون `DATETIME`، عشان يتطابق مع `now()` في `server.js:31`.
3. معرّفات الكيانات `VARCHAR(40)` ببادئة واضحة: `TM-` للفريق، `PR-` لمنشور البحث، `JR-` لطلب الانضمام، `CH-` للتحدي، `MT-` للمباراة.
4. مفيش أعمدة مولّدة (قيد TiDB في `db.js:341-342`). القيد الجزئي «فريد فقط وهو مفتوح» بيتعمل بعمود مفتاح نصي `NULL` لما الحالة تقفل، وده نفس أسلوب `notifications.ref_key` (`db.js:351` و`notify.js:20`): القيمة `NULL` بتتكرر عادي، والقيمة النصية لازم تكون فريدة.
5. كل مفتاح أجنبي في سطر مستقل بالشكل اللي `stripFk` بيفهمه (`db.js:401`): `CONSTRAINT fk_x FOREIGN KEY (col) REFERENCES table(col) ON DELETE ...`.
6. كل جداول الأبناء على `users` أو `teams` عليها `ON DELETE CASCADE`، عشان حذف حساب من لوحة الإدارة (`purgeData`، `server.js:250`) ينضّف وراه. الاستثناءات المبرَّرة: `decided_by` و`booking_id` بـ`ON DELETE SET NULL`.
7. الجداول الجديدة كلها **إضافية**. ولا `ALTER` ولا `DROP` على جدول موجود.

**English**

1. Every table is `InnoDB` with `utf8mb4_unicode_ci`, matching the existing tables.
2. Time is `BIGINT` epoch milliseconds, no `DATETIME`, matching `now()` at `server.js:31`.
3. Domain ids are `VARCHAR(40)` with a clear prefix: `TM-` team, `PR-` finder post, `JR-` join request, `CH-` challenge, `MT-` match.
4. No generated columns (the TiDB constraint at `db.js:341-342`). "Unique only while open" is done with a nullable text key column: `NULL` once the row is closed, and a text value while open. This is exactly how `notifications.ref_key` already works (`db.js:351`, `notify.js:20`): many `NULL`s are allowed, a non-null value must be unique.
5. Every foreign key sits on its own line in the shape `stripFk` understands (`db.js:401`): `CONSTRAINT fk_x FOREIGN KEY (col) REFERENCES table(col) ON DELETE ...`.
6. Every child of `users` or `teams` uses `ON DELETE CASCADE`, so deleting an account from the admin panel (`purgeData`, `server.js:250`) cleans up behind itself. Two justified exceptions: `decided_by` and `booking_id` use `ON DELETE SET NULL`.
7. All new tables are additive. No `ALTER`, no `DROP` on an existing table.

### 2.2 آلية الترحيل / Migration mechanism

**بالعربي**

المشروع اليوم بيعمل `CREATE TABLE IF NOT EXISTS` عند كل إقلاع (`db.js:421-423`)، وده آمن لكنه مش ترحيل. المطلوب «MySQL with migrations»، فهنضيف طبقة رقيقة فوقه:

- جدول `schema_migrations(id VARCHAR(120) PRIMARY KEY, applied_at BIGINT NOT NULL)`.
- `server/migrations.js` فيه مصفوفة مرتبة: `[{ id: '001_community_core', sql: [...] }, ...]`.
- `run(db)` بتمشي بالترتيب، ولو الـ`id` مش مسجّل بتنفّذ جملها وبعدين تسجّله. كل جملها `CREATE TABLE IF NOT EXISTS`، فإعادة التنفيذ بعد فشل في النص آمنة.
- تُنادى من `db.migrate()` بعد حلقة `SCHEMA` مباشرة، فقاعدة موجودة بتتحدّث عند الإقلاع من غير أي خطوة يدوية، وده نفس سلوك النشر الحالي.
- اختبار مخصص بيتأكد إن التشغيل مرتين متتاليتين مابيغيّرش أي شيء، وإن `information_schema` بعد الترحيل = قبله + الجداول الجديدة فقط.

**English**

The project today runs `CREATE TABLE IF NOT EXISTS` on every boot (`db.js:421-423`). That is safe but it is not a migration. The brief asks for migrations, so we add a thin layer on top: a `schema_migrations` table; an ordered array in `server/migrations.js` of `{ id, sql[] }` steps; a `run(db)` that applies any step whose id is not recorded, then records it. Every statement is `CREATE TABLE IF NOT EXISTS`, so a half-finished run is safe to repeat. It is called from `db.migrate()` right after the existing `SCHEMA` loop (`db.js:423`), so an existing database upgrades at boot with no manual step, the same way deploys already work. A dedicated test asserts that running twice changes nothing and that `information_schema` afterwards equals before plus only the new tables.

### 2.3 الجداول / Tables

**1. `players`**: ملف اللاعب، 1:1 مع `users`.

| العمود | النوع | ملاحظات |
|---|---|---|
| `user_id` | `BIGINT UNSIGNED` PK | مفتاح أجنبي على `users(id)` ON DELETE CASCADE |
| `position` | `ENUM('gk','def','mid','fwd') NULL` | المركز المفضل |
| `level` | `ENUM('beginner','average','strong')` | نفس مستويات الفريق، فالفلاتر تقارن مباشرة |
| `format` | `ENUM('5','7','11')` | الصيغة المفضلة |
| `location` | `VARCHAR(160)` | المنطقة |
| `days_mask` | `TINYINT UNSIGNED` | ٧ بتات: السبت بت ٠ … الجمعة بت ٦ |
| `hour_from`, `hour_to` | `TINYINT` | نافذة التفرغ |
| `bio`, `avatar_key` | `VARCHAR(600)`, `VARCHAR(255)` | نبذة، ومفتاح صورة في التخزين |
| `visibility` | `ENUM('public','hidden')` | إخفاء الملف من البحث |
| `looking` | `TINYINT` | «بدور على فريق» كحالة سريعة |
| `created_at`, `updated_at` | `BIGINT` | |

الصف بيتعمل أول مرة اللاعب يعدّل ملفه. لو مفيش صف، الـAPI بيرجّع ملفاً افتراضياً من `users.name` بدل ما يفشل.

**2. `teams`**: الفريق.

`id` (`TM-`…), `owner_id` → `users(id)` CASCADE, `name` `UNIQUE`, `description`, `location`, `level` (`strong|average|beginner`), `rating` `INT DEFAULT 1000`, `format`, `size` `TINYINT`, `logo_key`, `status` (`active|archived|banned`), `created_at`, `updated_at`.

`UNIQUE(name)` مقصود: يمنع انتحال اسم فريق موجود. الفرق بتتأرشف (`archived`) بدل الحذف عشان تاريخ المباريات والتقييمات يفضل موجود.

**3. `team_members`**: العضوية.

`id`, `team_id` → `teams(id)` CASCADE, `user_id` → `users(id)` CASCADE, `role` (`captain|player`), `position`, `shirt_no`, `status` (`active|left|removed`), `captain_slot TINYINT NULL`, `joined_at`.

- `UNIQUE (team_id, user_id)` يمنع العضوية المكررة.
- `UNIQUE (team_id, captain_slot)` مع `captain_slot = 1` للكابتن و`NULL` لغيره: **كابتن واحد لكل فريق مضمون من قاعدة البيانات**، وده بيستغل إن `NULL` بيتكرر في الفهارس الفريدة.

**4. `player_requests`**: منشورات البحث.

`id` (`PR-`…), `user_id`, `team_id NULL`, `kind` (`looking_for_team|players_needed`), `position NULL`, `level NULL`, `format NULL`, `location`, `days_mask`, `hour_from`, `hour_to`, `note`, `status` (`open|closed|expired`), `open_key VARCHAR(80) NULL`, `created_at`, `updated_at`, `expires_at NULL`.

`UNIQUE (open_key)` حيث `open_key` = `u:<user_id>` أو `t:<team_id>` وهو مفتوح، و`NULL` لما يقفل. يعني: منشور واحد مفتوح لكل لاعب أو فريق، ومن غير ما نمنعه ينشر تاني بعد ما يقفل.

**5. `team_join_requests`**: طلبات الانضمام والدعوات في جدول واحد.

`id` (`JR-`…), `team_id`, `user_id`, `initiated_by` (`player|team`), `request_id NULL` → `player_requests(id)` SET NULL, `message`, `status` (`pending|approved|rejected|cancelled`), `open_key VARCHAR(120) NULL`, `decided_by NULL` → `users(id)` SET NULL, `decided_at`, `created_at`.

`UNIQUE (open_key)` حيث `open_key` = `t:<team_id>:u:<user_id>` وهو `pending`، و`NULL` بعد القرار. يعني: طلب واحد مفتوح لكل (فريق، لاعب) في أي اتجاه، فلا يتكرر التقديم ولا تتكرر الدعوة.

**6. `match_requests`**: التحديات بين فريقين.

`id` (`CH-`…), `from_team_id`, `to_team_id`, `format`, `date` `CHAR(10)`, `hour` `INT`, `duration` `INT DEFAULT 1`, `stadium_id NULL` → `stadiums(id)` SET NULL, `level`, `note`, `status` (`pending|accepted|rejected|cancelled|expired`), `open_key VARCHAR(120) NULL`, `created_at`, `decided_at NULL`.

`open_key` = `p:<الفريق الأصغر>:<الفريق الأكبر>:<date>:<hour>` وهو `pending`. ترتيب الفريقين داخل المفتاح مقصود: يعني التحدي من A إلى B والتحدي من B إلى A لنفس الموعد بيتعارضوا، فمستحيل يتقبلوا الاتنين.

**7. `matches`**: المباراة الناتجة.

`id` (`MT-`…), `request_id NULL UNIQUE` → `match_requests(id)` SET NULL, `home_team_id`, `away_team_id`, `format`, `date`, `hour`, `duration`, `stadium_id NULL`, `booking_id NULL` → `bookings(id)` SET NULL, `status` (`scheduled|played|cancelled`), `home_score NULL`, `away_score NULL`, `result_status` (`none|home_submitted|away_submitted|confirmed|disputed`), `home_confirmed_at`, `away_confirmed_at`, `home_slot NULL`, `away_slot NULL`, `created_at`, `updated_at`.

- `UNIQUE (request_id)` = تحدي واحد ينتج مباراة واحدة.
- `home_slot` = `t:<team>:<date>:<hour>` وهو مجدول، و`NULL` عند الإلغاء، وعليه `UNIQUE`. ونفس الشيء `away_slot`. يعني فريق واحد مستحيل يكون في مباراتين في نفس الساعة، حتى لو دخلت من مسارين في نفس اللحظة، والقيد على مستوى القاعدة مش على مستوى الكود.
- `booking_id` ربط اختياري بحجز موجود. **الكود مابيكتبش في `bookings` ولا في `booking_slots` أبداً.**

**8. `player_ratings`**: تقييم اللاعبين بعد المباراة.

`id`, `match_id` → `matches(id)` CASCADE, `rater_id` → `users(id)` CASCADE, `rated_id` → `users(id)` CASCADE, `score TINYINT` (1..5), `note`, `created_at`.

`UNIQUE (match_id, rater_id, rated_id)`: تقييم واحد لكل مقيِّم لكل لاعب في المباراة. الشرط إن المقيِّم والمقيَّم الاتنين لعبوا في المباراة دي، وده بيتفحص في السيرفر جوه نفس المعاملة.

**9. `team_ratings`**: نتيجة محرك التقييم، صف لكل فريق في كل مباراة.

`id`, `match_id` → CASCADE, `team_id` → `teams(id)` CASCADE, `peer_score TINYINT NULL` (تقدير الخصم 1..5), `rating_before INT`, `rating_after INT`, `delta INT`, `level_before`, `level_after`, `created_at`.

`UNIQUE (match_id, team_id)`: المحرك بيتطبق مرة واحدة لكل فريق في المباراة، فإعادة تأكيد النتيجة مابتضاعفش النقاط.

**محرك التقييم (مختصر):** البداية ١٠٠٠، ونقطة البداية حسب المستوى اللي اختاره الفريق: `beginner 900`, `average 1000`, `strong 1100`. بعد تأكيد النتيجة: نتيجة المباراة بـK = 32 على طريقة Elo، وتقدير الخصم (1..5) بيعدّل ±10. المستوى يُحسب من النتيجة: أقل من 950 `beginner`، من 950 إلى 1099 `average`، 1100 وأكثر `strong`. المستوى المعروض مايتغيّرش قبل ٣ مباريات مؤكدة، عشان مايتقلبش مع كل مباراة. كل ده جوه معاملة واحدة، والصفوف في `team_ratings` هي السجل اللي يثبت الحساب.

**10. `conversations`**: محادثة بين لاعبين أو بين فريقين.

`id` `BIGINT AI`, `kind` (`player_captain|team_team`), `pair_key VARCHAR(120) UNIQUE`, `team_id NULL`, `match_id NULL` → `matches(id)` SET NULL, `created_by` → `users(id)`, `created_at`, `last_at`.

`pair_key` = `u:<a>:u:<b>` أو `t:<a>:t:<b>` بترتيب تصاعدي. يعني محادثة واحدة لكل زوج، زي `uniq_thread_pair` في `chat_threads` (`db.js:323`) لكن معمّمة.

**11. `conversation_participants`**: الأطراف.

`conversation_id` → CASCADE, `user_id` → `users(id)` CASCADE, `team_id NULL`, `joined_at`, `last_read_at NULL`, `muted TINYINT`, `PRIMARY KEY (conversation_id, user_id)`.

هنا مكان فحص الصلاحية: المستخدم يشوف المحادثة لو له صف فيها. و`last_read_at` بيحسب غير المقروء بنفس أسلوب `chat.unreadOf` (`chat.js:21`).

**12. `conversation_messages`**: الرسائل.

`id` `BIGINT AI`, `conversation_id` → CASCADE, `sender_id` → `users(id)` CASCADE, `body TEXT`, `created_at`, `KEY (conversation_id, id)`.

النص يُنظَّف بنفس دالة `clean` في `chat.js:10-12` (شيل HTML ورموز التحكم، وحد أقصى للطول)، ويُعرض بـReact فبيتهرب تلقائياً.

**13. `user_blocks`**: الحظر.

`id`, `blocker_id` → CASCADE, `blocked_id` → CASCADE, `created_at`, `UNIQUE (blocker_id, blocked_id)`. الحظر بيمنع الرسائل والطلبات والدعوات في الاتجاهين، والفحص في `authz.js`.

**14. `reports`**: البلاغات.

`id`, `reporter_id` → CASCADE, `target_type` (`user|team|message`), `target_id VARCHAR(64)`, `reason` (`harassment|spam|fake|contact_info|other`), `details VARCHAR(600)`, `status` (`open|reviewed|actioned|dismissed`), `decided_by NULL` → `users(id)` SET NULL, `decided_at NULL`, `created_at`, `KEY (status, created_at)`. البلاغات بتظهر في لوحة الإدارة بمسار منفصل مرقّم.

**15. `schema_migrations`**: سجل الترحيلات (شوف 2.2).

**`notifications`**: موجود (`db.js:343`)، ولا يتغيّر. أنواع جديدة فقط: `team_invite`, `join_request`, `join_decided`, `challenge_new`, `challenge_decided`, `match_result`, `match_confirmed`, `team_rated`. الحقل `type` `VARCHAR(40)` (`db.js:345`) يستوعبها، و`ref` بيمنع التكرار بنفس القيد الموجود.

### 2.4 خريطة العلاقات / Relationship map

```
users (موجود)
 ├─ players           1:1   user_id
 ├─ teams             1:N   owner_id
 ├─ team_members      1:N   user_id
 ├─ team_join_requests 1:N  user_id
 ├─ player_requests   1:N   user_id
 ├─ player_ratings    1:N   rater_id / rated_id
 ├─ conversations     1:N   created_by
 ├─ conversation_participants 1:N user_id
 ├─ conversation_messages 1:N sender_id
 ├─ user_blocks       1:N   blocker_id / blocked_id
 ├─ reports           1:N   reporter_id
 ├─ notifications     (موجود، بلا تغيير)
 └─ bookings          (موجود، بلا تغيير)

teams
 ├─ team_members      1:N
 ├─ player_requests   1:N   team_id (اختياري)
 ├─ team_join_requests 1:N  team_id
 ├─ match_requests    1:N   from_team_id / to_team_id
 ├─ matches           1:N   home_team_id / away_team_id
 └─ team_ratings      1:N   team_id

match_requests ──1:1──> matches        (request_id UNIQUE)
matches
 ├─ player_ratings    1:N
 ├─ team_ratings      1:N
 └─ booking_id  ──0:1──> bookings      (اختياري، SET NULL)

stadiums (موجود) <── match_requests.stadium_id / matches.stadium_id   (اختياري، SET NULL)
```

### 2.5 جدول منع التكرار / Duplicate prevention summary

| القيد | بيمنع إيه بالظبط | المستوى |
|---|---|---|
| `team_members UNIQUE (team_id, user_id)` | نفس اللاعب عضوان في نفس الفريق | قاعدة البيانات |
| `team_members UNIQUE (team_id, captain_slot)` | أكتر من كابتن للفريق | قاعدة البيانات |
| `player_requests UNIQUE (open_key)` | منشوران مفتوحان لنفس اللاعب أو الفريق | قاعدة البيانات |
| `team_join_requests UNIQUE (open_key)` | تقديم مكرر أو دعوة مكررة لنفس (فريق، لاعب) | قاعدة البيانات |
| `match_requests UNIQUE (open_key)` | تحديان مفتوحان لنفس الفريقين ونفس الموعد، في أي اتجاه | قاعدة البيانات |
| `matches UNIQUE (request_id)` | مباراتان من تحدي واحد | قاعدة البيانات |
| `matches UNIQUE (home_slot)` / `(away_slot)` | فريق في مباراتين في نفس الساعة | قاعدة البيانات |
| `player_ratings UNIQUE (match_id, rater_id, rated_id)` | تقييم مكرر لنفس اللاعب | قاعدة البيانات |
| `team_ratings UNIQUE (match_id, team_id)` | تطبيق محرك التقييم مرتين | قاعدة البيانات |
| `conversations UNIQUE (pair_key)` | محادثتان لنفس الزوج | قاعدة البيانات |
| `user_blocks UNIQUE (blocker_id, blocked_id)` | صفوف حظر مكررة | قاعدة البيانات |
| `SELECT ... FOR UPDATE` على صف التحدي والفريقين | قبول تحدٍّ مرتين في نفس اللحظة | معاملة |
| قفل صف المباراة قبل تأكيد النتيجة | تأكيد النتيجة مرتين وحساب النقاط مرتين | معاملة |
| فحص العضوية قبل أي كتابة | لاعب يرسل باسم فريق مش عضو فيه | معاملة + `authz.js` |

**English**

The tables are described above in order, with the same reasoning: `players` is a 1:1 profile keyed by `user_id` with a `days_mask` bitmask and an hour window so availability filters are plain SQL; `teams` keeps `UNIQUE(name)` and archives instead of deleting so match history and ratings survive; `team_members` gets both `UNIQUE (team_id, user_id)` and `UNIQUE (team_id, captain_slot)` with `captain_slot` set to 1 for the captain and `NULL` otherwise, which guarantees one captain per team at the database level using the fact that MySQL allows many `NULL`s in a unique index; `player_requests` and `team_join_requests` use a nullable `open_key` so only one request or post per subject can be open at a time while re-posting after a decision stays possible; `match_requests` normalizes the team pair into `open_key` so a challenge in either direction for the same slot collides; `matches` uses `UNIQUE (request_id)` and the same nullable-key trick on `home_slot` and `away_slot` so a team can never be in two matches at the same hour even under concurrency; `player_ratings` and `team_ratings` are unique per rater and per team per match so the rating engine applies exactly once; `conversations` is unique per pair through `pair_key`; `conversation_participants` is where authorization is checked and where unread state lives; `user_blocks` and `reports` are the moderation pair; and `notifications` is reused untouched with new `type` values.

The rating engine starts at 1000, seeds from the chosen level (beginner 900, average 1000, strong 1100), applies Elo with K = 32 on the confirmed result plus a ±10 adjustment from the opponent's 1..5 score, and maps score to level (below 950 beginner, 950 to 1099 average, 1100 and above strong). The displayed level only moves after three confirmed matches, and every application is recorded as a row in `team_ratings` inside one transaction.

### 2.6 اللي مش هنلمسه / What we do not touch

**بالعربي**

- `users`, `sessions`, `owner_codes`, `stadiums`, `bookings`, `booking_slots`, `stadium_blocks`, `messages`, `trust_events`, `auth_tokens`, `file_blobs`, `manual_payments`, `payments`, `payment_events`, `chat_threads`, `chat_messages`, `notifications`, `push_subs`, `meta`: بدون أي `ALTER`.
- `notify.js`, `push.js`, `chat.js`, `payments.js`, `manual.js`, `storage.js`, `mail.js`, `google.js`, `sw.js`, `policy.json`: بدون تعديل.
- `server.js`: التغييرات محصورة في أربع نقاط مذكورة في 1.10.

**English**

The 19 existing tables get no `ALTER` at all. The listed server modules, the service worker and `policy.json` are untouched. In `server.js` the changes are limited to the four points named in 1.10.

---

## 3. خطة المراحل / Phase plan

### 3.1 نظرة عامة / Overview

| # | المرحلة | بيخرج إيه | قابل للاختبار بـ | بيمس مشروع قائم؟ |
|---|---|---|---|---|
| 1 | الترحيلات والجداول | 15 جدول جديد بدون أي تغيير في الموجود | `tests/community-schema.test.js` + `npm run test:all` | لا |
| 2 | صلاحيات المجتمع + ملف اللاعب | `authz.js` و`players.js` وملف اللاعب وفلاتره | `tests/community-players.test.js` | لا |
| 3 | الفرق والعضوية | إنشاء فريق، دعوة، تقديم، موافقة، رفض، كابتن واحد | `tests/community-teams.test.js` | لا |
| 4 | البحث عن لاعب/فريق | منشورات وفلاتر وتقديم | `tests/community-finder.test.js` | لا |
| 5 | البحث عن خصم | تحدي وقبول ورفض ومطابقة | `tests/community-challenges.test.js` | لا |
| 6 | المباريات والنتائج والتقييم | نتيجة، تأكيد، تقييم فرق ولاعبين، مستوى | `tests/community-matches.test.js` | لا |
| 7 | الرسايل + Socket.io + الحظر والبلاغات | محادثات فورية وبلوك وإبلاغ | `tests/community-messaging.test.js` | لا |
| 8 | إشعارات المجتمع | إشعار داخل الموقع + على الموبايل لكل حدث | `tests/community-notify.test.js` | لا (يستخدم `notify.add` كما هو) |
| 9 | الواجهة | صفحات المجتمع كاملة عربي/إنجليزي وموبايل | فحص بصري + `tests/layout.test.js` | ملفات واجهة فقط |
| 10 | التحقق والنشر | نسخة احتياطية، ترحيل على نسخة من الإنتاج، نشر | سيناريو كامل يدوي + `test:all` | لا |

**English**

The table is the phase order: schema first, API in six layers (permissions and profiles, teams, finder, challenges, matches and ratings, messaging), then notifications, then the UI, then hardening and deploy. Each phase ends runnable and testable on its own, and none of them changes an existing table or module behaviour.

### 3.2 تفصيل المراحل / Phase detail

#### المرحلة ١: الترحيلات والجداول / Phase 1: Migrations and schema

**بالعربي**

- الملفات: `server/migrations.js` (جديد)، `server/db.js` (سطر واحد بعد `db.js:423`)، `server/server.js` (إضافة الجداول الجديدة لـ`FK_MAP` في `purgeData` عند `server.js:258-266`)، `tests/community-schema.test.js` (جديد).
- بيخرج: `schema_migrations` و14 جدولاً، بكل المفاتيح والفهارس والقيم الافتراضية، وكلها `IF NOT EXISTS`.
- مفيش API في المرحلة دي.
- الاختبار: الجداول موجودة بأعمدتها؛ القيود الفريدة موجودة بالفعل (محاولة إدخال صف مكرر ترجع `ER_DUP_ENTRY`)؛ تشغيل الترحيل مرتين متتاليتين مابيغيّرش شيئاً؛ ومقارنة `information_schema` قبل وبعد تُظهر إضافات فقط.
- معيار القبول: `npm run test:all` يفضل 747 فحصاً ناجحاً، والخادم يقلع على قاعدة موجودة من غير أي خطوة يدوية.

**English**

Files: a new `server/migrations.js`; one call added in `server/db.js` after `db.js:423`; the new tables added to `FK_MAP` inside `purgeData` at `server.js:258-266`; a new `tests/community-schema.test.js`. Ships the `schema_migrations` table and the 14 domain tables with all keys and indexes, every statement `IF NOT EXISTS`. No API in this phase. The test proves the tables and their unique constraints exist by attempting duplicate inserts and expecting `ER_DUP_ENTRY`, proves a second migration run changes nothing, and diffs `information_schema` before and after to show additions only. Acceptance: `npm run test:all` still passes all 747 checks and the server boots on an existing database with no manual step.

#### المرحلة ٢: صلاحيات المجتمع وملف اللاعب / Phase 2: Community authz and player profiles

**بالعربي**

- `server/authz.js` (جديد): `communityUser(user)` تشترط دور `user`، و`memberOf(teamId,userId)`، و`captainOf(teamId,userId)`، و`blockedEither(a,b)`، و`publicPlayer(row)` اللي مابتطلعش بريد ولا تليفون ولا أي بيانات اتصال. أي مسار مجتمعي بيبدأ بالدالة دي، وده اللي بيحقق «RBAC وصلاحيات آمنة لكل مستخدم» على مستوى الكود بدل الاعتماد على الواجهة.
- `server/players.js` (جديد): `GET /api/community/me`, `PUT /api/community/me`, `GET /api/community/players?position=&level=&format=&area=&day=`, `GET /api/community/players/:id`.
- الصورة الشخصية عبر `createStorage` بنفس مسار الصور الحالي، والحد 1.8 ميجابايت زي صور الملاعب (`server.js:778-780`).
- الاختبار: ملف بيتعمل ويتعدّل؛ لاعب مش مسجّل بياخد 401؛ `owner` بياخد 403؛ الفلاتر ترجّع الصحيح؛ الاستجابة مافيهاش `email` ولا `phone` لأي حد غير صاحب الحساب.

**English**

A new `server/authz.js` with `communityUser`, `memberOf`, `captainOf`, `blockedEither` and a `publicPlayer` mapper that never returns email, phone or any contact detail. Every community route starts there, which is how role-based access control is enforced in the backend rather than in the UI. A new `server/players.js` exposes the four profile routes listed. Avatars go through `createStorage` with the same 1.8 MB cap the stadium images use (`server.js:778-780`). The test covers profile create and edit, 401 for anonymous, 403 for an `owner` account, correct filtering, and asserts that no response contains `email` or `phone` for anyone but the caller.

#### المرحلة ٣: الفرق والعضوية / Phase 3: Teams and membership

**بالعربي**

- `server/teams.js` (جديد).
- المسارات: `POST /api/community/teams` (ينشئ الفريق ويضيف المنشئ كابتن في نفس المعاملة)، `GET /api/community/teams` بفلاتر المستوى والمنطقة والصيغة، `GET /api/community/teams/:id` (الأعضاء والمراكز المتاحة)، `PUT /api/community/teams/:id` (كابتن فقط)، `POST /api/community/teams/:id/logo`، `POST /api/community/teams/:id/archive`.
- العضوية: `POST /:id/requests` (لاعب يقدم)، `POST /:id/invites` (كابتن يدعو)، `GET /:id/requests`، `POST /api/community/requests/:id/decide` (موافقة أو رفض)، `POST /:id/leave`، `DELETE /:id/members/:userId`.
- كل قرار موافقة في معاملة واحدة: قفل صف الطلب، تحقق أنه `pending`، قفل صف الفريق، فحص الحظر، ثم إدخال العضوية وتحديث الطلب. القيد الفريد بيمنع أي ازدواج حتى لو الطلب اتضرب مرتين.
- الاختبار: كابتن واحد فقط؛ العضو بيظهر في القائمة؛ الموافقة بتنقل اللاعب من `pending` لعضو نشط؛ محاولة انضمام تانية بترجع 409؛ لاعب محظور مايقدرش يقدم؛ غير الكابتن مايقدرش يدعو أو يوافق.

**English**

A new `server/teams.js` with team create (which also inserts the creator as captain in the same transaction), team list with level, area and format filters, team detail with members and open positions, captain-only edit, logo upload and archive. Membership runs through the request and invite routes, one decision endpoint, leave, and captain removal. Every approval is one transaction: lock the request row, verify it is `pending`, lock the team row, check blocks, insert the membership, update the request. The unique keys make a double approval impossible even under retry. The test covers a single captain, membership visibility, the pending-to-active transition, a 409 on a second request, a blocked player being refused, and a non-captain being unable to invite or approve.

#### المرحلة ٤: البحث عن لاعب أو فريق / Phase 4: Player finder

**بالعربي**

- `server/finder.js` (جديد).
- المسارات: `POST /api/community/posts` (نوع `looking_for_team` أو `players_needed`)، `GET /api/community/posts` بفلاتر المركز والمستوى والمنطقة والتفرغ والصيغة، `POST /api/community/posts/:id/apply` (بيحوّل المنشور لطلب انضمام في `team_join_requests` بنفس `request_id`)، `POST /api/community/posts/:id/close`، `DELETE /api/community/posts/:id`.
- الفلترة على `days_mask` بـ`AND` بتّي، فالسؤال «مين متفرغ السبت بعد ٨» بيتحوّل لاستعلام واحد بفهرس.
- الاختبار: نشر منشورين مفتوحين لنفس اللاعب مرفوض بالـ`open_key`؛ الفلاتر؛ التقديم بينشئ صف طلب واحد فقط مهما تكرر؛ إغلاق المنشور بيمنع تقديمات جديدة.

**English**

A new `server/finder.js` with post create, filtered list, apply, close and delete. Applying to a `players_needed` post creates a single row in `team_join_requests` carrying `request_id`, so the finder and the team workflow share one decision path instead of two. Availability filters are bitwise tests on `days_mask`, so "who is free Saturday after 8" is one indexed query. The test covers the second open post being rejected by `open_key`, the filters, one request row per application regardless of retries, and a closed post refusing new applications.

#### المرحلة ٥: البحث عن خصم / Phase 5: Find an opponent

**بالعربي**

- `server/challenges.js` (جديد).
- المسارات: `POST /api/community/challenges`، `GET /api/community/challenges?box=in|out`، `POST /api/community/challenges/:id/accept`، `/reject`، `/cancel`، و`GET /api/community/opponents` اللي بيقترح فرقاً قريبة في المستوى والمنطقة والتفرغ (بنفس أسلوب `suggestFor` في `server.js:1111-1136`).
- القبول هو أخطر عملية في النظام كله، وبتتعمل كالتالي في معاملة واحدة: قفل صف التحدي بـ`SELECT ... FOR UPDATE`، التحقق أنه `pending`، قفل صفَّي الفريقين، فحص إن مفيش مباراة تانية في نفس الموعد، إنشاء صف `matches` بـ`home_slot` و`away_slot`، تحديث التحدي لـ`accepted`، ثم إشعار الكابتنين.
- أي محاولة قبول ثانية بتلاقي الحالة اتغيرت أو `ER_DUP_ENTRY` على `home_slot`، فبترجع 409 برسالة عربية واضحة. الاختبار بيضرب قبولين متوازيين ويتأكد إن مباراة واحدة اتعملت.
- الاختبار كمان: التحدي العكسي لنفس الموعد مرفوض؛ فريق مش كابتن مايقدرش يقبل؛ تحدٍّ منتهي مايتقبلش.

**English**

A new `server/challenges.js` with create, inbox and outbox lists, accept, reject, cancel, and an opponent suggestion endpoint modelled on `suggestFor` (`server.js:1111-1136`). Accepting is the riskiest operation in the whole system and runs as one transaction: lock the challenge row with `SELECT ... FOR UPDATE`, verify `pending`, lock both team rows, check no other match occupies that slot, insert the `matches` row with `home_slot` and `away_slot`, set the challenge to `accepted`, then notify both captains. A second accept either sees a changed status or hits `ER_DUP_ENTRY` on `home_slot` and returns 409. The test fires two accepts in parallel and asserts exactly one match exists. It also covers the reverse challenge for the same slot being rejected, a non-captain being refused, and an expired challenge being unacceptable.

#### المرحلة ٦: المباريات والنتائج والتقييم / Phase 6: Matches, results and ratings

**بالعربي**

- `server/matches.js` (جديد) وفيه محرك التقييم.
- المسارات: `GET /api/community/matches` (تاريخ الفريق)، `GET /api/community/matches/:id`، `POST /:id/result` (كابتن يدخل النتيجة)، `POST /:id/confirm` (كابتن الخصم يؤكد)، `POST /:id/dispute`، `POST /:id/rate-team`، `POST /:id/rate-players`، `GET /api/community/teams/:id/ratings`.
- النتيجة مايتغيرش ترتيب الفرق قبل تأكيد الطرفين. التأكيد بيمر في معاملة واحدة: قفل صف المباراة، التحقق إن الحالة `home_submitted` أو `away_submitted`، كتابة النتيجة، حساب التقييم مرة واحدة، إدخال صفَّي `team_ratings`، تحديث `teams.rating` و`level` لو استحق، ثم إشعار.
- الاختبار: تأكيد مكرر مابيضاعفش النقاط (بفضل `UNIQUE (match_id, team_id)`)؛ تعادلات وفوز وخسارة بتتحرك في الاتجاه الصحيح؛ تقدير الخصم بيأثر في الحدود المحددة؛ لاعب مش مشارك مايقدرش يقيّم؛ مستوى الفريق مايتقلبش قبل ٣ مباريات.

**English**

A new `server/matches.js` holding the rating engine. Routes are match list, match detail, submit result, confirm, dispute, rate the opposing team, rate players, and a team's rating history. Ratings never move before both captains confirm. Confirmation is one transaction: lock the match row, verify the result state, write the score, compute the rating once, insert both `team_ratings` rows, update `teams.rating` and the level if it qualifies, then notify. The test proves a repeated confirmation does not double the points because of `UNIQUE (match_id, team_id)`, that wins, draws and losses move in the right direction, that the opponent score only moves the result within its cap, that a non-participant cannot rate, and that a level does not flip before three confirmed matches.

#### المرحلة ٧: الرسايل و Socket.io والحظر والبلاغات / Phase 7: Messaging, Socket.io, blocks and reports

**بالعربي**

- `npm i socket.io` على الخادم و`socket.io-client` في الواجهة. `server/realtime.js` (جديد) بيعمل `new Server(httpServer, { serveClient: false })` على نفس الخادم الموجود، مفيش بورت تاني ومفيش خدمة تانية.
- **المصادقة على الاتصال:** قراءة كوكي `sid` من `handshake.headers.cookie`، تجزئته بنفس `sha`، والاستعلام نفسه اللي في `sessionUser` (`server.js:130-133`). مفيش نظام توكن ثاني، ومفيش طريقة لتجاوز `needRole`.
- **حماية CSRF للـsocket:** `server.js:410` بيحمي `/api` فقط، وSocket.io بيدخل من مسار تاني. فبيتضاف فحص `Origin` مقابل `Host` في `allowRequest`، بنفس القاعدة.
- الغرف: `user:<id>` للأحداث الشخصية، و`conv:<id>` لا تُنضم إلا بعد التحقق من صف في `conversation_participants`.
- الأحداث: `message:new`, `conversation:read`, `notification:new`.
- `server/messaging.js` (جديد): `GET /api/community/conversations`، `POST /api/community/conversations` (لاعب↔كابتن أو فريق↔فريق)، `GET /:id/messages?after=`، `POST /:id/messages`، `POST /:id/read`. النص يُنظَّف بـ`clean` زي `chat.js:10-12`، والحد 20 رسالة في الدقيقة زي `chat.js:75`.
- `server/reports.js` (جديد): `POST /api/community/blocks`، `DELETE /api/community/blocks/:id`، `POST /api/community/reports`، و`GET /api/admin/community/reports` + `POST /api/admin/community/reports/:id/decide` للوحة الإدارة بترقيم مستقل، مش جوه `overview` (`server.js:832-866`) عشان الاستجابة دي ماتتضخمش.
- **الواجهة تفضل شغالة بالـpolling زي اليوم** (`StoreContext.jsx:30` و`Messages.jsx:3`). الـsocket بيبقى تحسين سرعة فقط، فلو الشبكة أو الـproxy منع الـWebSocket، الموقع مايتكسرش.
- الاختبار: عميل socket بكوكي جلسة حقيقية بيستقبل الرسالة؛ عميل بدون كوكي بيترفض؛ عضو مش مشارك مايقدرش يقرأ ولا ينضم للغرفة؛ المحظور مايقدرش يبعت؛ البلاغ بيظهر في طابور الإدارة.

**English**

`socket.io` on the server and `socket.io-client` in the front end. A new `server/realtime.js` attaches `new Server(httpServer, { serveClient: false })` to the existing HTTP server: no second port, no second service. Socket authentication reads the `sid` cookie from `handshake.headers.cookie`, hashes it the same way, and runs the exact query from `sessionUser` (`server.js:130-133`). There is no second token system and no way around `needRole`. Because the CSRF origin check at `server.js:410` only covers `/api`, the socket adds the same `Origin` versus `Host` check in `allowRequest`. Rooms are `user:<id>` for personal events and `conv:<id>` joined only after a row is confirmed in `conversation_participants`. Events are `message:new`, `conversation:read` and `notification:new`. A new `server/messaging.js` exposes the conversation and message routes with the same body cleaning as `chat.js:10-12` and the same 20-per-minute limit as `chat.js:75`. A new `server/reports.js` adds blocks, reports, and a separate paginated admin queue instead of growing the single `overview` payload (`server.js:832-866`). The UI keeps polling exactly as it does today (`StoreContext.jsx:30`, `Messages.jsx:3`); the socket only makes it faster, so a blocked WebSocket degrades to the current behaviour instead of breaking the site. The test connects a real socket client with a real session cookie and receives a message, rejects a client with no cookie, refuses a non-participant reading or joining a room, refuses a blocked user sending, and shows the report in the admin queue.

#### المرحلة ٨: إشعارات المجتمع / Phase 8: Community notifications

**بالعربي**

- كل حدث في المراحل ٣ إلى ٧ بيستدعي `notify.add` الموجود زي ما هو، بأنواع جديدة ومفاتيح `ref` تمنع التكرار، مثال: `team:<id>:invite:<requestId>`، `match:<id>:confirmed:<teamId>`.
- التوصيل للموبايل شغال تلقائياً من غير أي كود جديد، لأن `notify.add` بينادي `push.send` بنفس العنوان والنص والرابط (`notify.js:22-26`).
- إضافة اختيارية في `/api/me` (حقل واحد `communityUnread`) عشان الشارة تظهر، بشرط التأكد إن إضافة حقل لا تكسر أي اختبار أو واجهة.
- الاختبار: كل حدث بينتج صف إشعار واحد فقط مهما تكرر الطلب؛ `ref` بيمنع التكرار؛ الإشعار فيه رابط صحيح؛ الإرسال للموبايل بيتنادى (بـmock في الاختبار).

**English**

Every event in phases 3 to 7 calls the existing `notify.add` unchanged, with new types and `ref` keys that prevent duplicates, for example `team:<id>:invite:<requestId>` and `match:<id>:confirmed:<teamId>`. Phone delivery needs no new code at all, because `notify.add` already calls `push.send` with the same title, body and link (`notify.js:22-26`). One optional field, `communityUnread`, is added to `/api/me` for the badge, after confirming that an added key breaks no test or screen. The test asserts exactly one notification row per event no matter how many retries, that `ref` blocks the duplicate, that the link is correct, and that the phone send is invoked (mocked in the test).

#### المرحلة ٩: الواجهة / Phase 9: UI

**بالعربي**

- صفحات جديدة: `/community` (الرئيسية)، `/community/players`، `/community/players/:id`، `/community/teams`، `/community/teams/:id`، `/community/teams/new`، `/community/challenges`، `/community/matches`، `/community/matches/:id`، `/community/messages`.
- مكوّنات: بطاقة لاعب، بطاقة فريق، بطاقة تحدي، شارة مستوى، اختيار مركز، اختيار تفرغ (٧ أيام + ساعتين)، صف طلب بدعوة/تقديم، نافذة إبلاغ.
- التصميم بنفس متغيّرات `style.css` و`pages.css` الحالية، ومفيش تغيير في الهوية. عناصر القائمة في `MainLayout.jsx:13-20` و`:84-96`، وقسم جديد في القائمة الجانبية «المجتمع»، وعنصر واحد في شريط الموبايل السفلي لو المساحة سمحت (الشريط فيه ٤ عناصر + «المزيد» اليوم، `MainLayout.jsx:64-69`).
- كل نص عربي جديد لازم سطر في `dictionary.js`، وإلا الواجهة الإنجليزية هتطلع عربي.
- رفع `APP_VERSION` في `config.js:9` عشان شريط التحديث يظهر للمستخدمين الحاليين.
- الاختبار: `tests/layout.test.js` بيتأكد إن كل مسار جديد موجود ومحمي صح، وفحص بصري بلقطات على مقاس موبايل وسطح مكتب في الوضعين العربي والإنجليزي.

**English**

New pages under `/community` for the hub, players, a player, teams, a team, create team, challenges, matches, a match and messages. New components: player card, team card, challenge card, level badge, position picker, availability picker, request row, report dialog. Styling reuses the existing `style.css` and `pages.css` variables with no branding change. Navigation is added in `MainLayout.jsx:13-20` and `:84-96` with a "المجتمع" section in the sidebar, and at most one entry in the mobile bottom bar, which today holds four items plus "المزيد" (`MainLayout.jsx:64-69`). Every new Arabic string needs a `dictionary.js` entry. `APP_VERSION` in `config.js:9` is bumped so current clients see the update bar. The test extends `tests/layout.test.js` to prove each new route exists and is gated correctly, plus visual checks with screenshots at phone and desktop width in both Arabic and English.

#### المرحلة ١٠: التحقق والنشر / Phase 10: Verification and deploy

**بالعربي**

- نسخة احتياطية كاملة من قاعدة الإنتاج (`mysqldump`)، واستيرادها في قاعدة تجريبية، ثم تشغيل الخادم الجديد عليها: لازم يضيف الجداول الجديدة فقط، وأعداد `users` و`stadiums` و`bookings` تفضل زي ما هي بالحرف.
- تشغيل `npm run test:all` كامل، ومقارنة عدد الفحوصات بـ747 قبل وبعد.
- سيناريو يدوي كامل على نسخة الاختبار: تسجيل لاعب ← ملف ← فريق ← دعوة ← قبول ← منشور بحث ← تحدي ← قبول ← مباراة ← نتيجة ← تأكيد ← تقييم ← رسالة ← إشعار على الموبايل.
- النشر على Railway زي المعتاد (ملفات فقط، بدون متغيرات جديدة، وبدون خطوة يدوية على قاعدة البيانات). تحديث `DEPLOY-AR.md` بقسم المجتمع.

**English**

A full `mysqldump` of production, imported into a scratch database, then the new server booted against it: it must add only the new tables, and the counts of `users`, `stadiums` and `bookings` must be identical. A full `npm run test:all`, with the check count compared to the 747 baseline. A full manual scenario on the scratch copy: register a player, fill the profile, create a team, invite, accept, post a finder request, challenge, accept, play, submit a result, confirm, rate, message, and receive the phone notification. Then the usual Railway deploy, files only, no new variables and no manual database step, with a new community section added to `DEPLOY-AR.md`.

---

## 4. المخاطر وكيف نتجنبها / Risks and how we avoid them

**بالعربي**

| # | الخطر | ليه مهم في الكود ده تحديداً | الوقاية | إزاي نكتشفه |
|---|---|---|---|---|
| 1 | تعارض أسماء الجداول | `messages` موجود كفورم تواصل (`db.js:213`) و`notifications` موجود كسجل إشعارات (`db.js:343`). إنشاء جدول بنفس الاسم معناه إما فشل صامت بـ`IF NOT EXISTS` أو الكتابة في بيانات العملاء | اسم جديد `conversation_messages`، وإعادة استخدام `notifications` كما هو | اختبار المخطط بيتأكد من الأعمدة المتوقعة لكل جدول، فلو اتكتب في الجدول الغلط بيفشل |
| 2 | صفوف يتيمة عند حذف حساب | `purgeData` (`server.js:250-295`) بيمشي على المفاتيح الأجنبية من `information_schema`، وفيه `FK_MAP` ثابت (`server.js:258-266`) للقواعد اللي بـ`DB_NO_FK=1` | إضافة كل جدول جديد لـ`FK_MAP`، و`ON DELETE CASCADE` على كل ما يخص المستخدم أو الفريق | اختبار بيحذف حساباً من لوحة الإدارة ويتأكد إن مفيش صف باقٍ في أي جدول مجتمعي، مع `DB_NO_FK=1` كذلك |
| 3 | المساس بمحرك الحجز | الحجز هو الميزة اللي بتجيب فلوس، وأي خطأ فيه كارثة | كود المجتمع مابيكتبش في `bookings` ولا `booking_slots` نهائياً. الربط اختياري بـ`matches.booking_id` فقط | اختبار بيتأكد إن عدد صفوف `bookings` و`booking_slots` مايتغيرش بعد أي عملية مجتمعية |
| 4 | تجاوز المصادقة في الـsocket | فحص CSRF في `server.js:410` على `/api` فقط، وSocket.io بيدخل من مسار آخر | فحص `Origin` في `allowRequest`، ومصادقة بنفس كوكي `sid` ونفس استعلام `sessionUser` (`server.js:130-133`) | اختبار socket بدون كوكي وsocket من أصل مختلف، والاتنين لازم يترفضوا |
| 5 | CSP وWebSocket | `connect-src 'self'` في `server.js:948`. المتصفحات الحديثة بتعتبر ws لنفس الأصل مسموحاً، لكن لازم نتأكد عملياً وعلى سفاري | اختبار حقيقي على المتصفح وعلى الآيفون. لو اتطلب، نضيف `ws: wss:` صراحةً في `server.js:948` | فحص وحدة التحكم في المتصفح: أي رفض CSP بيظهر كخطأ صريح |
| 6 | حدود المعدل في الذاكرة | `limited()` بيستخدم `Map` في العملية (`server.js:109-117`)، فبينفعش مع أكثر من نسخة | نستخدم نفس الدالة على كل مسار كتابة جديد، ونفضل نسخة واحدة على Railway | مراجعة كل مسار جديد: كل `POST` لازم عليه `limited` |
| 7 | تعبير `stripFk` | `db.js:401` بيشيل قيود المفاتيح بتعبير نمطي، وأي صياغة مختلفة بتخلي القيد يفضل أو يتشال بالغلط | كتابة كل قيد في سطر مستقل بنفس شكل الجداول الحالية | اختبار بيشغّل الترحيل بـ`DB_NO_FK=1` ويتأكد إن كل الجمل مرّت |
| 8 | اختبارات على MySQL حقيقي | المجموعات بتستخدم عميل `mysql` (`tests/sqlite-shim.js:6-7`)، فمفيش اختبار بدون قاعدة | خط أساس مسجّل: 747 فحصاً (`README.md:107`) قبل أي شغل | `npm run test:all` قبل وبعد كل مرحلة، وأي انخفاض في العدد = توقف |
| 9 | الترجمة | كل نص عربي بيتترجم من قاموس (`translate.js:1-20`)، والنص غير الموجود بيفضل عربي | سطر جديد في `dictionary.js` مع كل نص | فحص بصري للواجهة الإنجليزية + بحث عن حروف عربية في صفحة إنجليزية |
| 10 | كاش الـPWA والنسخة القديمة | `sw.js` بيخدم نسخة قديمة، وشريط التحديث بيعتمد على `APP_VERSION` (`config.js:9`) | رفع رقم النسخة مع كل مرحلة تلمس الواجهة | فتح الموقع على متصفح فيه نسخة قديمة والتأكد إن شريط التحديث ظهر |
| 11 | نمو الرسايل والمحادثات | جدول رسايل بلا حدود بيبطّأ كل شيء مع الوقت | فهارس `(conversation_id, id)`، وترقيم إجباري، وحد أقصى 200 رسالة في الطلب زي `chat.js:68` | اختبار بحجم كبير على قاعدة تجريبية + قياس زمن الاستجابة |
| 12 | تضخم استجابة لوحة الإدارة | `/api/admin/overview` بيرجّع كل الأقسام مرة واحدة (`server.js:832-866`) | البلاغات في مسار منفصل مرقّم | فحص حجم الاستجابة قبل وبعد |
| 13 | حذف فريق يمسح تاريخه | لو الفريق اتحذف حذفاً نهائياً، المباريات والتقييمات تروح معاه وترتيب الفرق يتلخبط | أرشفة (`status='archived'`) بدل الحذف. الحذف النهائي من لوحة الإدارة فقط عبر `purgeData` | اختبار: أرشفة فريق بتخلي تاريخه ظاهر |
| 14 | تقييمات مسيئة أو مكررة | التقييم بيفتح باب العبث | قيد فريد لكل (مباراة، مقيِّم، مقيَّم)، ومشاركة اللاعب في المباراة شرط، ونافذة زمنية للتقييم، وإبلاغ متاح | اختبارات التكرار والمشاركة والنافذة |
| 15 | سباق على الكابتن والمواعيد | نقرتان متزامنتان بتعملان كابتنين أو مباراتين | قيود فريدة في القاعدة + `FOR UPDATE` داخل معاملة | اختبار تزامن بضربتين متوازيتين |

**English**

1. Table name collisions: `messages` is the contact form (`db.js:213`) and `notifications` is the notification log (`db.js:343`). A table with the same name either fails silently under `IF NOT EXISTS` or writes into customer data. We use `conversation_messages` and reuse `notifications`; the schema test asserts each table's expected columns, so a write to the wrong table fails loudly.
2. Orphan rows on account deletion: `purgeData` (`server.js:250-295`) walks foreign keys from `information_schema` and also carries a static `FK_MAP` (`server.js:258-266`) for `DB_NO_FK=1` databases. Every new table goes into `FK_MAP` and every user or team child uses `ON DELETE CASCADE`. A test deletes an account through the admin route and asserts no community row survives, with `DB_NO_FK=1` as well.
3. Touching the booking engine: community code never writes `bookings` or `booking_slots`; the only link is the optional `matches.booking_id`. A test asserts both row counts are unchanged after community operations.
4. Socket auth bypass: the CSRF check at `server.js:410` covers `/api` only. The socket adds the same `Origin` check in `allowRequest` and authenticates with the same `sid` cookie and the same query as `sessionUser` (`server.js:130-133`). Tests cover a socket with no cookie and one from a foreign origin, both refused.
5. CSP and WebSocket: `connect-src 'self'` at `server.js:948`. Modern browsers treat same-origin `ws` as allowed, but this is verified in a real browser and on iOS Safari, and `ws: wss:` is added explicitly at `server.js:948` if needed.
6. In-memory rate limits: `limited()` uses a per-process `Map` (`server.js:109-117`). Every new write route uses it, and we stay on one Railway instance.
7. `stripFk`: `db.js:401` strips foreign keys with a regex, so each constraint must be written on its own line in the exact existing shape. A test runs the migration with `DB_NO_FK=1`.
8. Tests need real MySQL: the suites shell out to the `mysql` client (`tests/sqlite-shim.js:6-7`). Baseline is 747 checks (`README.md:107`); `npm run test:all` runs before and after every phase and a drop in the count stops the work.
9. i18n: every Arabic string is translated from a dictionary (`translate.js:1-20`); a missing entry stays Arabic. Each new string gets an entry, checked visually on the English UI.
10. PWA cache and stale clients: `sw.js` serves an older build and the update bar depends on `APP_VERSION` (`config.js:9`), so the version is bumped with every phase that touches the UI.
11. Growth of messages and conversations: indexed `(conversation_id, id)`, mandatory pagination, and a 200 message cap per request like `chat.js:68`.
12. Admin overview growth: `/api/admin/overview` returns every section at once (`server.js:832-866`), so reports get their own paginated route.
13. Deleting a team erasing its history: teams are archived, not deleted; permanent removal stays in the admin path through `purgeData`.
14. Rating abuse: one rating per rater per rated player per match, participation required, a rating window, and reporting available.
15. Races on captain and slots: database unique keys plus `FOR UPDATE` inside a transaction, tested with two parallel requests.

---

## 5. قرارات مفتوحة محتاجة كلمة منك / Open decisions

**بالعربي**

1. **حساب صاحب الملعب:** هل يبقى قادراً على إنشاء فريق أو الانضمام لواحد؟ الخطة بتفترض إن المجتمع للاعبين (`role='user'`) فقط، وأي حساب `owner` بياخد 403 على مسارات المجتمع. التوسيع سهل لاحقاً، لكن القرار بتاعك.
2. **حجز الملعب في المباراة:** الخطة بتسجّل الملعب على التحدي والمباراة كنص/مرجع فقط، ومابتـحجزش ولا بتخصم فلوس. الحجز يفضل من صفحة الملعب العادية، والربط اختياري بـ`matches.booking_id`. لو عايز المباراة تحجز الموعد تلقائياً، ده شغل إضافي على محرك الحجز وسعره مخاطرة أعلى، فمحتاج موافقة صريحة.
3. **اسم الفريق:** فريد على مستوى الموقع كله. لو عايزه فريداً داخل المنطقة بس، القيد يتغيّر لـ`UNIQUE (name, location)`.
4. **ظهور التقييم:** تقييم الفريق ومستواه يظهروا للجميع ولا للمسجلين فقط؟ الخطة بتظهرهم للجميع لأنه بيخدم «البحث عن خصم مناسب».

**English**

1. Pitch-owner accounts: can an `owner` create or join a team? The plan assumes the community is for players (`role='user'`) only, and `owner` accounts get 403 on community routes. Widening later is easy, but it is your call.
2. Reserving a pitch for a match: the plan records the pitch on the challenge and the match as a reference only. It never books and never charges. Booking stays in the normal pitch page, and the link is the optional `matches.booking_id`. Automatic reservation is extra work on the booking engine and carries more risk, so it needs an explicit yes.
3. Team name: unique site-wide. If you want it unique per area only, the constraint becomes `UNIQUE (name, location)`.
4. Rating visibility: the plan shows team rating and level to everyone because it serves "find a suitable opponent". Say if it should be signed-in only.

---

## 6. تعريف الإنجاز / Definition of done

**بالعربي**

- `npm run test:all` أخضر، والعدد 747 أو أكثر، ومفيش فحص قديم واحد اتغيّر أو اتشال.
- مقارنة `information_schema` قبل وبعد أول تشغيل على نسخة من الإنتاج: إضافات فقط، وبدون أي `ALTER` على جدول موجود.
- أعداد `users` و`stadiums` و`bookings` قبل وبعد الترحيل متطابقة.
- السيناريو اليدوي الكامل شغال على الموبايل، في المتصفح وفي التطبيق المثبّت، والإشعار بيوصل والضغط عليه بيفتح الصفحة الصح.
- كل مسار جديد عليه فحص صلاحية وحد للمعدل، ومفيش مسار بيرجّع بريد أو تليفون حد تاني.
- الواجهة عربي وإنجليزي، وRTL سليم، ومفيش نص عربي ظاهر في الوضع الإنجليزي.
- الخطة دي نفسها اتظبطت على الواقع: أي انحراف عن المراحل يتكتب في تقرير المرحلة، مش يتساب للاكتشاف متأخر.

**English**

`npm run test:all` green with 747 checks or more and no existing check changed or removed. An `information_schema` diff before and after the first run on a copy of production shows additions only and no `ALTER` on an existing table. `users`, `stadiums` and `bookings` counts are identical before and after the migration. The full manual scenario works on a phone, in the browser and in the installed PWA, and the notification arrives with a tap that opens the right page. Every new route has an authorization check and a rate limit, and no route returns another person's email or phone. The UI works in Arabic and English with correct RTL and no Arabic leaking into the English view. And any deviation from these phases is written in the phase report rather than discovered later.

---

## الملحق أ: تصميم الجداول كما ستُكتب في المرحلة ١ / Appendix A: the exact DDL for phase 1

**بالعربي:** ده محتوى الترحيل `001_community_core` كما سيُكتب. **لم يُضف إلى المشروع** ولم يُنفَّذ على أي قاعدة. مكتوب بالكامل هنا عشان تراجعه قبل ما يتنفّذ، وبنفس أسلوب الجداول الموجودة في `db.js:89-383` (سطر لكل قيد، بدون أعمدة مولّدة، `IF NOT EXISTS`).

**English:** This is the body of migration `001_community_core` exactly as it will be written. **It has not been added to the project and has not run on any database.** It is spelled out here so it can be reviewed before it executes, and it follows the style of the existing tables in `db.js:89-383`: one constraint per line, no generated columns, `IF NOT EXISTS`.

```sql
-- سجل الترحيلات / migration ledger
CREATE TABLE IF NOT EXISTS schema_migrations(
  id VARCHAR(120) NOT NULL PRIMARY KEY,
  applied_at BIGINT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ملف اللاعب: 1:1 مع users / player profile, 1:1 with users
CREATE TABLE IF NOT EXISTS players(
  user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  position ENUM('gk','def','mid','fwd') NULL,
  level ENUM('beginner','average','strong') NOT NULL DEFAULT 'average',
  format ENUM('5','7','11') NOT NULL DEFAULT '7',
  location VARCHAR(160) NOT NULL DEFAULT '',
  days_mask TINYINT UNSIGNED NOT NULL DEFAULT 127,
  hour_from TINYINT NOT NULL DEFAULT 16,
  hour_to TINYINT NOT NULL DEFAULT 23,
  bio VARCHAR(600) NOT NULL DEFAULT '',
  avatar_key VARCHAR(255) NULL,
  visibility ENUM('public','hidden') NOT NULL DEFAULT 'public',
  looking TINYINT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  KEY idx_players_search (visibility, level, format),
  KEY idx_players_area (location, level),
  CONSTRAINT fk_pl_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- الفرق / teams
CREATE TABLE IF NOT EXISTS teams(
  id VARCHAR(40) NOT NULL PRIMARY KEY,
  owner_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(80) NOT NULL,
  description VARCHAR(600) NOT NULL DEFAULT '',
  location VARCHAR(160) NOT NULL DEFAULT '',
  level ENUM('beginner','average','strong') NOT NULL DEFAULT 'average',
  rating INT NOT NULL DEFAULT 1000,
  rated_matches INT NOT NULL DEFAULT 0,
  format ENUM('5','7','11') NOT NULL DEFAULT '7',
  size TINYINT NOT NULL DEFAULT 7,
  logo_key VARCHAR(255) NULL,
  status ENUM('active','archived','banned') NOT NULL DEFAULT 'active',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE KEY uniq_teams_name (name),
  KEY idx_teams_search (status, level, format),
  KEY idx_teams_owner (owner_id, created_at),
  CONSTRAINT fk_teams_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- الأعضاء: كابتن واحد مضمون بـ captain_slot / members, one captain via captain_slot
CREATE TABLE IF NOT EXISTS team_members(
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  team_id VARCHAR(40) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  role ENUM('captain','player') NOT NULL DEFAULT 'player',
  position ENUM('gk','def','mid','fwd') NULL,
  shirt_no TINYINT NULL,
  status ENUM('active','left','removed') NOT NULL DEFAULT 'active',
  captain_slot TINYINT NULL,
  joined_at BIGINT NOT NULL,
  UNIQUE KEY uniq_member (team_id, user_id),
  UNIQUE KEY uniq_captain (team_id, captain_slot),
  KEY idx_member_user (user_id, status),
  CONSTRAINT fk_tm_team FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
  CONSTRAINT fk_tm_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- منشورات البحث عن فريق أو لاعبين / finder posts
CREATE TABLE IF NOT EXISTS player_requests(
  id VARCHAR(40) NOT NULL PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  team_id VARCHAR(40) NULL,
  kind ENUM('looking_for_team','players_needed') NOT NULL,
  position ENUM('gk','def','mid','fwd') NULL,
  level ENUM('beginner','average','strong') NULL,
  format ENUM('5','7','11') NULL,
  location VARCHAR(160) NOT NULL DEFAULT '',
  days_mask TINYINT UNSIGNED NOT NULL DEFAULT 127,
  hour_from TINYINT NOT NULL DEFAULT 16,
  hour_to TINYINT NOT NULL DEFAULT 23,
  note VARCHAR(600) NOT NULL DEFAULT '',
  status ENUM('open','closed','expired') NOT NULL DEFAULT 'open',
  open_key VARCHAR(80) NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  expires_at BIGINT NULL,
  UNIQUE KEY uniq_pr_open (open_key),
  KEY idx_pr_search (kind, status, level, position),
  KEY idx_pr_area (status, location),
  CONSTRAINT fk_pr_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_pr_team FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- طلبات الانضمام والدعوات / join requests and invites
CREATE TABLE IF NOT EXISTS team_join_requests(
  id VARCHAR(40) NOT NULL PRIMARY KEY,
  team_id VARCHAR(40) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  initiated_by ENUM('player','team') NOT NULL,
  request_id VARCHAR(40) NULL,
  message VARCHAR(400) NOT NULL DEFAULT '',
  status ENUM('pending','approved','rejected','cancelled') NOT NULL DEFAULT 'pending',
  open_key VARCHAR(120) NULL,
  decided_by BIGINT UNSIGNED NULL,
  decided_at BIGINT NULL,
  created_at BIGINT NOT NULL,
  UNIQUE KEY uniq_jr_open (open_key),
  KEY idx_jr_team (team_id, status),
  KEY idx_jr_user (user_id, status),
  CONSTRAINT fk_jr_team FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
  CONSTRAINT fk_jr_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_jr_post FOREIGN KEY (request_id) REFERENCES player_requests(id) ON DELETE SET NULL,
  CONSTRAINT fk_jr_decider FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- التحديات / challenges
CREATE TABLE IF NOT EXISTS match_requests(
  id VARCHAR(40) NOT NULL PRIMARY KEY,
  from_team_id VARCHAR(40) NOT NULL,
  to_team_id VARCHAR(40) NOT NULL,
  format ENUM('5','7','11') NOT NULL,
  date CHAR(10) NOT NULL,
  hour INT NOT NULL,
  duration INT NOT NULL DEFAULT 1,
  stadium_id VARCHAR(40) NULL,
  level ENUM('beginner','average','strong') NOT NULL,
  note VARCHAR(400) NOT NULL DEFAULT '',
  status ENUM('pending','accepted','rejected','cancelled','expired') NOT NULL DEFAULT 'pending',
  open_key VARCHAR(120) NULL,
  created_at BIGINT NOT NULL,
  decided_at BIGINT NULL,
  UNIQUE KEY uniq_ch_open (open_key),
  KEY idx_ch_to (to_team_id, status, date),
  KEY idx_ch_from (from_team_id, status, date),
  CONSTRAINT fk_ch_from FOREIGN KEY (from_team_id) REFERENCES teams(id) ON DELETE CASCADE,
  CONSTRAINT fk_ch_to FOREIGN KEY (to_team_id) REFERENCES teams(id) ON DELETE CASCADE,
  CONSTRAINT fk_ch_stadium FOREIGN KEY (stadium_id) REFERENCES stadiums(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- المباريات / matches
CREATE TABLE IF NOT EXISTS matches(
  id VARCHAR(40) NOT NULL PRIMARY KEY,
  request_id VARCHAR(40) NULL,
  home_team_id VARCHAR(40) NOT NULL,
  away_team_id VARCHAR(40) NOT NULL,
  format ENUM('5','7','11') NOT NULL,
  date CHAR(10) NOT NULL,
  hour INT NOT NULL,
  duration INT NOT NULL DEFAULT 1,
  stadium_id VARCHAR(40) NULL,
  booking_id VARCHAR(40) NULL,
  status ENUM('scheduled','played','cancelled') NOT NULL DEFAULT 'scheduled',
  home_score TINYINT NULL,
  away_score TINYINT NULL,
  result_status ENUM('none','home_submitted','away_submitted','confirmed','disputed') NOT NULL DEFAULT 'none',
  home_confirmed_at BIGINT NULL,
  away_confirmed_at BIGINT NULL,
  home_slot VARCHAR(80) NULL,
  away_slot VARCHAR(80) NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE KEY uniq_mt_request (request_id),
  UNIQUE KEY uniq_mt_home_slot (home_slot),
  UNIQUE KEY uniq_mt_away_slot (away_slot),
  KEY idx_mt_home (home_team_id, date),
  KEY idx_mt_away (away_team_id, date),
  KEY idx_mt_status (status, date),
  CONSTRAINT fk_mt_request FOREIGN KEY (request_id) REFERENCES match_requests(id) ON DELETE SET NULL,
  CONSTRAINT fk_mt_home FOREIGN KEY (home_team_id) REFERENCES teams(id) ON DELETE CASCADE,
  CONSTRAINT fk_mt_away FOREIGN KEY (away_team_id) REFERENCES teams(id) ON DELETE CASCADE,
  CONSTRAINT fk_mt_stadium FOREIGN KEY (stadium_id) REFERENCES stadiums(id) ON DELETE SET NULL,
  CONSTRAINT fk_mt_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- تقييم اللاعبين بعد المباراة / player ratings
CREATE TABLE IF NOT EXISTS player_ratings(
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  match_id VARCHAR(40) NOT NULL,
  rater_id BIGINT UNSIGNED NOT NULL,
  rated_id BIGINT UNSIGNED NOT NULL,
  score TINYINT NOT NULL,
  note VARCHAR(300) NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  UNIQUE KEY uniq_prater (match_id, rater_id, rated_id),
  KEY idx_prated (rated_id, created_at),
  CONSTRAINT fk_prat_match FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
  CONSTRAINT fk_prat_rater FOREIGN KEY (rater_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_prat_rated FOREIGN KEY (rated_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- نتيجة محرك تقييم الفرق / team rating engine result
CREATE TABLE IF NOT EXISTS team_ratings(
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  match_id VARCHAR(40) NOT NULL,
  team_id VARCHAR(40) NOT NULL,
  peer_score TINYINT NULL,
  rating_before INT NOT NULL,
  rating_after INT NOT NULL,
  delta INT NOT NULL,
  level_before ENUM('beginner','average','strong') NOT NULL,
  level_after ENUM('beginner','average','strong') NOT NULL,
  created_at BIGINT NOT NULL,
  UNIQUE KEY uniq_tr_match (match_id, team_id),
  KEY idx_tr_team (team_id, created_at),
  CONSTRAINT fk_tr_match FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
  CONSTRAINT fk_tr_team FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- المحادثات / conversations
CREATE TABLE IF NOT EXISTS conversations(
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kind ENUM('player_captain','team_team') NOT NULL,
  pair_key VARCHAR(120) NOT NULL,
  team_id VARCHAR(40) NULL,
  match_id VARCHAR(40) NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at BIGINT NOT NULL,
  last_at BIGINT NOT NULL,
  UNIQUE KEY uniq_conv_pair (pair_key),
  KEY idx_conv_last (last_at),
  CONSTRAINT fk_conv_team FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
  CONSTRAINT fk_conv_match FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE SET NULL,
  CONSTRAINT fk_conv_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- أطراف المحادثة: هنا فحص الصلاحية / participants, where access is checked
CREATE TABLE IF NOT EXISTS conversation_participants(
  conversation_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  team_id VARCHAR(40) NULL,
  joined_at BIGINT NOT NULL,
  last_read_at BIGINT NULL,
  muted TINYINT NOT NULL DEFAULT 0,
  PRIMARY KEY (conversation_id, user_id),
  KEY idx_cp_user (user_id),
  CONSTRAINT fk_cp_conv FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
  CONSTRAINT fk_cp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- الرسائل / messages (الاسم messages محجوز لفورم التواصل، db.js:213)
CREATE TABLE IF NOT EXISTS conversation_messages(
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  conversation_id BIGINT UNSIGNED NOT NULL,
  sender_id BIGINT UNSIGNED NOT NULL,
  body TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  KEY idx_cm_conv (conversation_id, id),
  CONSTRAINT fk_cm_conv FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
  CONSTRAINT fk_cm_sender FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- الحظر / blocks
CREATE TABLE IF NOT EXISTS user_blocks(
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  blocker_id BIGINT UNSIGNED NOT NULL,
  blocked_id BIGINT UNSIGNED NOT NULL,
  created_at BIGINT NOT NULL,
  UNIQUE KEY uniq_block (blocker_id, blocked_id),
  KEY idx_blocked (blocked_id),
  CONSTRAINT fk_blk_by FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_blk_of FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- البلاغات / reports
CREATE TABLE IF NOT EXISTS reports(
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  reporter_id BIGINT UNSIGNED NOT NULL,
  target_type ENUM('user','team','message') NOT NULL,
  target_id VARCHAR(64) NOT NULL,
  reason ENUM('harassment','spam','fake','contact_info','other') NOT NULL,
  details VARCHAR(600) NOT NULL DEFAULT '',
  status ENUM('open','reviewed','actioned','dismissed') NOT NULL DEFAULT 'open',
  decided_by BIGINT UNSIGNED NULL,
  decided_at BIGINT NULL,
  created_at BIGINT NOT NULL,
  KEY idx_reports_queue (status, created_at),
  KEY idx_reports_target (target_type, target_id),
  CONSTRAINT fk_rep_by FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_rep_decider FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

**ملاحظتان تقنيتان / Two technical notes**

**بالعربي**

1. `captain_slot` و`open_key` و`home_slot` و`away_slot` أعمدة عادية يكتبها التطبيق، مش مولّدة، عشان TiDB (نفس سبب `ref_key` في `db.js:341-342`). القيمة `NULL` بتتكرر بلا حد، والقيمة النصية فريدة. التطبيق بيمسحها (يحطها `NULL`) لما الصف يقفل، فالقيد بيمنع «المفتوح» فقط.
2. `teams.rated_matches` عدّاد صريح، لأن قاعدة «المستوى مايتغيّرش قبل ٣ مباريات» محتاجة رقم مخزّن، وحسابه من `team_ratings` في كل طلب أبطأ.

**English**

1. `captain_slot`, `open_key`, `home_slot` and `away_slot` are ordinary columns written by the application, not generated, for the same TiDB reason as `ref_key` (`db.js:341-342`). `NULL` repeats without limit and a text value is unique. The application sets the column back to `NULL` when the row closes, so the constraint only ever blocks an open duplicate.
2. `teams.rated_matches` is an explicit counter, because the "level does not move before three matches" rule needs a stored number and recounting from `team_ratings` on every request would be slower.

---

## الملحق ب: فهرس الأدلة / Appendix B: evidence index

كل ادعاء في التقرير عن الكود القديم، ومكانه بالضبط. / Every claim about the existing code, with its exact location.

| الادعاء / Claim | الدليل / Evidence |
|---|---|
| لا إطار ويب، Node 22+، MySQL عبر mysql2 | `server/server.js:1-5`, `package.json` |
| الواجهة المبنية تُقدَّم من نفس الخادم | `server/server.js:12` |
| المخطط يُنشأ عند كل إقلاع | `server/db.js:89`, `server/db.js:421-423` |
| إضافة أعمدة عبر information_schema | `server/db.js:386-389` |
| دعم `DB_NO_FK` بتعبير نمطي | `server/db.js:401` |
| ممنوع الأعمدة المولّدة (TiDB) | `server/db.js:341-342` |
| جدول `messages` = فورم التواصل | `server/db.js:213`, `server/server.js:440`, `server/server.js:851`, `server/server.js:936` |
| جدول `notifications` = الإشعارات الذكية | `server/db.js:343-357` |
| قيد منع تكرار الإشعار | `server/db.js:354`, `server/notify.js:20` |
| `chat_threads` فريد على (لاعب، مالك) | `server/db.js:323` |
| المحادثة تبدأ من حساب لاعب فقط | `server/chat.js:47-48` |
| الرسايل بالـpolling مش WebSocket | `server/chat.js:3`, `frontend/src/pages/Messages.jsx:3` |
| تخزين الجلسة المجزّأ والكوكي | `server/server.js:130-138` |
| `needRole` هي أداة الصلاحيات الوحيدة | `server/server.js:140` |
| فحص CSRF على `/api` فقط | `server/server.js:410` |
| حدود المعدل في الذاكرة | `server/server.js:109-117` |
| معاملة الحجز وقفل المواعيد | `server/server.js:648-652`, `server/db.js:190-199` |
| `purgeData` و`FK_MAP` | `server/server.js:250-295` (`FK_MAP` في 258-266) |
| إشعار + push في دالة واحدة | `server/notify.js:13-29` |
| تذكير المباراة الدوري | `server/notify.js:75-103` |
| واجهة push العامة | `server/push.js:244` |
| تخزين الملفات بواجهة واحدة | `server/storage.js:1-20`, `server/server.js:15` |
| حد الصورة 1.8 ميجابايت | `server/server.js:778-780` |
| الترقيم المشترك | `server/server.js:307-325` |
| توصيات الملاعب | `server/server.js:1111-1136` |
| CSP و`connect-src` | `server/server.js:943-951` |
| لوحة الإدارة بكل الأقسام في استجابة واحدة | `server/server.js:832-866` |
| إيقاف حساب | `server/server.js:901` |
| خرائط المسارات والصلاحيات في الواجهة | `frontend/src/layouts/MainLayout.jsx:13-20`, `:42-43` |
| تحديث البيانات كل 20 ثانية | `frontend/src/context/StoreContext.jsx:18`, `:30` |
| الترجمة من قاموس وقت العرض | `frontend/src/i18n/translate.js:1-20` |
| رقم النسخة | `frontend/src/config.js:9` |
| 16 مجموعة و747 فحصاً | `README.md:103-107` |
| الاختبارات على MySQL عبر عميل mysql | `tests/sqlite-shim.js:1-14` |
| نمط اختبار الخادم عبر HTTP | `tests/api.test.js:1-30` |
| سياسة الإلغاء والاسترداد في ملف واحد | `policy.json`, `server/server.js:23` |

---

**آخر حاجة / Last note**

**بالعربي:** المشروع في الأرشيف المرفق لم يتغيّر بايت واحد. الخطة دي هي المخرج الوحيد. المرحلة ١ جاهزة للتنفيذ فور الموافقة، ومش هتلمس أي جدول أو ملف موجود غير سطر الترحيل في `db.js` وإضافة الجداول لـ`FK_MAP`.

**English:** The project in the attached archive is unchanged, byte for byte. This plan is the only output. Phase 1 is ready to execute on approval and touches no existing table or file beyond the migration call in `db.js` and the `FK_MAP` additions.
