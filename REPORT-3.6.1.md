# 3.6.1 — SendGrid

**Date:** 22 December 2026 — **Version:** 3.6.1 (from 3.6.0)
**Deploy:** `npm run build` then `railway up`. No migration, no schema change, no new required variable.

---

## 1. What changed

- `server/mail.js` has a fourth provider: SendGrid, over their v3 HTTP API (`POST https://api.sendgrid.com/v3/mail/send`, `Authorization: Bearer SENDGRID_API_KEY`). It uses the same `send()` contract as the others, splits `MAIL_FROM` into the same name and address the other providers use, and sends both `text/plain` and `text/html`.
- Provider order is now Resend → Brevo → SendGrid → SMTP. A key set to an empty string or to spaces does not count as configured, so the next provider in the order takes over.
- SendGrid's failures go through the same `logFailure` line as Resend and Brevo, with the HTTP status and the response body, because their 4xx bodies name the exact problem (bad key, unverified sender, quota). The site never throws and never stops because of mail.
- `status()` names SendGrid when it is the active provider, so the startup line reads `[البريد] مفعّل عبر SendGrid (HTTPS) — المرسل: ...`.
- `.env.example` and the README variable table document `SENDGRID_API_KEY`, the order, and that a blank key is ignored.
- Token masking is untouched: links and codes are still redacted when a provider is configured, and `MAIL_LOG_TOKENS=1` still restores the full print for local debugging.

Untouched: bookings, payments, Paymob, migrations, storage, chat, the frontend build.

## 2. The guide he needs

`SENDGRID-AR.md` in the zip root, Egyptian Arabic, short: create the account, verify one sender, create an API key with Mail Send, put it in Railway, redeploy, and the exact log line to expect. It lists the four error codes he can actually hit and what each one means, and says once that the free tier is 100 emails a day for 60 days and that sending from a Gmail address lands in spam because of Gmail's DMARC rules, with a custom domain as the real fix later.

## 3. Tests

Suite is green: **1518 assertions across 35 files, 0 failures**. The email file went from 103 to 117, so 14 of those are new; the rest of the total is the existing suite. For the record, the 3.6.0 zip counts 1504 here rather than the 1499 you had, so the five-assertion gap is in the old number, not in this change. `tests/mysql-storage.js` is the manual harness that expects a prepared server on port 3115 and a `alm_blob` database on 3307; it is not part of the automated count and was not run.

New in `tests/email.test.js`:
- SendGrid end to end against a fake API: bearer key, `/v3/mail/send` path, recipient, sender split into name and email, both text and html parts, the verification link, and the startup line naming SendGrid while an empty Resend key and a blank Brevo key are both ignored.
- A SendGrid 403 is logged with the provider name, the response body and the status code, and the request that triggered it still answers 200.
- Provider selection order: Resend wins over all three, then Brevo, then SendGrid before SMTP, then SMTP.
- An empty key and a whitespace-only key do not count as configured; a blank SendGrid key falls through to SMTP.

Version bumped in `package.json`, `frontend/package.json` and `frontend/src/config.js`, and the version assertions in `tests/finalization.test.js` follow.

## 4. What he does

1. Read `SENDGRID-AR.md`, steps 1 to 3, and get an `SG.` key with a verified single sender.
2. Railway → Variables → `SENDGRID_API_KEY`, and `MAIL_FROM` set to that same verified address. Clear `BREVO_API_KEY`.
3. Deploy. The log must say `مفعّل عبر SendGrid`.
4. Try a real signup or a password reset. If nothing arrives, the log line carries SendGrid's own explanation.

One caveat worth repeating to him: until a sender is verified and `MAIL_FROM` matches it exactly, SendGrid rejects every message with 403, and email login stays broken exactly as it is now.
