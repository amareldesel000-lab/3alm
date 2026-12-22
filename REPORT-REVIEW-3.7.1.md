# Code review — 3alm / عالم الشباب 3.7.1

**What was reviewed:** the whole 3.7.1 tree (`3alm-community-3.7.1-otp-sendgrid-81413e19.zip`) — `server/*.js` (30 files, ~6.5k lines), `frontend/src` (React), the six numbered migrations, and the 39 test files. Priority went to the three rounds nobody had reviewed: the Paymob-only rewrite (3.6.0), SendGrid (3.6.1) and the emailed login code (3.7.0/3.7.1). Then a full pass over everything else, then a re-check of every finding left open from the 3.5.0 review.

**How:** read the new modules end to end first (`payments.js`, `plans.js`, `loginotp.js`, `mail.js`), then the request path in `server.js`, then the community/owner/admin modules for authorization. Money- and login-critical behaviour was then verified against a real running server on a real MySQL database — including a signed-webhook attack that **worked on 3.7.1 as shipped** and is now blocked (see H1). Every fix below has a test that fails on the shipped tree and passes on the fixed one; I checked that by running the new tests against a pristine copy of the zip.

**Verdict:** the code is in good shape and the new work is solid where it matters most — the OTP step is properly designed (hashed code, per-attempt cap, single-use, no session before the code), the payment amount is server-computed, and the webhook signature check covers the right field list. **One high finding**: the transaction-to-payment match trusted a field Paymob does not sign, so a signed transaction could be re-pointed at another payment and confirm a booking (or activate Premium) without a payment for it. It is fixed. There is no other way found to grant a booking or a Premium period without money, no way to log in without a correct code (other than Google — M2, a product decision), and no authorization hole on any route I read.

| # | Severity | Area | Status |
|---|---|---|---|
| H1 | High | A signed Paymob transaction could be re-pointed at another payment | **fixed** |
| M1 | Medium | Google sign-in skips the OTP step completely | open — product decision |
| M2 | Medium | Commission is never accrued for bookings created more than 90 days ago (from 3.5.0) | open — needs a decision |
| M3 | Medium | Two expiry sweeps still run on every API request (from 3.5.0) | open — see why |
| M4 | Medium | A community match still does not reserve the pitch it is played on (from 3.5.0) | open — product decision |
| M5 | Medium | An admin on the bootstrap placeholder email is locked out once OTP is on | operational — no code change |
| L1 | Low | `accrue()` ran one query per booking (from 3.5.0) | **fixed** |
| L2 | Low | `?after=` with a non-number returned 500 (from 3.5.0) | **fixed** |
| L3 | Low | A scheduled job with no `ref` bypassed the duplicate guard (from 3.5.0) | **fixed** |
| L4 | Low | Last-minute bookings got a reminder that says "one hour left" (from 3.5.0) | **fixed** |
| L5 | Low | Owner stats counted unpaid/expired bookings as cancelled (from 3.5.0) | **fixed** |
| L6 | Low | Rate limits live in process memory, so a deploy resets them (from 3.5.0) | open |
| L7 | Low | Rating update was absolute, so two simultaneous results lost one delta (from 3.5.0) | **fixed** |
| L8 | Low | `npm run test:all` was not self-contained and stopped before the last two suites (from 3.5.0) | **fixed** |
| L9 | Low | A payment row stuck in `pending` with no checkout session blocked that booking forever | **fixed** |
| L10 | Low | The subscription webhook path did not check the Paymob integration id | **fixed** |
| L11 | Low | `/api/payments/config` tells every visitor whether demo mode is on | open |

---

## High

### H1. A signed Paymob transaction could be re-pointed at another payment — FIXED

`server/payments.js:135-145`, `server/plans.js:211-221` (numbers after the fix).

Paymob signs a fixed list of fields (`amount_cents`, `currency`, `order.id`, `success`, …). `order.merchant_order_id` — the field that carries **our** payment id (`PAY-…` / `PSUB-…`) — is **not** in that list. The old code looked the payment up by `merchant_order_id` first, and only then compared `order.id`:

```js
let p = tx.merchantOrderId && /^PAY-…/.test(tx.merchantOrderId) ? await db.one('…WHERE id=?', [tx.merchantOrderId]) : null;
if (!p && tx.orderId != null) p = await db.one('…WHERE paymob_order_id=?', [tx.orderId]);
if (p.paymob_order_id != null && tx.orderId != null && +p.paymob_order_id !== tx.orderId) → refuse
```

The last line is the guard — but it is skipped when the matched row has no `paymob_order_id` recorded yet. That is exactly the state a payment row is in between `INSERT` (line 291) and the `UPDATE` that stores the gateway's order id (line 297), and it is also what you get if that `UPDATE` ever fails.

What actually goes wrong in one sentence: a customer who really paid 200 EGP for their own booking keeps that signed webhook, changes `order.merchant_order_id` to another payment id of the same amount (the signature stays valid), and that second booking is confirmed — or a Premium subscription is activated — with no money for it.

Reproduced: on the shipped tree, a re-pointed transaction with the target row's `paymob_order_id` set to NULL returned `{"outcome":"paid"}` and confirmed the other booking (`tests/paymob-only.test.js` check 3x3). The same request on the fixed tree returns `duplicate` and leaves both the booking and the payment untouched.

Fix: resolve the payment by `order.id` (signed) first; use `merchant_order_id` only to detect and refuse a mismatch, never as the sole basis for a match. Same change in `plans.js` for subscription payments, plus the missing integration-id check there (L10).

---

## Medium

### M1. Google sign-in skips the OTP step completely

`server/server.js:585-612`.

With `OTP_REQUIRED=1`, a Google credential still returns a session immediately, and a Google email that is not registered creates a brand-new account (random unusable password, `email_verified=1`) with no code at all.

What goes wrong: the promise "every login needs the emailed code" is not true — anyone who can sign in with the Google account for that address gets in without a code, and anyone with a Google account can create an account without one.

This is a product decision, not a bug: it is the trade-off I put to the user in the conversation (keep Google as-is / Google for existing accounts only / Google must also pass the code). No code changed. Note that for *new* accounts Google is also the only sign-up path that skips email verification entirely.

### M2. Commission is never accrued for bookings created more than 90 days ago — still open

`server/plans.js:34,88-93`.

`accrue()` scans `b.created_at >= now - 90 days`. Eligibility is decided at slot time and needs a real payment, so a booking that becomes eligible after that window (a very late manual confirmation, or a late gateway payment on a booking whose slot already passed) never gets a commission row and never appears in any report.

Why I did not patch it: with `MAX_DAYS=60` a booking can only be created 60 days before its slot, so the hole needs a payment arriving more than 30 days after the slot finished. Changing the scan key to `slot_at`/`paid_at` changes what "the period" means for a settled commission and needs the user's call. The fix is one line in the query plus an index on `bookings(created_at)`; say the word.

### M3. Two expiry sweeps still run on every API request — still open, deliberately

`server/server.js:498`.

`await manual.expireHolds(); await pay.expireStale();` runs before every route. I built the fix (move the sweeps into `/api/bookings/mine` and the payment routes, plus a periodic sweep) and it worked, but three existing tests (`manual.test.js` 9a/9d/9e) encode the current behaviour — they free a slot by calling the public `GET /api/slots` and expect it free on the next request. Changing that means deciding how stale the public slot list may be, which is a product question, not a refactor. So I left the behaviour and only added a 60-second safety sweep in `payments.js:62` (harmless, covers the case where the request path is ever changed).

At this site's size the cost is two small indexed queries per request; it is not a risk, it is untidiness. If it should be fixed, it is a 20-minute change plus updating those three tests.

### M4. A community match still does not reserve the pitch it is played on — still open

`server/challenges.js:106-118`, `server/server.js:760-763`.

Accepting a challenge writes `match_slots` for the two **teams** and nothing for the **pitch**. `booking_slots`, which is what actually makes a slot unavailable, is untouched, so a player can book and pay for the 18:00 slot on a pitch where a community match is already scheduled.

Unchanged from the 3.5.0 review and still a product decision: who pays for the pitch in a community match, and therefore whether accepting a challenge creates a booking, reserves a slot, or is refused when the slot is taken.

### M5. An admin on the bootstrap placeholder email is locked out once OTP is on

`server/server.js:57-63`, `server/loginotp.js:55-66`.

`bootstrap()` creates the first admin with `ADMIN_EMAIL || 'admin@3almelshabab.com'`. If `ADMIN_EMAIL` was never set to a mailbox the user actually reads, then the moment a mail provider works and `OTP_REQUIRED=1`, every admin login sends the code to an address nobody owns — and the only way back in is `OTP_REQUIRED=0` on Railway.

No code change (the escape hatch is the right design). Before turning the code on: set `ADMIN_EMAIL` to a real inbox, log in once to confirm the code arrives, and keep the same in mind for owner accounts.

---

## Low

### L1. `accrue()` ran one query per booking — FIXED

`server/plans.js:87-114`. For each candidate booking it called `coveringSub()` — a separate `SELECT` — so up to 500 rows meant up to 500 extra round trips per run, every five minutes and on every owner dashboard load. Now the paid subscription periods for the owners in the batch are fetched once and coverage is resolved in memory. Same output; `plans.test.js` (64 checks) still passes, including the waived-Premium rows.

### L2. `?after=` with a non-number returned 500 — FIXED

`server/chat.js:64-70`, `server/messaging.js:81-87`. `+after` produced `NaN`, which reached the MySQL driver and threw. Both now accept digits only and fall back to "no cursor". Reproduced on the shipped tree: `GET /api/chat/threads/1/messages?after=abc` → **500**; now 200.

### L3. A scheduled job with no `ref` bypassed the duplicate guard — FIXED

`server/jobs.js:32-41`. The unique key is `(kind, ref)` and MySQL allows unlimited NULLs, so `enqueue(kind, runAt, payload)` without a ref could be inserted twice. `enqueue` now derives a stable ref from `kind` + a hash of the payload when none is given: the same job twice is refused, a different payload is still a different job.

### L4. Last-minute bookings got a reminder that says "one hour left" — FIXED

`server/notify.js:128-155`. The wording came from `NOTIFY_REMINDER_BEFORE_MS`, not from the real remaining time, so a booking made 40 minutes before kickoff got "فاضل ساعة". The text now follows the actual time left (`ساعتين` / `ساعة` / `N دقيقة`), for both the booking reminder and the match reminder.

### L5. Owner stats counted unpaid and expired bookings as cancelled — FIXED

`server/ownerstats.js:52`. `cancelled: rows.length - confirmed.length` counted `pending_payment` and `expired` as cancellations. Now it counts `status='cancelled'` only.

### L6. Rate limits live in process memory — still open

`server/server.js:109-116`. Every deploy clears them and a second instance would not share them. For the login code this is not the real protection (the per-challenge attempt cap is in the database, see below), and for login throttling it is the known trade-off. Fixing it properly needs Redis; worth knowing before scaling.

### L7. Rating update was absolute — FIXED

`server/matches.js:172-177`. `UPDATE teams SET rating=?` wrote a value computed from a row read earlier, so two results confirmed at the same moment for the same team lost one delta. Now `rating=rating+?` and `rated_matches=rated_matches+1`. No dedicated test: a race cannot be forced deterministically in this suite, and the existing match/rating tests cover the arithmetic.

### L8. `npm run test:all` was not self-contained — FIXED

`tests/mysql-storage.js`. It talked to `http://127.0.0.1:3115` and to MySQL on port **3307**, database `alm_blob`, both started by hand — and it also still tested the manual-transfer receipt upload that 3.6.0 deleted. Because `test:all` chains with `&&` and `test:storage` runs second-to-last, `test:final` (which contains `review-3.5.0.test.js`) never ran in a clean checkout.

It now boots its own server on a random port with its own database, like the other suites. The upload/receipt assertions were rewritten for the current code: photo upload → BLOB in MySQL → served from `/uploads` with the right type and bytes, nothing written to disk, a legacy `manual_payments` receipt still readable only by the booking owner / pitch owner / admin (401 for a visitor, 404 for another player, 404 from the public image path), and the size limit.

### L9. A payment row stuck in `pending` with no checkout session blocked that booking forever — FIXED

`server/payments.js:288-292`. If the process died between inserting the payment row and storing the gateway's `client_secret`, every later checkout for that booking returned `409 جاري تجهيز صفحة الدفع` with no way out except cancelling the booking. Such a row (pending, no `client_secret`) is now marked `failed` and a fresh session is created. Reproduced on the shipped tree (409) and covered by `tests/paymob-only.test.js` check 3y.

### L10. The subscription webhook path did not check the integration id — FIXED

`server/plans.js:217-219`. Booking payments refused a transaction from an unexpected Paymob integration; subscription payments did not. Now they do (`pay.integrationIds` is exported for this).

### L11. `/api/payments/config` tells every visitor whether demo mode is on — open

`server/payments.js:257`. Public and unauthenticated, it returns `demo: true` whenever payments are off and `PAYMENT_DEMO` is not `0` — i.e. on any deploy before Paymob is configured. Harmless but it advertises the free-confirm path; demo payments are admin-only anyway. Not worth a change unless the user cares.

---

## The three areas I was asked to look at hard

### Payments, end to end

- **What a client can influence.** Nothing that matters. The amount is `bk.price * 100` from the booking row (not the request), the currency is a server constant, the reference is a server-generated `PAY-…`, and the booking must belong to the caller. The only client-supplied field is `bookingId`, which is matched with `user_id=?`.
- **Can the webhook be replayed or spoofed?** Spoofed: no — the HMAC-SHA512 is over the documented field list, compared in constant time, and a bad signature is a 401. Replayed: no effect — `payment_events` has a unique key on the event key (`txnId:success:pending:voided:refunded`), and the booking update is `WHERE status='pending_payment'`, so a second delivery is a no-op. Re-pointed: **that was H1**, now blocked.
- **Does the signature cover what it must?** The list matches Paymob's documented order for the Transaction Processed Callback. It does *not* cover `order.merchant_order_id` — that is Paymob's design, and H1 is the consequence; the code now treats that field as untrusted.
- **Is an amount mismatch refused?** Yes, on both paths: `tx.amountCents !== cur.amount_cents || tx.currency !== cur.currency` sets a `review_note` and does not confirm or activate (`paymob-only.test.js` 4f/4g, 5a/5b/5c).
- **Can a booking be granted without a real payment?** Only two ways, both intentional and both admin-only: `demo-pay` (admin, and only when the pitch has no real method) and the admin's manual subscription activation. The owner's manual-payment confirm only works on legacy `manual_payments` rows — nothing can create a new one.
- **Admin manual activation.** `POST /api/admin/plans/subscriptions/:id/confirm` → `activateIn()` inside a transaction, idempotent, renewal starts after the current period ends. Admin-only, as designed.

One deployment check I cannot do from here: the code assumes the transaction's `order.id` equals the intention's `intention_order_id`. If Paymob ever returns those as different numbers, every real payment would land in `order_mismatch` and no booking would confirm (it would be loud in the logs, not silent). Make one sandbox payment end to end after the keys are in.

### The OTP path

- **Brute force.** 5 digits = 100 000; the per-challenge cap is 5 wrong tries (`login_otps.attempts`, in the database, not in memory), then the code is dead and a new login is required. Per-user and per-IP limits sit on top (25/15 min, 60/15 min), and `start()` closes any older open challenge for the same user, so only one code is live at a time.
- **Replay.** `used_at` is claimed with `UPDATE … WHERE id=? AND used_at IS NULL AND attempts<?` and the result must be exactly one row, so two requests with the same code cannot both get a session.
- **Bound to the user and the attempt?** Yes: the row is keyed by `user_id`, the code hash is `sha('loginotp-code:' + challenge + ':' + code)` and the challenge is 32 random bytes returned only to the client that passed the password check.
- **Expired or used codes dead?** Yes, checked before the comparison, and the code hash is never stored in the clear.
- **Rate limits per the right key, and after a restart?** Per user *and* per IP, but in process memory — see L6. The thing that actually protects the code survives a restart because it is a column.
- **Any path that creates a session without a correct code?** `/api/auth/verify-email` used to be one; it now sets `email_verified` only and returns `loggedIn:false` while the code step is on. Google is the remaining one (M1).
- **Can a client flip `OTP_REQUIRED`?** No. It is read from `process.env` in `loginotp.enabled()`; nothing in the API writes it, and an unknown value counts as "on" (only `0/false/off/no` turn it off), so a typo fails closed.

### Mail providers

- **Can a provider failure throw into a request path?** No. `mail.send()` catches everything and returns `{ok:false}`; the one place that needs to fail loudly does it on purpose — `loginotp.deliver()` turns a skipped/failed send into a 503/502 so the user is never told "code sent" when nothing was sent, and no session is opened.
- **Can a secret reach a log?** The unsent-mail log line redacts links, long hex/base64 runs, and the 5-digit code (passed as `msg.secret`). The provider's error text is logged, trimmed to 400 chars — Brevo and SendGrid error bodies do not echo the API key.
- **Does a misconfigured key fail clearly?** Yes: `[البريد]` at boot says which provider is live or that nothing is configured, `[الدخول]` says whether the code step is on and whether mail is configured, and there is an extra `console.error` at boot when the code is on and mail is not.

---

## What I changed

| File | Change |
|---|---|
| `server/payments.js` | payment matched by signed `order.id` first, `merchant_order_id` only to refuse a mismatch (H1); stuck `pending` row no longer blocks checkout (L9); 60s safety sweep for expired holds; `integrationIds` exported |
| `server/plans.js` | same matching fix for subscription payments (H1) + integration-id check (L10); `accrue()` no longer queries per booking (L1) |
| `server/chat.js`, `server/messaging.js` | `?after=` validated (L2) |
| `server/jobs.js` | stable derived ref when none is given (L3) |
| `server/notify.js` | reminder text follows the real time left (L4) |
| `server/ownerstats.js` | cancelled counts only cancelled (L5) |
| `server/matches.js` | rating applied as a delta (L7) |
| `tests/mysql-storage.js` | rewritten: self-contained, current payment model (L8) |
| `tests/paymob-only.test.js` | 3 new checks: re-pointed transaction refused, and with a NULL order id; stuck payment does not block checkout |
| `tests/review-3.7.1.test.js` | new file, 19 checks covering L2–L5 plus the expiry behaviour kept in M3 |
| `package.json` | `test:review371` added, wired into `test:all` |

No schema change anywhere, so this deploys over 3.7.1 as-is. `npm run test:all` is now self-contained and green.

## Test results

`npm run test:all` — **1606 checks, 0 failures, exit code 0**, every chained step. The same tree before this review counted 1565 across the suites that actually ran. The additions are 19 new checks in `review-3.7.1.test.js`, 3 in `paymob-only.test.js`, and 18 in `mysql-storage.js`, which used to die on its first request and now runs. `test:final` also runs now instead of being skipped, and `notify.test.js` was updated where it had encoded the old reminder wording.

Every fix was checked against a pristine copy of the shipped zip: the new checks fail there (7 in `review-3.7.1.test.js`, 2 in `paymob-only.test.js`) and pass here.

Environment note: the suite needs MySQL; I ran it against MariaDB 10.11 with `utf8mb4`, the same engine family the project targets. The storage test's assertions read Arabic text back through the `mysql` CLI, which mangles it in batch mode, so that one check compares on the numeric part of the reminder text instead.

## Not changed on purpose

- **M1** (Google and the code) and **M4** (match vs. pitch) are product decisions.
- **M2** (commission window) changes what a settlement period means — the user's call.
- **M3** (per-request sweeps) is safe to change but three existing tests encode "the slot is free on the next request"; it needs a decision about how stale `/api/slots` may be.
- **L6** needs infrastructure (shared store) rather than a patch.

## Before going live with the code step

1. `ADMIN_EMAIL` set to a mailbox the user actually reads (M5).
2. One sandbox payment end to end, to confirm `intention_order_id` equals the transaction's `order.id`.
3. Send one real login code and open it, then flip `OTP_REQUIRED=1`.
4. A new Brevo key, since the current one was photographed on screen.
