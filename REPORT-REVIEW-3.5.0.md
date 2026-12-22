# Code review — 3alm / عالم الشباب 3.5.0

**What was reviewed:** the full 3.5.0 tree (`3alm-community-3.5.0-821f5d49.zip`) — `server/*.js` (29 files, ~9k lines), `frontend/src` (React, ~60 files), the four numbered migrations, and the 38 test files.
**How:** read every server module end to end, then verified the money- and scheduling-critical findings against a real running server on a real MySQL database (not by reading alone). Two of the findings below were reproduced as failing HTTP requests before being fixed.

**Verdict:** the code is in good shape. Authorization is consistent, the money paths are server-computed and idempotent, and the concurrency guards are real (unique keys plus `FOR UPDATE`, not just `if` checks). There is **no critical finding**: nothing here lets an outsider take over an account, read another user's data, or move money. The two high items are one design gap and one log leak; both are small.

| # | Severity | Area | Status |
|---|---|---|---|
| H1 | High | A community match does not reserve the pitch it is scheduled on | open — needs a product decision |
| H2 | High | Login tokens and OTP codes printed in full to the server log | **fixed** |
| M1 | Medium | A multi-hour match only locked its first hour | **fixed** |
| M2 | Medium | Commission is never accrued for bookings created more than 90 days ago | open |
| M3 | Medium | Two expiry sweeps run on every single API request | open |
| M4 | Medium | `accrue()` runs one query per booking, up to 500 per run | open |
| L1 | Low | A malformed cookie header returns 500 and logs a stack trace | **fixed** |
| L2 | Low | `?after=` with a non-number returns 500 (community + site chat) | open |
| L3 | Low | A scheduled job with no `ref` bypasses the duplicate guard | open (latent) |
| L4 | Low | Last-minute bookings get a reminder that says "one hour left" | open |
| L5 | Low | Owner stats count unpaid/expired bookings as cancelled | open |
| L6 | Low | Rate limits live in process memory, so a deploy resets them | open |
| L7 | Low | Rating update is absolute, so two simultaneous results lose one delta | open |
| L8 | Low | `npm run test:all` is not self-contained: the storage test needs a server started by hand | open |

---

## High

### H1. A match does not reserve the pitch it is scheduled on

`server/challenges.js:106-118` (accept), `server/server.js:722-726` (booking), `server/db.js:190-200` (`booking_slots`).

Accepting a challenge writes a `matches` row with `stadium_id`, the date and the hour — and nothing else. `booking_slots`, the table that actually makes a pitch unavailable, is never written. The booking route only checks `booking_slots` and `stadium_blocks`, so it has no idea a match is on that pitch.

What can go wrong in one sentence: a player books and pays for the 18:00 slot on a pitch where two community teams already have a confirmed 18:00 match, and both groups turn up.

Reproduced: with a match accepted at Arena One 18:00, `POST /api/bookings` for the same pitch, date and hour returned **201** and created the booking. The `matches.booking_id` column already exists with a foreign key to `bookings`, so the link was designed and never wired.

Fix (needs a decision, so not in this patch): when a challenge is accepted with a stadium, either create the booking for that slot through the same code path as `POST /api/bookings`, or — cheaper — reject the accept when the slot is taken and reject a booking when a match holds that slot. Which one depends on who pays for the pitch in a community match, which is a product call.

### H2. Login tokens and OTP codes printed in full to the server log — FIXED

`server/mail.js:51-52`, `server/sms.js:11,26`.

When no email provider is configured (the state the server itself announces at boot: `[البريد] غير مُهيأ — الرسائل تُطبع في سجل الخادم فقط`), the whole message body is printed to the log — including the password-reset link and the email-verification link. The SMS path prints the 6-digit OTP the same way.

What can go wrong in one sentence: anyone who can read the deploy log (a Railway project member, a log drain, a shared screen) can take over any account by using a reset link that was never meant to leave the server.

This is inert while Resend/Brevo/SMTP is configured, but it is the default state on a fresh deploy and it was this project's state before Brevo — and it is exactly the state you get back by removing the key.

Fix: `mail.redact()` masks tokens in query strings, in `/reset/…` and `/verify-email/…` paths, and in any long hex/base64 run before printing; `sms.js` masks any 6-digit code. Recipient and subject still print, so the log still says a mail was attempted and to whom.

The full text is still available deliberately: `MAIL_LOG_TOKENS=1` restores it, for local debugging and for the project's own `tests/email.test.js`, which reads the link out of the log. The default in any deployment is redacted; the flag is documented in `.env.example` and must not be set on Railway. Covered by six new checks.

---

## Medium

### M1. A multi-hour match only locked its first hour — FIXED

`server/challenges.js:109-118`.

`match_slots` has `PRIMARY KEY (team_id, date, hour)` and the accept path inserted exactly one row per team — the start hour. A 3-hour match at 18:00 left 19:00 and 20:00 open, so the same two teams could be committed to two overlapping matches, on two pitches.

Reproduced: match 1 accepted at 18:00 for 3 hours; a second challenge at 19:00 for the same two teams was accepted (`200`) and created a second match.

Fix: insert a slot for every hour of the duration, for both teams. Cancelling already deletes by `match_id`, so release stays correct. Also added `hour + duration > 24` rejection — a challenge at 23:00 for 3 hours used to write slots at hours 24 and 25. Covered by six new checks, including that 21:00 (right after the match) is still bookable.

### M2. Commission is never accrued for bookings created more than 90 days ago

`server/plans.js:33,108,113,115`.

`accrue()` only scans bookings with `created_at >= now - 90 days`. Eligibility, though, is decided at the *slot* time and requires payment. A booking made 100 days ago for a slot 95 days ago whose manual transfer is confirmed today is therefore never seen, and no commission row is ever written for it.

What can go wrong: the platform quietly loses its 10% on late-confirmed old bookings, with nothing in any report showing the gap.

Fix (needs care, so not patched): key the scan window on `slot_at`/`paid_at` instead of `created_at`, or keep `created_at` but add an "unpaid bookings older than the window" pass. Add an index on `bookings(created_at)` either way.

### M3. Two expiry sweeps run on every API request

`server/server.js:492` — `await manual.expireHolds(); await pay.expireStale();` sits at the top of `api()`, so it runs before every route, including `GET /api/me`, `/api/stats`, `/api/slots` — which the frontend polls every 20 seconds from every open tab.

`expireHolds()` is a join over `bookings` × `manual_payments`; `expireStale()` is a `SELECT 1 … LIMIT 1` when payments are off. Both already have a 30-second interval (`manual.js:60`, `payments.js:44`), so the per-request call buys nothing.

Fix: drop the per-request calls and keep the interval, or call them only from the payment routes that need a fresh hold state.

### M4. `accrue()` runs one query per booking

`server/plans.js:119-133` — for each candidate booking it calls `coveringSub()` (a separate `SELECT` on `owner_subscriptions`), then an `INSERT IGNORE`. Up to 500 rows means up to 1,000 round trips per run, every 5 minutes, plus on every owner dashboard load (`plans.js:196`).

Fix: fetch the owner's paid subscriptions once per run and resolve coverage in memory; the subscription list per owner is tiny.

---

## Low

### L1. Malformed cookie header → 500 — FIXED

`server/server.js:129` (now `:131`). `decodeURIComponent` threw `URIError` on `sid=%E0%A4%A`, which escaped `sessionUser` and produced a 500 with a stack trace in the log. Any client can send that header.

Reproduced: `Cookie: sid=%E0%A4%A` returned **500**; now returns **200** as an anonymous request. Bad values are kept raw and then rejected by the token format check.

### L2. `?after=` with a non-number returns 500

`server/messaging.js:83-85`, `server/chat.js:67`. The value goes through `+after` and straight into a MySQL parameter; `NaN` reaches the driver, which throws `ER_BAD_FIELD_ERROR` (verified against mysql2 directly). `GET /api/community/conversations/1/messages?after=abc` is a 500.
Fix: `const afterId = /^\d+$/.test(String(after||'')) ? +after : 0;`.

### L3. A scheduled job with no `ref` bypasses the duplicate guard (latent)

`server/jobs.js:35`, `server/migrations.js:361`. `UNIQUE KEY uniq_job_ref (kind, ref)` — MySQL allows unlimited `NULL`s in a unique index, so `enqueue(kind, runAt, payload)` with no `ref` can be inserted twice. Every current caller passes a ref, so nothing is broken today.
Fix: make `ref` `NOT NULL` and default it to a per-job sentinel, or have `enqueue` build one.

### L4. Last-minute bookings get a reminder that says "one hour left"

`server/notify.js:129-133,164-167`. `runAt()` returns a time in the past for a booking made less than an hour before kickoff, so the job fires immediately and the text still says `فاضل ساعة على مباراتك` — with ten minutes to go.
Fix: compute the actual remaining minutes in `bookingReminderJob` and choose the wording from that, or skip the reminder below a minimum lead.

### L5. Owner stats count unpaid and expired bookings as cancelled

`server/ownerstats.js:52` — `cancelled: rows.length - confirmed.length` counts `pending_payment` and `expired` as cancellations, so a pitch with abandoned checkouts looks like it has a cancellation problem.
Fix: count `status='cancelled'` explicitly.

### L6. Rate limits are per-process memory

`server/server.js:109-116`. `hits` is a `Map` in the process, so every deploy clears it and a second instance would not share it. Login throttling (30/IP, 10/email) resets on each Railway redeploy. Acceptable for one instance; worth knowing before scaling.

### L7. Rating update is absolute

`server/matches.js:175` — `UPDATE teams SET rating=?` writes a value computed from a row read earlier in the function. Two matches confirmed at the same moment for the same team lose one delta. The `uniq_tr_match` key still prevents double-counting one match.
Fix: `SET rating=rating+?` with the delta, as `rateTeam()` already does at `matches.js:196`.

### L8. `npm run test:all` is not self-contained

`tests/mysql-storage.js:7,10` talks to `http://127.0.0.1:3115` and to MySQL on port **3307**, database `alm_blob`, both started by hand. Every other test boots its own server on a random port and its own database. On a clean checkout `test:storage` fails with `ECONNREFUSED`, and because `test:all` chains with `&&`, `test:final` never runs — which is why the suite can look green while 50+ checks were skipped.

Fix: make `mysql-storage.js` boot its own server like `community-helpers.js` does.

---

## What I changed

Four files, all behaviour-preserving except where the old behaviour was the bug:

| File | Change |
|---|---|
| `server/mail.js` | added `redact()`; the unconfigured-mail log line prints a redacted body |
| `server/sms.js` | OTP digits masked in both log paths |
| `server/challenges.js` | match locks every hour of its duration; `hour + duration > 24` rejected |
| `server/server.js` | `cookies()` tolerates an undecodable value instead of throwing |
| `.env.example` | documents `MAIL_LOG_TOKENS` |
| `tests/email.test.js` | sets `MAIL_LOG_TOKENS=1` in the server it spawns (it reads the link from the log) |

New test file: `tests/review-3.5.0.test.js` (18 checks), wired into `npm run test:all` as the last step and runnable alone with `npm run test:review`.

**Test results:** `npm run test:all` — **1452 checks, 0 failures** (1434 before this review, plus the 18 new ones — the total the suite's own summaries add up to, and every one of the 20 chained steps exited 0). The suite needs a real MySQL database (`DATABASE_URL`, or `DB_NAME_FROM_DIR` via `tests/sqlite-shim.js`), a built frontend (`npm run build`), and — because of L8 — a server on `:3115` for `test:storage`; all three were set up locally for this review.

## Not changed on purpose

- **H1** (match vs. pitch) and **M2** (commission window) need a product decision, not a patch.
- **M3/M4** are performance work that touches the request path; they deserve their own change with load numbers.
- No schema change was made anywhere, so deploying this over 3.5.0 needs no migration.
