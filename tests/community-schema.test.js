/* ============================================================================
   اختبار المرحلة 1: الترحيلات وجداول المجتمع (001_community_core).
   ----------------------------------------------------------------------------
   بيشتغل على خادم حقيقي وقاعدة MySQL حقيقية (زي باقي الاختبارات: DATA_DIR مؤقت
   وكل مجموعة بقاعدة مستقلة)، وبيثبت خمس حاجات:
     1. الجداول الـ14 + جداول المرحلة 10 الأربعة + سجل الترحيلات اتعملوا بكل أعمدتهم.
     2. الجداول القديمة (users, stadiums, bookings, booking_slots, notifications)
        أعمدتها زي ما هي بالحرف — يعني مفيش ALTER ولا DROP.
     3. كل قيد فريد بيمنع التكرار فعلاً (بنحاول ندخل صفوف مكررة ونتوقع رفض).
     4. المفاتيح الأجنبية شغالة، وحذف حساب من لوحة الإدارة بينضّف كل صفوف المجتمع
        (بمفاتيح أجنبية وبوضع DB_NO_FK=1 كذلك).
     5. إعادة التشغيل على نفس القاعدة ما بتغيّرش شيئًا (الترحيل بيتطبّق مرة واحدة).
   التشغيل: node --no-warnings tests/community-schema.test.js
   ========================================================================== */
/* اختبارات الدخول القديمة بتشتغل على مسار كلمة المرور فقط. خطوة كود البريد ليها ملف مستقل: tests/login-otp.test.js */
process.env.OTP_REQUIRED = '0';
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('./sqlite-shim');

const ADMIN_PW = 'Adm1nTest99', strong = 'Passw0rdX';
const dirA = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-schema-'));
const dirB = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-schema-nofk-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + JSON.stringify(x).slice(0, 200) : '')); };

/* ---------- قاعدة البيانات مباشرة (نفس shim باقي الاختبارات) ---------- */
function dbApi(dir) {
  const open = () => new DatabaseSync(path.join(dir, 'app.db'));
  const wrap = fn => (sql, ...a) => { const d = open(); try { return fn(d, sql, a); } finally { d.close(); } };
  return {
    all: wrap((d, sql, a) => d.prepare(sql).all(...a)),
    one: wrap((d, sql, a) => d.prepare(sql).get(...a)),
    run: wrap((d, sql, a) => d.prepare(sql).run(...a)),
    exec: wrap((d, sql) => { d.exec(sql); return null; }),
    /* ينفّذ جملة ويرجّع نص الخطأ لو فشلت (للتحقق من القيود) */
    err: (sql) => { const d = open(); try { d.exec(sql); return null; } catch (e) { return String((e && e.message) || e); } finally { d.close(); } }
  };
}

/* ---------- خادم حقيقي على القاعدة المؤقتة ---------- */
function start(dir, extraEnv) {
  const PORT = 3800 + Math.floor(Math.random() * 400);
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')], {
    env: Object.assign({}, process.env, { PORT, DATA_DIR: dir, ADMIN_PASSWORD: ADMIN_PW, OWNER_REG_LIMIT: '30', PAYMENT_DEMO: '0' }, extraEnv || {})
  });
  let log = '';
  srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  return { srv, port: PORT, get log() { return log; } };
}
async function waitUp(s, ms = 12000) {
  for (let i = 0; i < ms / 100; i++) { if (s.log.includes('http://localhost')) return true; await sleep(100); }
  return false;
}
function stop(s) { return new Promise(r => { if (!s.srv || s.srv.exitCode !== null) return r(); s.srv.once('exit', r); s.srv.kill('SIGKILL'); }); }

/* ---------- عميل HTTP بسيط بجلسة ---------- */
function client(port) {
  const c = {
    sid: '',
    async call(method, url, body) {
      const h = { 'Content-Type': 'application/json' }; if (c.sid) h.Cookie = 'sid=' + c.sid;
      const r = await fetch('http://localhost:' + port + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
      const sc = r.headers.get('set-cookie'); if (sc) { const m = sc.match(/sid=([a-f0-9]*)/); if (m) c.sid = m[1]; }
      let j = null; try { j = await r.json(); } catch (e) {}
      return { status: r.status, body: j };
    },
    get(u) { return c.call('GET', u); },
    post(u, b) { return c.call('POST', u, b === undefined ? {} : b); },
    del(u, b) { return c.call('DELETE', u, b === undefined ? {} : b); }
  };
  return c;
}

/* ---------- المتوقع ---------- */
const NEW_TABLES = ['activity_log', 'conversation_messages', 'conversation_participants', 'conversations', 'match_requests', 'match_slots', 'matches', 'notification_prefs', 'player_ratings', 'player_requests', 'players', 'reports', 'scheduled_jobs', 'schema_migrations', 'stadium_reviews', 'team_join_requests', 'team_members', 'team_ratings', 'teams', 'user_blocks'];

const COLS = {
  players: ['user_id', 'position', 'level', 'format', 'location', 'days_mask', 'hour_from', 'hour_to', 'bio', 'avatar_key', 'visibility', 'looking', 'created_at', 'updated_at'],
  notification_prefs: ['user_id', 'booking', 'reminder', 'community', 'message', 'updated_at'],
  scheduled_jobs: ['id', 'kind', 'ref', 'run_at', 'payload', 'status', 'attempts', 'locked_until', 'last_error', 'created_at', 'done_at'],
  stadium_reviews: ['id', 'stadium_id', 'user_id', 'booking_id', 'rating', 'comment', 'hidden', 'created_at'],
  activity_log: ['id', 'actor_id', 'action', 'target_type', 'target_id', 'meta', 'created_at'],
  teams: ['id', 'owner_id', 'name', 'description', 'location', 'level', 'rating', 'rated_matches', 'format', 'size', 'logo_key', 'status', 'created_at', 'updated_at'],
  team_members: ['id', 'team_id', 'user_id', 'role', 'position', 'shirt_no', 'status', 'captain_slot', 'joined_at'],
  player_requests: ['id', 'user_id', 'team_id', 'kind', 'position', 'level', 'format', 'location', 'days_mask', 'hour_from', 'hour_to', 'note', 'status', 'open_key', 'created_at', 'updated_at', 'expires_at'],
  team_join_requests: ['id', 'team_id', 'user_id', 'initiated_by', 'request_id', 'message', 'status', 'open_key', 'decided_by', 'decided_at', 'created_at'],
  match_requests: ['id', 'from_team_id', 'to_team_id', 'format', 'date', 'hour', 'duration', 'stadium_id', 'level', 'note', 'status', 'open_key', 'created_at', 'decided_at'],
  match_slots: ['team_id', 'date', 'hour', 'match_id'],
  matches: ['id', 'request_id', 'home_team_id', 'away_team_id', 'format', 'date', 'hour', 'duration', 'stadium_id', 'booking_id', 'status', 'home_score', 'away_score', 'result_status', 'home_confirmed_at', 'away_confirmed_at', 'home_slot', 'away_slot', 'created_at', 'updated_at'],
  player_ratings: ['id', 'match_id', 'rater_id', 'rated_id', 'score', 'note', 'created_at'],
  team_ratings: ['id', 'match_id', 'team_id', 'peer_score', 'rating_before', 'rating_after', 'delta', 'level_before', 'level_after', 'created_at'],
  conversations: ['id', 'kind', 'pair_key', 'team_id', 'match_id', 'created_by', 'created_at', 'last_at'],
  conversation_participants: ['conversation_id', 'user_id', 'team_id', 'joined_at', 'last_read_at', 'muted'],
  conversation_messages: ['id', 'conversation_id', 'sender_id', 'body', 'created_at'],
  user_blocks: ['id', 'blocker_id', 'blocked_id', 'created_at'],
  reports: ['id', 'reporter_id', 'target_type', 'target_id', 'reason', 'details', 'status', 'decided_by', 'decided_at', 'created_at'],
  schema_migrations: ['id', 'applied_at']
};

/* الجداول القديمة: الأعمدة زي ما هي في server/db.js بالحرف — أي ALTER كان هيظهر هنا */
const OLD_COLS = {
  users: ['id', 'name', 'email', 'phone', 'role', 'pass_hash', 'created_at', 'status', 'email_verified'],
  stadiums: ['id', 'owner_id', 'name', 'location', 'location_ar', 'type', 'type_label', 'players', 'price', 'rating', 'features', 'images', 'bookable', 'published', 'open_hour', 'close_hour', 'surface', 'size', 'description', 'created_at', 'updated_at', 'lat', 'lng', 'instapay_number', 'instapay_on', 'vodafone_number', 'vodafone_on', 'paymob_on'],
  bookings: ['id', 'user_id', 'stadium_id', 'date', 'hour', 'duration', 'price', 'name', 'phone', 'notes', 'status', 'created_at', 'cancelled_at', 'cancelled_by', 'cancel_reason', 'hold_expires_at', 'verify_code', 'pay_method', 'paid_at', 'refund_amount', 'refund_status', 'cancel_req_at', 'cancel_req_reason', 'cancel_req_status', 'deduction_amount', 'deduction_note'],
  booking_slots: ['stadium_id', 'date', 'hour', 'booking_id'],
  notifications: ['id', 'user_id', 'type', 'title', 'body', 'link', 'ref', 'ref_key', 'read_at', 'created_at']
};

const colsOf = (db, t) => db.all("SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION", t).map(r => r.c);
const tablesOf = db => db.all("SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE'").map(r => r.t);
const uniquesOf = db => db.all("SELECT TABLE_NAME t, INDEX_NAME i, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) c FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND NON_UNIQUE=0 GROUP BY TABLE_NAME, INDEX_NAME");
const fksOf = db => db.all("SELECT TABLE_NAME t, COLUMN_NAME c, REFERENCED_TABLE_NAME r FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL");

/* ---------- بيانات أساسية: مستخدمون وفرق ---------- */
function seedUsers(db) {
  const t = Date.now();
  const u = (id, email, role) => `INSERT INTO users(id,name,email,phone,role,pass_hash,created_at) VALUES(${id},'User ${id}','${email}','0101111222${id % 10}','${role}','x',${t});`;
  db.exec(u(101, 'u1@t.com', 'user') + u(102, 'u2@t.com', 'user') + u(103, 'u3@t.com', 'user') + u(104, 'u4@t.com', 'user'));
  db.exec(`INSERT INTO teams(id,owner_id,name,location,level,format,size,created_at,updated_at) VALUES('TM-A',101,'Alpha','Sohag','average','7',7,${t},${t}),('TM-B',102,'Beta','Sohag','strong','5',5,${t},${t});`);
}

(async () => {
  /* ======================= 1) خادم حقيقي + الترحيل ======================= */
  let A = start(dirA);
  ok('الخادم اشتغل على قاعدة جديدة', await waitUp(A), A.log.slice(-200));
  let db = dbApi(dirA);

  const tables = tablesOf(db);
  const missing = NEW_TABLES.filter(t => !tables.includes(t));
  ok('كل جداول المجتمع الـ20 موجودة', missing.length === 0, missing);
  ok('الترحيلات مسجّلة بالترتيب مرة واحدة', db.all('SELECT id FROM schema_migrations ORDER BY id').map(r => r.id).join(',') === '001_community_core,002_match_slots,003_platform_extras,004_owner_plans,005_premium_paymob,006_login_otp', db.all('SELECT id FROM schema_migrations'));

  for (const t of Object.keys(COLS)) {
    const got = colsOf(db, t), want = COLS[t];
    ok('أعمدة ' + t + ' زي التصميم', got.join(',') === want.join(','), got.join(',') === want.join(',') ? undefined : { got, want });
  }

  /* الجداول القديمة ما اتغيّرتش */
  for (const t of Object.keys(OLD_COLS)) {
    const got = colsOf(db, t), want = OLD_COLS[t];
    ok('أعمدة ' + t + ' القديمة زي ما هي (مفيش ALTER)', got.join(',') === want.join(','), got.join(',') === want.join(',') ? undefined : { got, want });
  }
  ok('عدد الجداول القديمة زي ما هو (19)', ['users', 'sessions', 'owner_codes', 'stadiums', 'bookings', 'booking_slots', 'stadium_blocks', 'messages', 'trust_events', 'auth_tokens', 'file_blobs', 'manual_payments', 'payments', 'payment_events', 'chat_threads', 'chat_messages', 'notifications', 'push_subs', 'meta'].every(t => tables.includes(t)));

  /* ======================= 2) القيود الفريدة ======================= */
  seedUsers(db);
  const t = Date.now();

  ok('عضوية الفريق بتتقبل', db.err(`INSERT INTO team_members(team_id,user_id,role,captain_slot,joined_at) VALUES('TM-A',101,'captain',1,${t})`) === null);
  ok('كابتن تاني لنفس الفريق مرفوض', /Duplicate entry/i.test(db.err(`INSERT INTO team_members(team_id,user_id,role,captain_slot,joined_at) VALUES('TM-A',102,'captain',1,${t})`) || ''));
  ok('عضوية مكررة لنفس اللاعب مرفوضة', /Duplicate entry/i.test(db.err(`INSERT INTO team_members(team_id,user_id,role,captain_slot,joined_at) VALUES('TM-A',101,'player',NULL,${t})`) || ''));
  ok('لاعب عادي تاني في نفس الفريق بيتقبل', db.err(`INSERT INTO team_members(team_id,user_id,role,captain_slot,joined_at) VALUES('TM-A',102,'player',NULL,${t})`) === null);
  ok('كابتن لفريق تاني بيتقبل', db.err(`INSERT INTO team_members(team_id,user_id,role,captain_slot,joined_at) VALUES('TM-B',102,'captain',1,${t})`) === null);

  ok('اسم فريق مكرر مرفوض', /Duplicate entry/i.test(db.err(`INSERT INTO teams(id,owner_id,name,created_at,updated_at) VALUES('TM-C',103,'Alpha',${t},${t})`) || ''));

  const pr = (id, key) => `INSERT INTO player_requests(id,user_id,kind,open_key,created_at,updated_at) VALUES('${id}',103,'looking_for_team',${key === null ? 'NULL' : `'${key}'`},${t},${t})`;
  ok('منشور بحث مفتوح بيتقبل', db.err(pr('PR-1', 'u:3')) === null);
  ok('منشورين مفتوحين لنفس اللاعب مرفوض', /Duplicate entry/i.test(db.err(pr('PR-2', 'u:3')) || ''));
  ok('منشورين مقفولين (open_key = NULL) بيتقبلوا', db.err(pr('PR-3', null)) === null && db.err(pr('PR-4', null)) === null);

  const jr = (id, key) => `INSERT INTO team_join_requests(id,team_id,user_id,initiated_by,open_key,created_at) VALUES('${id}','TM-A',103,'player',${key === null ? 'NULL' : `'${key}'`},${t})`;
  ok('طلب انضمام مفتوح بيتقبل', db.err(jr('JR-1', 't:TM-A:u:3')) === null);
  ok('طلب انضمام مكرر لنفس (فريق، لاعب) مرفوض', /Duplicate entry/i.test(db.err(jr('JR-2', 't:TM-A:u:3')) || ''));
  ok('طلب تاني بعد ما الأول يتقفل بيتقبل', db.err(`UPDATE team_join_requests SET open_key=NULL, status='rejected' WHERE id='JR-1'`) === null && db.err(jr('JR-3', 't:TM-A:u:3')) === null);

  const ch = (id, key) => `INSERT INTO match_requests(id,from_team_id,to_team_id,format,date,hour,level,open_key,created_at) VALUES('${id}','TM-A','TM-B','7','2026-12-20',19,'average',${key === null ? 'NULL' : `'${key}'`},${t})`;
  ok('تحدي مفتوح بيتقبل', db.err(ch('CH-1', 'p:TM-A:TM-B:2026-12-20:19')) === null);
  ok('تحدي مكرر لنفس الفريقين والموعد مرفوض', /Duplicate entry/i.test(db.err(ch('CH-2', 'p:TM-A:TM-B:2026-12-20:19')) || ''));

  const mt = (id, req, home, away, hs, as) => `INSERT INTO matches(id,request_id,home_team_id,away_team_id,format,date,hour,home_slot,away_slot,created_at,updated_at) VALUES('${id}',${req ? `'${req}'` : 'NULL'},'${home}','${away}','7','2026-12-20',19,${hs ? `'${hs}'` : 'NULL'},${as ? `'${as}'` : 'NULL'},${t},${t})`;
  ok('مباراة من تحدي مقبول بتتقبل', db.err(mt('MT-1', 'CH-1', 'TM-A', 'TM-B', 't:TM-A:2026-12-20:19', 't:TM-B:2026-12-20:19')) === null);
  ok('مباراتين من نفس التحدي مرفوض', /Duplicate entry/i.test(db.err(mt('MT-2', 'CH-1', 'TM-A', 'TM-B', null, null)) || ''));
  ok('فريق في مباراتين في نفس الساعة مرفوض', /Duplicate entry/i.test(db.err(mt('MT-3', null, 'TM-A', 'TM-C', 't:TM-A:2026-12-20:19', null)) || ''));
  ok('مباراة تانية بنفس الفريقين في موعد مختلف بتتقبل', db.err(mt('MT-4', null, 'TM-A', 'TM-B', 't:TM-A:2026-12-21:20', 't:TM-B:2026-12-21:20')) === null);

  const conv = (id, key) => `INSERT INTO conversations(id,kind,pair_key,created_by,created_at,last_at) VALUES(${id},'player_captain','${key}',101,${t},${t})`;
  ok('محادثة زوج بيتقبل', db.err(conv(1, 'u:1:u:2')) === null);
  ok('محادثة تانية لنفس الزوج مرفوضة', /Duplicate entry/i.test(db.err(conv(2, 'u:1:u:2')) || ''));

  ok('تقييم لاعب بيتقبل', db.err(`INSERT INTO player_ratings(match_id,rater_id,rated_id,score,created_at) VALUES('MT-1',101,102,4,${t})`) === null);
  ok('نفس التقييم مكرر مرفوض', /Duplicate entry/i.test(db.err(`INSERT INTO player_ratings(match_id,rater_id,rated_id,score,created_at) VALUES('MT-1',101,102,5,${t})`) || ''));
  ok('تقييم فريق بيتقبل', db.err(`INSERT INTO team_ratings(match_id,team_id,rating_before,rating_after,delta,level_before,level_after,created_at) VALUES('MT-1','TM-A',1000,1016,16,'average','average',${t})`) === null);
  ok('تقييم نفس الفريق في نفس المباراة مكرر مرفوض', /Duplicate entry/i.test(db.err(`INSERT INTO team_ratings(match_id,team_id,rating_before,rating_after,delta,level_before,level_after,created_at) VALUES('MT-1','TM-A',1000,1016,16,'average','average',${t})`) || ''));

  ok('حظر بيتقبل', db.err(`INSERT INTO user_blocks(blocker_id,blocked_id,created_at) VALUES(101,102,${t})`) === null);
  ok('نفس الحظر مكرر مرفوض', /Duplicate entry/i.test(db.err(`INSERT INTO user_blocks(blocker_id,blocked_id,created_at) VALUES(101,102,${t})`) || ''));

  /* ======================= 3) المفاتيح الأجنبية ======================= */
  const fks = fksOf(db);
  ok('مفاتيح أجنبية للمجتمع موجودة', fks.filter(f => ['teams', 'matches', 'conversations'].includes(f.t)).length >= 8, fks.length);
  ok('لاعب بعضوية فريق مش موجود مرفوض', /foreign key|Cannot add/i.test(db.err(`INSERT INTO team_members(team_id,user_id,role,joined_at) VALUES('TM-NOPE',101,'player',${t})`) || ''));
  ok('ملف لاعب لمستخدم مش موجود مرفوض', /foreign key|Cannot add/i.test(db.err(`INSERT INTO players(user_id,created_at,updated_at) VALUES(999,${t},${t})`) || ''));
  const delRule = db.one("SELECT DELETE_RULE r FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME='fk_mt_booking'");
  ok('ربط المباراة بالحجز SET NULL (الحجز مايتأثرش)', delRule && String(delRule.r).toUpperCase() === 'SET NULL', delRule);

  /* ======================= 4) حذف حساب من لوحة الإدارة ======================= */
  async function deleteAccount(port, dirPath, label) {
    const d = dbApi(dirPath);
    const admin = client(port);
    const login = await admin.post('/api/login', { email: 'admin@3almelshabab.com', password: ADMIN_PW });
    ok(label + ': دخول المسؤول', login.status === 200, login.status);

    /* لاعب 9 مالك فريق TM-9 وعضو في TM-A، وعنده تحدي ومباراة وتقييمات ومحادثة ورسالة وحظر وبلاغ */
    const ts = Date.now();
    d.exec(`INSERT INTO users(id,name,email,phone,role,pass_hash,created_at) VALUES(109,'P9','p9@t.com','01099998888','user','x',${ts});`);
    d.exec(`INSERT INTO players(user_id,position,created_at,updated_at) VALUES(109,'mid',${ts},${ts});`);
    d.exec(`INSERT INTO teams(id,owner_id,name,created_at,updated_at) VALUES('TM-9',109,'Nine',${ts},${ts});`);
    d.exec(`INSERT INTO team_members(team_id,user_id,role,captain_slot,joined_at) VALUES('TM-9',109,'captain',1,${ts});`);
    d.exec(`INSERT INTO team_join_requests(id,team_id,user_id,initiated_by,open_key,created_at) VALUES('JR-9','TM-9',109,'player','t:TM-9:u:9',${ts});`);
    d.exec(`INSERT INTO player_requests(id,user_id,team_id,kind,open_key,created_at,updated_at) VALUES('PR-9',109,'TM-9','players_needed','t:TM-9',${ts},${ts});`);
    d.exec(`INSERT INTO match_requests(id,from_team_id,to_team_id,format,date,hour,level,open_key,created_at) VALUES('CH-9','TM-9','TM-A','7','2026-12-22',20,'average','p:TM-9:TM-A:2026-12-22:20',${ts});`);
    d.exec(`INSERT INTO matches(id,request_id,home_team_id,away_team_id,format,date,hour,home_slot,away_slot,created_at,updated_at) VALUES('MT-9','CH-9','TM-9','TM-A','7','2026-12-22',20,'t:TM-9:2026-12-22:20','t:TM-A:2026-12-22:20',${ts},${ts});`);
    d.exec(`INSERT INTO match_slots(team_id,date,hour,match_id) VALUES('TM-9','2026-12-22',20,'MT-9'),('TM-A','2026-12-22',20,'MT-9');`);
    d.exec(`INSERT INTO player_ratings(match_id,rater_id,rated_id,score,created_at) VALUES('MT-9',109,101,5,${ts});`);
    d.exec(`INSERT INTO team_ratings(match_id,team_id,rating_before,rating_after,delta,level_before,level_after,created_at) VALUES('MT-9','TM-9',1000,1016,16,'average','average',${ts});`);
    d.exec(`INSERT INTO conversations(id,kind,pair_key,team_id,created_by,created_at,last_at) VALUES(90,'team_team','t:TM-9:t:TM-A','TM-9',109,${ts},${ts});`);
    d.exec(`INSERT INTO conversation_participants(conversation_id,user_id,joined_at) VALUES(90,109,${ts}),(90,101,${ts});`);
    d.exec(`INSERT INTO conversation_messages(conversation_id,sender_id,body,created_at) VALUES(90,109,'hello',${ts});`);
    d.exec(`INSERT INTO user_blocks(blocker_id,blocked_id,created_at) VALUES(109,101,${ts});`);
    d.exec(`INSERT INTO reports(reporter_id,target_type,target_id,reason,created_at) VALUES(109,'user','1','spam',${ts});`);

    const r = await admin.del('/api/admin/users/109', {});
    ok(label + ': حذف الحساب نجح', r.status === 200, r.body);

    const left = {};
    const checks = [
      ['players', 'user_id', 109], ['teams', 'owner_id', 109],
      ['team_members', 'team_id', 'TM-9'], ['team_members', 'user_id', 109],
      ['team_join_requests', 'team_id', 'TM-9'], ['player_requests', 'team_id', 'TM-9'],
      ['match_requests', 'from_team_id', 'TM-9'], ['match_requests', 'to_team_id', 'TM-9'],
      ['matches', 'home_team_id', 'TM-9'], ['matches', 'away_team_id', 'TM-9'], ['match_slots', 'team_id', 'TM-9'],
      ['player_ratings', 'rater_id', 109], ['team_ratings', 'team_id', 'TM-9'],
      ['conversations', 'created_by', 109], ['conversation_participants', 'user_id', 109],
      ['conversation_messages', 'sender_id', 109], ['user_blocks', 'blocker_id', 109], ['reports', 'reporter_id', 109]
    ];
    for (const [tbl, col, val] of checks) left[tbl + '.' + col] = d.one('SELECT COUNT(*) n FROM ' + tbl + ' WHERE ' + col + '=?', val).n;
    ok(label + ': مفيش صف يتيم في أي جدول مجتمعي', Object.values(left).every(n => n === 0), left);
    ok(label + ': المستخدم نفسه اتحذف', d.one('SELECT COUNT(*) n FROM users WHERE id=109').n === 0);
    ok(label + ': مفيش رسايل بقت بدون محادثة', d.one('SELECT COUNT(*) n FROM conversation_messages WHERE conversation_id NOT IN (SELECT id FROM conversations)').n === 0);
    ok(label + ': مفيش محادثة بقت بدون أطراف', d.one('SELECT COUNT(*) n FROM conversations WHERE id NOT IN (SELECT conversation_id FROM conversation_participants)').n === 0);
  }

  await deleteAccount(A.port, dirA, 'مفاتيح أجنبية');

  /* ======================= 5) إعادة التشغيل: مفيش تكرار ======================= */
  const before = tablesOf(db).sort().join(',');
  await stop(A);
  A = start(dirA);
  ok('الخادم اشتغل تاني على نفس القاعدة', await waitUp(A), A.log.slice(-200));
  db = dbApi(dirA);
  ok('إعادة التشغيل ما غيّرتش الجداول', tablesOf(db).sort().join(',') === before);
  ok('الترحيل ما اتسجلش مرتين', db.one('SELECT COUNT(*) n FROM schema_migrations').n === 6, db.one('SELECT COUNT(*) n FROM schema_migrations'));
  ok('إعادة التشغيل ما فيها أخطاء', !/\[خطأ 500\]|Unhandled|ER_/i.test(A.log), A.log.slice(-300));
  await stop(A);

  /* ======================= 6) وضع DB_NO_FK=1 ======================= */
  let B = start(dirB, { DB_NO_FK: '1' });
  ok('الخادم اشتغل في وضع DB_NO_FK', await waitUp(B), B.log.slice(-200));
  let dbB = dbApi(dirB);
  ok('كل الجداول موجودة في وضع DB_NO_FK', NEW_TABLES.every(t => tablesOf(dbB).includes(t)));
  ok('مفيش مفاتيح أجنبية في وضع DB_NO_FK', fksOf(dbB).length === 0, fksOf(dbB).length);
  /* نفس بيانات الأساس عشان اختبار الحذف يشتغل */
  dbB = dbApi(dirB);
  seedUsers(dbB);
  await deleteAccount(B.port, dirB, 'بدون مفاتيح أجنبية');
  await stop(B);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERR', e); process.exit(1); });
