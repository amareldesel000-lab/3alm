# Gap analysis — his full specification vs. what is in the build

Version 3.3.0. Every line of the specification he sent at 3:23 PM is listed below with its status against the code in this package, and the file that satisfies it. Status words:

- **Delivered** — the requirement is met, and a test exercises it.
- **Partial** — something close existed, but not the requirement as written.
- **Missing** — not built before this round.

The five gaps marked **built now** were the genuine ones. Everything else was already there from phases 1–9 or from the original site.

## Technology requirements

| Spec line | Status | Where it lives |
| --- | --- | --- |
| Backend: existing Node.js architecture | Delivered | `server/server.js` (no framework, same shape as before) |
| Database: existing MySQL database | Delivered | `server/db.js` (mysql2), `server/migrations.js` |
| Hosting: Railway | Delivered | Same process, same env vars, no new service |
| Real-time: Socket.io | Delivered | `server/realtime.js`, `server/messaging.js` |
| Authentication: existing system | Delivered | Sessions + scrypt in `server/server.js`; community never invents a second login |
| Notifications: Web Push / FCM | Partial by choice | `server/push.js` implements Web Push (VAPID, RFC 8291) with no external account. FCM is not used — see Conflicts |
| PWA: Service Workers and manifest | Delivered | `frontend/public/sw.js`, `frontend/public/manifest.webmanifest` |
| Do not migrate to Supabase | Delivered | No Supabase anywhere; MySQL only |

## 1. Football community

| Spec line | Status | Where it lives |
| --- | --- | --- |
| Player profiles | Delivered | `server/players.js`, `frontend/src/pages/MyCommunity.jsx`, table `players` |
| Positions, skill levels, locations, preferred schedules, playing formats | Delivered | `players.position/level/location/days_mask/hour_from/hour_to/format` |
| Looking for a Team requests | Delivered | `player_requests.kind='looking_for_team'`, `server/players.js` |
| Players Needed requests | Delivered | `player_requests.kind='players_needed'` |
| Team creation with logo and description | Delivered | `server/teams.js` (`/api/community/teams`, logo upload), `TeamPage.jsx` |
| Team invitations and membership requests | Delivered | `team_join_requests`, `server/teams.js` |
| Accept / reject membership requests | Delivered | `POST /api/community/teams/:id/requests/:id/decide` |
| Search players and teams with advanced filters | Delivered | `server/finder.js` (position, level, format, area, day, hour, rating) |

## 2. Matchmaking

| Spec line | Status | Where it lives |
| --- | --- | --- |
| Team challenges | Delivered | `server/challenges.js`, table `match_requests` |
| Formats 5v5, 7v7, 11v11 | Delivered | `format` enum on teams, requests, matches |
| Challenge acceptance and rejection | Delivered | `POST /api/community/challenges/:id/accept|reject` |
| Match scheduling | Delivered | `matches` + `match_slots` (a team cannot be in two matches in the same hour) |
| Match results and team history | Delivered | `server/matches.js` (`/api/community/matches`, `.../teams/:id/ratings`) |
| Player and team ratings after matches | Delivered | `team_ratings` (Elo), `player_ratings` (1–5 per match) |

## 3. Messaging and moderation

| Spec line | Status | Where it lives |
| --- | --- | --- |
| Real-time messaging with Socket.io | Delivered | `server/realtime.js`, `server/messaging.js`, `CommunityMessages.jsx` |
| Player-to-captain conversations | Delivered | `conversations` (direct), participant checks in `server/messaging.js` |
| Team-to-team conversations | Delivered | `conversations.team_id` (team channel) |
| Blocking and reporting | Delivered | `user_blocks`, `reports`, `server/reports.js` |
| Admin moderation tools | Partial → **built now** | Server queue existed (`/api/admin/community/reports`); there was no screen. Now: reports queue, team suspend/restore, player hide/show in `Admin.jsx` + `server/adminops.js` |
| Secure conversation permissions | Delivered | `server/authz.js` (participant-only reads/writes, block checks) |

## 4. Notification system

| Spec line | Status | Where it lives |
| --- | --- | --- |
| In-app notifications | Delivered | `notifications` table, `server/notify.js`, `Notifications.jsx` |
| Mobile push notifications | Delivered | `server/push.js`, `frontend/public/sw.js` (push handler) |
| Match reminders exactly one hour before | Partial → **built now** | Bookings had a one-hour reminder; scheduled matches had none, and it lived in an in-process timer. Now: `server/jobs.js` + `scheduled_jobs`, scheduled on booking creation and on challenge acceptance |
| New team invitations | Delivered | `type='team_invite'` in `server/teams.js` |
| Join request updates | Delivered | `join_request`, `join_decided` |
| Challenge acceptance / rejection | Delivered | `challenge_new`, `challenge_decided` |
| Booking status updates | Delivered | `booking_created/new/confirmed/cancelled`, `payment_paid/rejected`, `cancel_request/decided` |
| Notification preferences | **Built now** | `notification_prefs` table, `GET/POST /api/notifications/prefs`, `NotificationPrefs.jsx`; categories booking / reminder / community / message, all on by default |

## 5. User roles

### Player
| Spec line | Status | Where it lives |
| --- | --- | --- |
| Player profile | Delivered | `MyCommunity.jsx`, `server/players.js` |
| Team discovery | Delivered | `Community.jsx`, `server/finder.js` |
| Join requests | Delivered | `server/teams.js` |
| Match challenges | Delivered | `Challenges.jsx`, `server/challenges.js` |
| Messaging | Delivered | `CommunityMessages.jsx` |
| Bookings | Delivered | Original booking flow, unchanged |
| Notifications | Delivered | `Notifications.jsx` |

### Field owner dashboard
| Spec line | Status | Where it lives |
| --- | --- | --- |
| Stadium management | Delivered | `OwnerDashboard.jsx` (add/edit, images, publish) |
| Availability and schedules | Delivered | opening hours, `stadium_blocks` (closed periods) |
| Booking management | Delivered | bookings table with tabs, owner cancellation with reason |
| Payment receipts | Delivered | `server/manual.js`, `PayQueue.jsx`, `PaySettings.jsx` |
| Customer messages | Delivered | `server/chat.js`, `/messages` |
| Player ratings and reviews | **Built now** | `stadium_reviews` table, `server/reviews.js`, `OwnerStats.jsx` (reviews panel), public list in `StadiumPage.jsx` |
| Revenue and booking statistics | **Built now** | `GET /api/owner/stats` in `server/ownerstats.js`, stats panel in `OwnerStats.jsx` |

### Admin dashboard
| Spec line | Status | Where it lives |
| --- | --- | --- |
| User management | Delivered | `/api/admin/overview` users, suspend/unsuspend/delete |
| Stadium and owner management | Delivered | stadiums table, owner codes, edit/delete |
| Booking management | Delivered | bookings table with paging |
| Cancellation requests | Delivered | `CancelRequests.jsx` |
| Contact messages | Delivered | `messages` table in the admin overview |
| User reports and complaints | Partial → **built now** | Queue existed server-side; screen added in `AdminCommunity.jsx` |
| Team and player moderation | **Built now** | `GET /api/admin/community/teams|players`, ban/unban, hide/show in `server/adminops.js` |
| Platform statistics and activity logs | **Built now** | `GET /api/admin/community/stats`, `activity_log` table, `GET /api/admin/activity`, written by every admin action |

## 6. Arabic and English

| Spec line | Status | Where it lives |
| --- | --- | --- |
| Full Arabic and English support | Delivered | `frontend/src/i18n/dictionary.js` (+98 new keys this round) |
| RTL / LTR layouts | Delivered | `I18nContext.jsx`, `styles/ltr.css` |
| Language persistence | Delivered | stored preference, unchanged |
| Translated validation messages and notifications | Delivered | Server messages in Arabic, translated at render; new admin/owner strings added to the dictionary |
| All new pages support both languages | Delivered | every new component uses `t()`; no hard-coded Arabic left in the new screens |

## 7. PWA and updates

| Spec line | Status | Where it lives |
| --- | --- | --- |
| Installable website | Delivered | manifest + service worker |
| Custom app icon and splash screen | Delivered | `frontend/public/icons/*`, manifest |
| Responsive mobile experience | Delivered | `styles/mobile.css` |
| Service worker | Delivered | `frontend/public/sw.js` |
| Offline fallback page | Partial → **built now** | Before: an inline string inside the fetch handler. Now: a real `/offline` page (Arabic/English, no external request, 1.4 KB) cached at install and served on navigation failures |
| Push notification support | Delivered | `server/push.js` |
| New-version detection | Delivered | `UpdateBar.jsx` (waits for the user) |
| "A new update is available" banner | Delivered | `UpdateBar.jsx` ("فيه تحديث جديد") |
| Safe refresh to the latest version | Delivered | `SKIP_WAITING` message + reload |

## 8. Development rules

| Spec line | Status | Where it lives |
| --- | --- | --- |
| Inspect the project before changing | Delivered | this document + `IMPLEMENTATION-PLAN.md` |
| Preserve existing functionality and design | Delivered | no ALTER/DROP on existing tables, no change to bookings, payments, chat, mail, push |
| Database migrations | Delivered | `001_community_core`, `002_match_slots`, `003_platform_extras` |
| Secure server-side authorization | Delivered | `server/authz.js`, `needRole` on every route |
| Validation and error handling | Delivered | every new route validates types, ranges and ownership |
| Prevent duplicate bookings and conflicting match requests | Delivered | `booking_slots` PK, `uniq_mt_home_slot/away_slot`, `match_slots` PK, `uniq_job_ref` |
| Background jobs for scheduled notifications | **Built now** | `server/jobs.js`, `scheduled_jobs` table, atomic claim, survives restart |
| Proper relationships and indexes | Delivered | foreign keys + indexes on every new table |
| Tests for critical features | Delivered | 14 community test files, 541 checks |

## 9. Phased delivery

| Spec line | Status | Where it lives |
| --- | --- | --- |
| Independent, testable phases | Delivered | phases 1–9 (community) + phase 10 (this round) |
| Backend, migrations, frontend, auth, tests, docs per phase | Delivered | `PHASES-DONE.md` |
| Deployment verification on Railway | Not done here | He deploys himself; every phase is verified against a real MySQL server locally. See Conflicts |

## Conflicts, and which way I went

1. **"Web Push / FCM".** FCM needs a Firebase project, service-account keys and an extra SDK. I used plain Web Push with VAPID keys stored in the database: no new account, no new env var, works on Android and on iOS 16.4+ once the site is installed. If he wants FCM specifically, that is a separate decision with new keys.

2. **"Deployment verification on Railway" in every phase.** I cannot log into his Railway project, and deploying is his call. Each phase is proven against a real MySQL server (MariaDB 10.11) with the migrations running at boot, exactly as they will on Railway. The deploy itself stays his.

3. **Community accounts are player accounts.** The site's roles are `user`, `owner`, `admin`. The community (profile, teams, challenges) is open to `user` only, and that is enforced in `server/authz.js`. A pitch owner cannot also keep a player profile and a team. This came from phase 2 and I kept it: merging the two would mean rewriting the role model he already runs.

4. **"Match reminders exactly one hour before" vs. the existing booking reminder.** Both now run on the same one-hour lead (`NOTIFY_REMINDER_BEFORE_MS`, default 60 minutes), and the reminder is a database row, not a timer. The booking reminder text stays as he approved it ("فاضل ساعة").

5. **Ratings visibility.** Team ratings are public on profiles and in search, as the spec asks. A pitch's rating is the average of its player reviews and is public on the pitch page; the old fixed `stadiums.rating` column is untouched, so nothing he already sees changes.

6. **Notification preferences vs. safety.** Booking, reminder, community and message notifications can be switched off. Account and moderation notifications (a suspended team, a hidden profile, a password or email event) cannot, because they carry consequences the user must see.

## What was built in this round (phase 10)

- `003_platform_extras` migration: `notification_prefs`, `scheduled_jobs`, `stadium_reviews`, `activity_log`.
- `server/jobs.js` — durable scheduled jobs with an atomic claim, retry, and restart recovery.
- `server/notify.js` — notification preferences, booking and match reminder jobs, cancel on cancellation.
- `server/reviews.js` — player reviews of pitches, tied to a finished confirmed booking.
- `server/ownerstats.js` — revenue, bookings, occupancy, per-day and per-pitch statistics.
- `server/adminops.js` — team/player moderation, platform statistics, activity log.
- `server/server.js` — routes, offline page, audit calls on the existing admin actions, reminder scheduling at booking time.
- `server/challenges.js`, `server/matches.js` — schedule and cancel match reminders.
- Frontend: `NotificationPrefs.jsx`, `OwnerStats.jsx`, `AdminCommunity.jsx`, `StadiumReviews.jsx`, wired into `Notifications.jsx`, `OwnerDashboard.jsx`, `Admin.jsx`, `StadiumPage.jsx`; 98 new translation keys; styles.
- `frontend/public/sw.js` — offline page cached at install, served on navigation failure, worker bumped to v5.
- Tests: `community-prefs`, `community-jobs`, `community-reviews`, `owner-stats`, `admin-community`, `offline` — 175 new checks.
