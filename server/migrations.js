'use strict';
/* ============================================================================
   ترحيلات مرقّمة (Migrations) — تُطبَّق مرة واحدة وتُسجَّل في جدول schema_migrations.
   ----------------------------------------------------------------------------
   ليه ملف منفصل؟
   - المخطط القديم في server/db.js بيُنشأ عند كل تشغيل بـCREATE TABLE IF NOT EXISTS،
     وده آمن لكنه مش ترحيل: مفيش سجل للي اتطبّق ولا ترتيب. الملف ده بيضيف الطبقة الناقصة
     من غير ما يلمس الجداول الموجودة.
   - كل خطوة لها معرّف ثابت ومرتّب. لو المعرّف مش مسجّل، تتنفّذ جمله كلها وبعدين يتسجّل.
     كل الجمل CREATE TABLE IF NOT EXISTS، فإعادة التنفيذ بعد فشل في النص آمنة.
   - تُنادى من db.migrate() بعد حلقة SCHEMA مباشرة (server/db.js)، فقاعدة موجودة
     بتتحدّث عند الإقلاع من غير أي خطوة يدوية على قاعدة البيانات.
   - ممنوع هنا أي ALTER أو DROP على جدول موجود. جداول جديدة فقط.
   - ممنوع الأعمدة المولّدة (TiDB ما بيدعمهاش، نفس سبب ref_key في db.js).
     القيد «فريد وهو مفتوح فقط» بيتعمل بعمود مفتاح نصي NULL لما الصف يقفل:
     القيمة NULL بتتكرر بلا حد، والقيمة النصية لازم تكون فريدة.
   - القيود مكتوبة سطر لكل قيد بنفس شكل الجداول القديمة، عشان stripFk في db.js
     يقدر يشيلها في وضع DB_NO_FK=1.
   ========================================================================== */

/* جدول سجل الترحيلات — يُنشأ قبل أي خطوة. */
const LEDGER = `CREATE TABLE IF NOT EXISTS schema_migrations(
  id VARCHAR(120) NOT NULL PRIMARY KEY,
  applied_at BIGINT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

const STEPS = [
  {
    id: '001_community_core',
    title: 'جداول المجتمع والمباريات',
    sql: [
      /* ملف اللاعب: 1:1 مع users — الهوية تفضل في users، ده ملف شخصي فقط */
      `CREATE TABLE IF NOT EXISTS players(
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
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* الفرق */
      `CREATE TABLE IF NOT EXISTS teams(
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
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* الأعضاء: كابتن واحد مضمون بقيد فريد على (team_id, captain_slot) */
      `CREATE TABLE IF NOT EXISTS team_members(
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
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* منشورات البحث عن فريق أو عن لاعبين */
      `CREATE TABLE IF NOT EXISTS player_requests(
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
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* طلبات الانضمام والدعوات: صف واحد لكل (فريق، لاعب) وهو مفتوح */
      `CREATE TABLE IF NOT EXISTS team_join_requests(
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
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* التحديات بين فريقين */
      `CREATE TABLE IF NOT EXISTS match_requests(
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
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* المباريات: تحدي واحد = مباراة واحدة، وفريق واحد مايكونش في مباراتين في نفس الساعة */
      `CREATE TABLE IF NOT EXISTS matches(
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
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* تقييم اللاعبين بعد المباراة */
      `CREATE TABLE IF NOT EXISTS player_ratings(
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
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* نتيجة محرك تقييم الفرق: صف لكل فريق في كل مباراة */
      `CREATE TABLE IF NOT EXISTS team_ratings(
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
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* المحادثات: محادثة واحدة لكل زوج (لاعبين أو فريقين) عبر pair_key */
      `CREATE TABLE IF NOT EXISTS conversations(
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
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* أطراف المحادثة: هنا فحص الصلاحية وحالة القراءة */
      `CREATE TABLE IF NOT EXISTS conversation_participants(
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
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* رسايل المجتمع. الاسم messages محجوز لفورم التواصل في db.js، فده conversation_messages */
      `CREATE TABLE IF NOT EXISTS conversation_messages(
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        conversation_id BIGINT UNSIGNED NOT NULL,
        sender_id BIGINT UNSIGNED NOT NULL,
        body TEXT NOT NULL,
        created_at BIGINT NOT NULL,
        KEY idx_cm_conv (conversation_id, id),
        CONSTRAINT fk_cm_conv FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
        CONSTRAINT fk_cm_sender FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* الحظر */
      `CREATE TABLE IF NOT EXISTS user_blocks(
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        blocker_id BIGINT UNSIGNED NOT NULL,
        blocked_id BIGINT UNSIGNED NOT NULL,
        created_at BIGINT NOT NULL,
        UNIQUE KEY uniq_block (blocker_id, blocked_id),
        KEY idx_blocked (blocked_id),
        CONSTRAINT fk_blk_by FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT fk_blk_of FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* البلاغات */
      `CREATE TABLE IF NOT EXISTS reports(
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
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
    ]
  },
  {
    id: '002_match_slots',
    title: 'قفل مواعيد الفرق في المباريات',
    sql: [
      /* قفل موعد الفريق في المباراة: المفتاح الأساسي (team_id, date, hour) بيمنع
         فريق واحد من مباراتين في نفس الساعة، سواء كان صاحب الأرض أو الضيف.
         العمودين home_slot/away_slot في matches بيفضلوا كعلامة سريعة للعرض،
         لكن الضمان الحقيقي هنا لأن الفريق ممكن يكون home في مباراة وaway في تانية. */
      `CREATE TABLE IF NOT EXISTS match_slots(
        team_id VARCHAR(40) NOT NULL,
        date CHAR(10) NOT NULL,
        hour INT NOT NULL,
        match_id VARCHAR(40) NOT NULL,
        PRIMARY KEY (team_id, date, hour),
        KEY idx_ms_match (match_id),
        CONSTRAINT fk_ms_team FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
        CONSTRAINT fk_ms_match FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
    ]
  },
  {
    id: '003_platform_extras',
    title: 'تفضيلات الإشعارات، المهام المجدولة، تقييمات الملاعب، سجل النشاط',
    sql: [
      /* تفضيلات الإشعارات: صف واحد لكل مستخدم، وكل عمود فئة (1 = يستقبلها).
         مفيش صف = كل الفئات مفتوحة (نفس السلوك القديم بالحرف)، فالمستخدم القديم
         مايتأثرش بأي تغيير. إشعارات الحساب والأمان مش ضمن الفئات دي — بتوصل دايمًا. */
      `CREATE TABLE IF NOT EXISTS notification_prefs(
        user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
        booking TINYINT NOT NULL DEFAULT 1,
        reminder TINYINT NOT NULL DEFAULT 1,
        community TINYINT NOT NULL DEFAULT 1,
        message TINYINT NOT NULL DEFAULT 1,
        updated_at BIGINT NOT NULL,
        CONSTRAINT fk_np_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* المهام المجدولة (تذكيرات المباريات): صف في القاعدة بدل مؤقّت في الذاكرة.
         إعادة تشغيل الخادم مش بتضيّع المهمة — الصف بيفضل pending والworker بيلقطه
         أول ما يقوم. (kind, ref) فريد فالتسجيل مرتين لنفس التذكير مستحيل.
         الحالة running + locked_until بيمنعوا جهازين من تنفيذ نفس المهمة في نفس اللحظة. */
      `CREATE TABLE IF NOT EXISTS scheduled_jobs(
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        kind VARCHAR(40) NOT NULL,
        ref VARCHAR(120) NULL,
        run_at BIGINT NOT NULL,
        payload TEXT NOT NULL,
        status ENUM('pending','running','done','cancelled','missed') NOT NULL DEFAULT 'pending',
        attempts INT NOT NULL DEFAULT 0,
        locked_until BIGINT NULL,
        last_error VARCHAR(300) NOT NULL DEFAULT '',
        created_at BIGINT NOT NULL,
        done_at BIGINT NULL,
        UNIQUE KEY uniq_job_ref (kind, ref),
        KEY idx_jobs_due (status, run_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* تقييم اللاعب للملعب بعد ما يلعب فيه: مربوط بحجز مؤكد انتهى موعده،
         وصف واحد لكل حجز (uniq_review_booking). hidden للإشراف فقط. */
      `CREATE TABLE IF NOT EXISTS stadium_reviews(
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        stadium_id VARCHAR(40) NOT NULL,
        user_id BIGINT UNSIGNED NOT NULL,
        booking_id VARCHAR(40) NULL,
        rating TINYINT NOT NULL,
        comment VARCHAR(600) NOT NULL DEFAULT '',
        hidden TINYINT NOT NULL DEFAULT 0,
        created_at BIGINT NOT NULL,
        UNIQUE KEY uniq_review_booking (booking_id),
        KEY idx_reviews_stadium (stadium_id, hidden, created_at),
        KEY idx_reviews_user (user_id, created_at),
        CONSTRAINT fk_rv_stadium FOREIGN KEY (stadium_id) REFERENCES stadiums(id) ON DELETE CASCADE,
        CONSTRAINT fk_rv_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* سجل النشاط: كل إجراء إداري بيتسجل بمن عمله ووقته — للقراءة فقط، بدون تعديل أو حذف من الواجهة. */
      `CREATE TABLE IF NOT EXISTS activity_log(
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        actor_id BIGINT UNSIGNED NULL,
        action VARCHAR(60) NOT NULL,
        target_type VARCHAR(30) NOT NULL DEFAULT '',
        target_id VARCHAR(64) NOT NULL DEFAULT '',
        meta VARCHAR(600) NOT NULL DEFAULT '',
        created_at BIGINT NOT NULL,
        KEY idx_activity_time (created_at),
        KEY idx_activity_action (action, created_at),
        CONSTRAINT fk_al_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
    ]
  },
  {
    id: '004_owner_plans',
    title: 'خطط أصحاب الملاعب: Premium و Pay As You Go والعمولات',
    sql: [
      /* خطة صاحب الملعب: صف واحد لكل صاحب ملعب. مفيش صف = Pay As You Go (الافتراضي)،
         فالملّاك الموجودون قبل الترحيل ما بيتأثروش ولا محتاجين أي خطوة يدوية. */
      `CREATE TABLE IF NOT EXISTS owner_plans(
        user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
        plan_code ENUM('premium','payg') NOT NULL DEFAULT 'payg',
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        CONSTRAINT fk_op_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* فترات اشتراك Premium: صف لكل طلب اشتراك. الفترة بتبدأ وقت التأكيد (أو بعد نهاية
         الفترة الحالية لو تجديد) وبتنتهي لوحدها — مفيش أي مهمة مجدولة محتاجة تشيلها.
         starts_at/ends_at فاضيين لحد ما المسؤول يأكد استلام التحويل. */
      `CREATE TABLE IF NOT EXISTS owner_subscriptions(
        id VARCHAR(40) NOT NULL PRIMARY KEY,
        owner_id BIGINT UNSIGNED NOT NULL,
        plan_code VARCHAR(20) NOT NULL DEFAULT 'premium',
        amount INT NOT NULL,
        days INT NOT NULL DEFAULT 90,
        status ENUM('awaiting','submitted','paid','rejected','cancelled') NOT NULL DEFAULT 'awaiting',
        method VARCHAR(30) NULL,
        sender_ref VARCHAR(120) NOT NULL DEFAULT '',
        receipt_file VARCHAR(255) NULL,
        reject_reason VARCHAR(300) NOT NULL DEFAULT '',
        submitted_at BIGINT NULL,
        starts_at BIGINT NULL,
        ends_at BIGINT NULL,
        decided_by BIGINT UNSIGNED NULL,
        decided_at BIGINT NULL,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        KEY idx_os_owner (owner_id, status, created_at),
        KEY idx_os_period (owner_id, ends_at),
        CONSTRAINT fk_os_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* العمولات: صف واحد لكل حجز مؤهل (المفتاح الفريد بيمنع الحساب مرتين).
         amount_cents بالقرش = 10% من سعر الحجز بالضبط (150 جنيه ← 1500 قرش)، مفيش تقريب بيضيّع فلوس.
         status='waived' معناها الحجز كان جوّه فترة Premium مدفوعة: صف بيسجّل الإعفاء
         عشان الحجز ما يتفحصش كل مرة، وبيتعرض في التقرير كإعفاء مش كعمولة. */
      `CREATE TABLE IF NOT EXISTS owner_commissions(
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        owner_id BIGINT UNSIGNED NOT NULL,
        booking_id VARCHAR(40) NOT NULL,
        stadium_id VARCHAR(40) NOT NULL,
        stadium_name VARCHAR(160) NOT NULL DEFAULT '',
        booking_price INT NOT NULL,
        amount_cents INT NOT NULL,
        rate TINYINT NOT NULL DEFAULT 10,
        plan_at ENUM('premium','payg') NOT NULL,
        status ENUM('owed','settled','waived') NOT NULL DEFAULT 'owed',
        period_key CHAR(7) NOT NULL,
        subscription_id VARCHAR(40) NULL,
        slot_at BIGINT NOT NULL,
        created_at BIGINT NOT NULL,
        settled_at BIGINT NULL,
        settled_by BIGINT UNSIGNED NULL,
        UNIQUE KEY uniq_oc_booking (booking_id),
        KEY idx_oc_owner (owner_id, status, period_key),
        KEY idx_oc_slot (owner_id, slot_at),
        CONSTRAINT fk_oc_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT fk_oc_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
    ]
  },
  {
    id: '005_premium_paymob',
    title: 'دفع اشتراك Premium عبر Paymob (جدولان إضافيان فقط)',
    sql: [
      /* دفعات اشتراك Premium عبر البوابة: صف لكل محاولة دفع، مربوط بطلب الاشتراك.
         جدول مستقل عن payments لأن ذاك مربوط بحجز (booking_id NOT NULL)، والاشتراك مش حجز.
         نفس أعمدة الحالة والمفتاح اللي في payments عشان نفس منطق التحقق والتكرار يشتغل عليه. */
      `CREATE TABLE IF NOT EXISTS owner_sub_payments(
        id VARCHAR(40) NOT NULL PRIMARY KEY,
        subscription_id VARCHAR(40) NOT NULL,
        owner_id BIGINT UNSIGNED NOT NULL,
        amount_cents BIGINT NOT NULL,
        currency VARCHAR(8) NOT NULL DEFAULT 'EGP',
        status ENUM('pending','paid','failed','cancelled','expired','refunded') NOT NULL DEFAULT 'pending',
        mode VARCHAR(20) NOT NULL DEFAULT 'test',
        intention_id VARCHAR(120) NULL,
        paymob_order_id BIGINT NULL,
        client_secret VARCHAR(255) NULL,
        paymob_txn_id BIGINT NULL,
        failure_reason VARCHAR(300) NOT NULL DEFAULT '',
        review_note VARCHAR(300) NOT NULL DEFAULT '',
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        paid_at BIGINT NULL,
        KEY idx_osp_sub (subscription_id, status),
        KEY idx_osp_owner (owner_id, created_at),
        KEY idx_osp_order (paymob_order_id),
        CONSTRAINT fk_osp_sub FOREIGN KEY (subscription_id) REFERENCES owner_subscriptions(id) ON DELETE CASCADE,
        CONSTRAINT fk_osp_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      /* سجل أحداث البوابة لكل دفعة اشتراك: المفتاح الفريد (payment_id,event_key) هو مانع التكرار،
         فإعادة إرسال نفس الـ webhook ما بتفعّلش الاشتراك مرتين. */
      `CREATE TABLE IF NOT EXISTS owner_sub_payment_events(
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        payment_id VARCHAR(40) NOT NULL,
        event_key VARCHAR(120) NOT NULL,
        source VARCHAR(20) NOT NULL DEFAULT '',
        paymob_txn_id BIGINT NULL,
        success TINYINT NOT NULL DEFAULT 0,
        amount_cents BIGINT NULL,
        outcome VARCHAR(60) NOT NULL DEFAULT '',
        created_at BIGINT NOT NULL,
        UNIQUE KEY uniq_ospe_event (payment_id, event_key),
        KEY idx_ospe_created (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
    ]
  },
  {
    id: '006_login_otp',
    title: 'كود التحقق بالبريد عند الدخول (جدول إضافي واحد)',
    sql: [
      /* محاولة دخول واحدة = صف واحد. لا نخزّن الكود نفسه أبدًا:
         code_hash = SHA-256 لـ«الكود + السر العشوائي للمحاولة»، وchallenge_hash = SHA-256 لنفس السر.
         العميل بيمسك السر (challenge) وببعته مع الكود، فالخادم بيقدر يتحقق من غير ما يعرف الكود.
         حتى لو حد قرأ الجدول، مش هيقدر يستخرج كود ولا يعيد استخدام صف.
         attempts بيقفل الكود بعد عدد محاولات خاطئة (5 أرقام = 100 ألف احتمال بس، فالحد ده هو الحماية الحقيقية).
         used_at = null معناها لسه صالح؛ أي قيمة معناها اتستخدم/اتقفل. */
      `CREATE TABLE IF NOT EXISTS login_otps(
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        user_id BIGINT UNSIGNED NOT NULL,
        challenge_hash CHAR(64) NOT NULL,
        code_hash CHAR(64) NOT NULL,
        attempts TINYINT NOT NULL DEFAULT 0,
        max_attempts TINYINT NOT NULL DEFAULT 5,
        sends TINYINT NOT NULL DEFAULT 1,
        expires_at BIGINT NOT NULL,
        used_at BIGINT NULL,
        created_at BIGINT NOT NULL,
        last_sent_at BIGINT NOT NULL,
        ip VARCHAR(64) NOT NULL DEFAULT '',
        portal VARCHAR(16) NOT NULL DEFAULT '',
        UNIQUE KEY uniq_login_otp_challenge (challenge_hash),
        KEY idx_login_otp_user (user_id, created_at),
        KEY idx_login_otp_expiry (expires_at),
        CONSTRAINT fk_login_otp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
    ]
  }
];

/* تشغيل الترحيلات الناقصة بالترتيب. بيرجّع معرّفات اللي اتطبّق في الاستدعاء ده.
   db: { q, one, run } — نفس واجهة server/db.js.
   opts: { noFk, stripFk } — نفس منطق DB_NO_FK في db.js. */
async function run(db, opts = {}) {
  const noFk = opts.noFk !== undefined ? !!opts.noFk : String(process.env.DB_NO_FK || '') === '1';
  const stripFk = typeof opts.stripFk === 'function' ? opts.stripFk : (s => s);
  await db.run(LEDGER);
  const done = new Set((await db.q('SELECT id FROM schema_migrations')).map(r => r.id));
  const applied = [];
  for (const step of STEPS) {
    if (done.has(step.id)) continue;
    for (const stmt of step.sql) await db.run(noFk ? stripFk(stmt) : stmt);
    await db.run('INSERT INTO schema_migrations(id,applied_at) VALUES(?,?)', [step.id, Date.now()]);
    applied.push(step.id);
    console.log('[قاعدة البيانات] تم تطبيق الترحيل ' + step.id + ' — ' + step.title + ' (' + step.sql.length + ' جدول)');
  }
  return applied;
}

module.exports = { run, STEPS, LEDGER };
