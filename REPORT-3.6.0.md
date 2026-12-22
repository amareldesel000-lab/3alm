# 3.6.0 — Paymob only

**Date:** 22 December 2026 — **Version:** 3.6.0 (from 3.5.0)
**Deploy:** `npm run build` then `railway up`, as usual. Migrations run at boot (step `005_premium_paymob`, additive only: two new tables).

---

## 1. What changed

### Player checkout
- Card through Paymob is the only payment method. InstaPay and Vodafone Cash are gone from the checkout page, from the owner's payment settings screen, and from the API: the old `POST /api/payments/booking/:id/method` and `.../submit` endpoints are deleted (404), so nothing can create a manual transfer or upload a receipt any more.
- The owner's payment screen is now a single switch: card on / card off for that pitch. Turning it off keeps the old "pay at the pitch" behaviour (booking confirms immediately), which is a deliberate owner choice, not a broken state.
- Demo mode (confirm without charging) now only works for the admin account. Before, any player could confirm a booking for free whenever the gateway was not configured — that was a real hole in the state you are in right now.

### Owner Premium
- The 500 EGP / 90-day subscription is paid on the same Paymob page as bookings. The owner presses "ادفع الآن" in «خطتي», lands on Paymob, and the period activates from the signed webhook — not from the return page.
- Renewals still start after the current period ends, so no days are lost.
- The admin's manual "تم استلام المبلغ" is kept for money that arrived outside the gateway; the admin screen now also shows the gateway status of each request (paid / pending / failed via Paymob).
- The platform transfer numbers section in the admin plans screen is removed, along with its endpoint.

### Untouched on purpose
- No `DROP`, no `ALTER`. The `instapay_*` and `vodafone_*` columns on `stadiums`, the `meta` row with the platform numbers, and every `manual_payments` / `owner_subscriptions` row stay exactly where they are.
- Bookings, chat, mail, storage and push are only wired, not changed.

---

## 2. What a player or an owner sees today, before the keys are added

This is the part that matters, because Paymob is not configured yet.

**Player.** Booking still works and the slot is held, but the checkout page says plainly, with no pay button at all:

> الدفع بالبطاقة غير متاح حاليًا
> الموقع لسه مش موصّل ببوابة الدفع، فمفيش أي مبلغ اتخصم منك.
> الموعد محجوز لك لحد **29:58** ولو مفيش دفع قبل كده هيتحرر تلقائيًا.

So a booking made now is held for `PAYMENT_HOLD_MINUTES` (30 by default) and then released automatically. **Until the keys are in, no booking can be confirmed through the site.** That follows from "card only" plus "never confirm a booking without payment", but it is worth saying out loud before you deploy: the site stops taking confirmed bookings until Paymob is live.

**Owner.** «خطتي» shows the Premium card with its price, and under the request:

> الدفع بالبطاقة غير متاح حاليًا. طلبك محفوظ، والإدارة هتفعّل الاشتراك يدويًا أول ما تستلم المبلغ.

The request is recorded (status `awaiting`), and the admin can activate it by hand from «خطط أصحاب الملاعب». No dead button.

**Admin.** A banner at the top of the plans section says the gateway is not configured, so subscriptions are being activated by hand only.

Once the five Paymob variables are in Railway (`PAYMENTS_ENABLED=1`, `PAYMOB_SECRET_KEY`, `PAYMOB_PUBLIC_KEY`, `PAYMOB_INTEGRATION_ID`, `PAYMOB_HMAC_SECRET`), both screens switch to the pay-by-card flow with no code change.

---

## 3. How the gateway money is verified

Same rules as bookings, reused rather than re-implemented:
- the amount comes from the database (`500 × 100` piastres), never from the client;
- a webhook counts only with a valid HMAC-SHA512 signature, a matching order id and a matching amount and currency;
- `owner_sub_payment_events` has a unique key on `(payment_id, event_key)`, so a repeated webhook cannot extend the period twice (tested);
- a wrong amount is recorded as `amount_mismatch` for review and activates nothing (tested);
- a payment that lands after the owner cancelled the request is marked `paid_after_cancel_REFUND_NEEDED` in the admin data instead of silently activating.

---

## 4. Tests

`npm run test:all` — **1499 checks, 0 failures** (was 1452; `tests/mysql-storage.js` still needs its own MySQL on port 3307 and was not run here).

New:
- `tests/paymob-only.test.js` (50 checks) — card-only checkout, old endpoints gone, Premium through the gateway, replay and wrong-amount safety, admin manual activation, card off per pitch.
- `tests/paymob-missing.test.js` (28 checks) — the no-keys state: held booking, explicit "payment unavailable", demo admin-only, Premium request saved and settled by hand, hold expiry.

Rewritten: `tests/manual.test.js` (75 checks) now covers what is left of the manual world — old rows in the queue, owner confirm/reject, receipt privacy, expiry, refund policy, coordinates.

Adjusted for the new default: `api`, `trust`, `notify`, `plans`, `community-helpers` (community tests now use a pay-at-the-pitch pitch, since they are not about payment), `community-jobs`, `community-schema` (migration 005), `offline`, `finalization`, `layout` (version numbers and service-worker cache v7).

---

## 5. Still open

1. **No keys, no confirmed bookings.** Covered above. If you want bookings to keep confirming while Paymob is being set up, the switch is per pitch: turn card payment off for that pitch from «إعدادات الدفع» and it goes back to pay-at-the-pitch.
2. **A community match still does not reserve its pitch** (high finding from the 3.5.0 review). Unchanged, still waiting on your decision about who pays for the pitch in a match.
3. **Commission is still not accrued for a booking created more than 90 days before its payment is confirmed** (medium, from the same review). Unchanged.
4. **Live keys** are refused unless `PAYMOB_ALLOW_LIVE=1` is set as well. Start with test keys from the Paymob dashboard, then add the flag when you are ready for real money.
5. **Refunds of card payments** happen in the Paymob dashboard, not in the site — the owner still records that the money went back. Same as before, but now it applies to every payment.
