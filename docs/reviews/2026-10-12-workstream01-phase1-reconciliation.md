# Workstream 01 — Phase 1: Baseline Reconciliation & Verification

**Status:** `CURRENT`. **Read-only** except the one explicitly-authorized,
isolated Phase 1D code fix (committed, **not merged, not pushed, not
deployed**). No production data mutation. No pricing, trial-duration, or
entitlement change. No customer communication. No ad launched. No TRNDY/Howie
implementation.

**Date:** 2026-10-12
**Author:** Claude Code, responding to ChatGPT's review of
[`2026-10-12-workstream01-conversion-baseline-audit.md`](2026-10-12-workstream01-conversion-baseline-audit.md)
("the October 12 audit")

**Headline, up front:** ChatGPT was right to ask for this. The corrected
conversion number lands close to the original (§1), but **Phase 1B's
timestamp verification overturns the October 12 audit's activation-before-
purchase claim** — not a rounding error, a wrong conclusion built on the
wrong kind of evidence. See §2 for the correction and what it means for the
hypothesis ranking.

---

## 1. Corrected conversion baseline

### 1.1 Why the original 6/352 = 1.7% needed verification (confirmed, ChatGPT was right)

The October 12 audit derived "6 paid users" from **current** `User.plan`/
`isProTrial` state. That is a point-in-time snapshot, not a historical
ledger. Reconstructing the real history using every non-PII signal in the
database — `EmailLog` (type `paid-p1`, which fires exactly once, from
either the Stripe **or** RevenueCat webhook, on a genuine paid conversion —
confirmed at both `app/api/stripe/webhook/route.ts:571` and
`app/api/native/revenuecat/route.ts:693`), `DeletedAccountLog`,
`RevenueCatWebhookEvent`, `AdminAuditLog`, and `User`'s own
`stripeCustomerId`/`ambassadorProForLife`/`role` fields — surfaces a
materially different, and more complete, picture:

| Finding | Evidence |
|---|---|
| **2 of the original "6 paid" never paid at all.** | `ambassadorProForLife=true` for both — a free admin-granted comp, not a purchase (`app/api/admin/users/route.ts:220-237`, `compProForLife` branch, sets `plan:'pro'` with no Stripe/RevenueCat call). |
| **1 of the original "6 paid" is the internal/admin account** (§4) — excluded from external conversion either way. | `role='admin'`. |
| **1 genuine paid conversion was deleted** and is invisible to any current-state query. | `paid-p1` email sent to a `userId` that returns `existsInUserTable: false`. `DeletedAccountLog` independently shows 16 `plan='pro'`-at-deletion rows (18 total deletions). |
| **2 genuine paid conversions downgraded/canceled to Free** and are invisible to a "current plan=pro" query. | `paid-p1` sent to two `userId`s that now resolve to `plan='free', isTestAccount=false`. One still carries a stale `stripeInterval='monthly'` (never cleared on cancellation — a minor, separate data-hygiene bug). |
| **1 more account** (`stripeCustomerId` set, currently `plan='pro'`, no comp flag, no `paid-p1` match) is a **probable** but unconfirmed purchase — most likely predates the `paid-p1` campaign-email code shipping. | Has a real Stripe customer ID (`cus_Ux3Dqflrbe7XhU`) but no subscription ID (expected for a one-time Lifetime charge) and `stripeInterval=null` (unexpected for a confirmed Lifetime — see §1.3). |
| **A test account was correctly excluded** by the original audit's `isTestAccount=false` filter, confirming that filter worked as intended. | One `paid-p1` recipient resolves to `isTestAccount=true`, `plan='pro'`. |

### 1.2 Corrected counts

| | Count | Basis |
|---|---|---|
| Total registrations ever detected (non-test) | **≥370** | 352 current + 18 deleted (`DeletedAccountLog`). **Caveat:** this assumes `DeletedAccountLog` itself has no rollout gap — unverified; if deletion logging started partway through GasCap's history (the same pattern found in every other table this pass touched), the true figure is higher. |
| Total trial starts | **≥370** (same population — every non-test signup is auto-enrolled in the 30-day trial, `app/api/auth/register/route.ts:108`) | Reconstructed, not event-based — `trial_started` only covers 2026-08-20 onward and undercounts (October 12 audit §2.2) |
| Currently active trials | **4** | Direct query, `isProTrial=true` |
| Matured/expired trials (non-admin) | **365** | 370 − 1 (admin) − 4 (in-flight) |
| Users who have **ever** completed a verified paid purchase (confirmed) | **5** | `paid-p1` signal, cross-checked against current state (72c9e982 deleted, 2b6a90bc + 59fa65e3 lapsed-to-free, c7e06325 + be4de691 current) |
| …plus 1 **probable**, unconfirmed | **+1** | `80a445ad` — real Stripe customer ID, no other confirming signal |
| Currently paid users (non-test, non-admin, non-comp) | **3** | c7e06325, be4de691, 80a445ad |
| Lifetime purchasers (confirmed) | **2** (`c7e06325`, `be4de691`) + **1 probable** (`80a445ad`) | `stripeInterval='lifetime'` (2) or Stripe customer with no subscription ID (consistent with a one-time Lifetime charge) |
| Monthly purchasers (confirmed) | **2** (`2b6a90bc`, and the excluded test account `743e736e`) — so **1** real Monthly purchaser outside test | `stripeInterval='monthly'` artifact + `paid-p1` |
| Formerly paid, now free/canceled | **2** (`2b6a90bc`, `59fa65e3`) | §1.1 |
| Formerly paid, now deleted | **1** (`72c9e982`) | §1.1 |
| Refunded users | **Not measurable.** No `refundedAt`/refund-flag field exists anywhere in `prisma/schema.prisma`; `DeletedAccountLog.reason` ("user_request"/"admin_action") does not distinguish a refund from an ordinary cancellation or an admin cleanup. This is a real, unresolved data gap, not a zero. |
| Admin/internal accounts excluded | **1** (`role='admin'`) | §4 |
| Comp/ambassador grants excluded from "paid" | **2** | `ambassadorProForLife=true` |

### 1.3 Corrected baseline, with the denominator the brief asked for

Using a **matured, external (non-admin) cohort** — the only defensible
denominator, since 4 users haven't had their 30-day trial run out yet and
the admin account was never a trial customer:

**Corrected trial→paid conversion: 5/365 = 1.37% (confirmed), or 6/365 =
1.64% if the one probable Lifetime purchase (`80a445ad`) is confirmed.**

**This is close to the October 12 audit's 1.7% headline number — but the two
numbers are not the same claim**, and treating them as interchangeable
would be the wrong lesson to take from this exercise. The original 6/352
figure got a similar-looking answer by **coincidentally canceling two
errors**: it counted 2 non-paying comp grants as "paid" (inflating the
numerator) while completely missing 3 genuine paid conversions that had
since been deleted or downgraded (which would have inflated both the
numerator and, for the deleted one, the denominator). The corrected figure
is lower-confidence in absolute terms (small-number statistics on 5-6
events) but is now built from verified, reconciled sources rather than a
single point-in-time table scan. **Do not label the original 1.7% "ground
truth"** — that label, which the October 12 audit used, was not earned by
its methodology; this section's number is.

**One number this pass could not improve:** refunds. If GasCap has had any
refunded purchase, ever, it left no queryable trace in this schema. That's
worth fixing (a `refundedAt String?` column, additively) independent of
Workstream 01.

---

## 2. Verified activation-before-purchase result — and a real correction to the October 12 audit

### 2.1 What the brief asked, and why it mattered

Phase 1B asked for exact timestamps, not lifetime totals, because a
lifetime usage count mixes activity that happened *after* a purchase in
with activity that happened *before* it. The October 12 audit's §2.4 table
used exactly the metric the brief warned against — all-time `calcCount`,
`vehicles`, `fillups`, `rentalSessions` — and concluded "5 of 6 paying
customers (83%) had used the product... before paying." **That conclusion
does not survive timestamp verification.**

### 2.2 Per-confirmed-purchaser timeline (internal IDs only, no PII)

| Purchaser | Signup → purchase gap | Vehicle/fill-up/rental activity before purchase | Vehicle/fill-up/rental activity, ever |
|---|---|---|---|
| `c7e06325` (Lifetime, confirmed) | **~10 minutes** (13:54:41 → 14:04:42) | None (first fill-up logged **14 days later**) | 1 fill-up (day 14), 0 vehicles, 0 rentals |
| `be4de691` (Lifetime via RevenueCat, confirmed) | **~32 seconds** (14:17:44 → 14:18:16) | None | **None, ever** — 0 vehicles, 0 fill-ups, 0 rentals |
| `2b6a90bc` (Monthly, confirmed, now lapsed to Free) | **~32 seconds** (11:57:23 → 11:57:55) | None | **None, ever** |
| `59fa65e3` (confirmed, now lapsed to Free) | **~6.6 minutes** (19:27:56 → 19:34:35) | None | **None, ever** |
| `72c9e982` (confirmed, now deleted) | **Not determinable** — `DeletedAccountLog` stores `deletedAt`, not `createdAt`, and `Vehicle`/`Fillup`/`RentalSession` are `onDelete: Cascade` (`prisma/schema.prisma:360,438,456,648`) — this user's activity history was **permanently destroyed** when the account was deleted. | N/A — data no longer exists | N/A |
| `80a445ad` (probable, unconfirmed purchase timing) | **Unknown** — no `paid-p1` email, no `AnalyticsEvent purchase_completed` row exists for this user, so there is no timestamp to anchor "before/after" against at all | Unknown | 1 vehicle, 1 fill-up — both logged **2 months after signup** |

### 2.3 Corrected finding

**Of the 4 purchasers where exact timestamps exist on both sides, zero
activated before purchasing — all four bought within minutes of signing
up, with no vehicle, fill-up, or rental activity recorded beforehand (and,
for 3 of the 4, no such activity recorded *ever*).** The October 12 report's
"activated before purchasing" cases were, in fact, cases where **some**
usage eventually appeared in the lifetime total — but that usage happened
after the purchase, in one case two weeks after. The audit mistook
post-purchase engagement for pre-purchase activation because it never
checked which side of the purchase event the usage fell on.

**What this does and doesn't change about Hypothesis H1:** the independent,
all-time fact that 53.7% of all 352 current signups never activate at
all is unaffected by this correction — that's a separate, correctly-measured
number. What's wrong is the *specific* claim that paying customers are
disproportionately drawn from the activated population. The verified
evidence now points the other way for this tiny cohort: **every purchaser
whose timing could be checked paid almost immediately, seemingly on the
strength of the pricing page / value proposition alone, not after trying
the product.** This is, at n=4, nowhere near enough to support a confident
new claim that "impulse purchase, not activation, drives conversion"
either — it's exactly as thin as the claim it replaces. The honest
takeaway is that **GasCap does not yet have enough real conversions to
characterize the activation→purchase relationship with any confidence in
either direction**, and the October 12 audit should not have asserted one.
Phase 3 of the original roadmap ("activation-focused fixes, informed by
Phase 1") should not proceed on the premise that fixing activation will
raise paid conversion — that premise is now unsupported, not confirmed.

**Correction to Hypothesis H1's ranking:** H1 (the 53.7% non-activation
rate) remains a real, independently-verified top-of-funnel problem worth
investigating on its own terms — a product that over half of signups never
use once is a problem regardless of whether it predicts who pays. But it
should no longer be cited as *the* lever for paid conversion specifically,
since the only verified purchase-timing evidence available points away from
that link. **H4 (acquisition/traffic quality) and simply growing the number
of real conversions before drawing further product conclusions** both move
up in relative priority as a result.

---

## 3. Matured-trial denominator

Stated explicitly per the brief's instruction not to use "all registrations"
when a trial hasn't had a chance to convert yet: **365** (§1.2) — total
detected registrations (370) minus the 1 internal/admin account minus the 4
currently in-flight trials. All conversion-rate claims in this document use
365 as the denominator, not 352 or 370.

---

## 4. Internal/test-account treatment

**Resolved without PII.** `User.role` is a plain, non-PII, server-resolved
string column (`'user' | 'admin'`, `prisma/schema.prisma:69`, read live from
the DB per `lib/adminAuth.ts`, never trusted from a client/JWT). Querying
`role` by itself (no email/name/phone) shows **exactly one** `role='admin'`
account among all 352 non-test users, and it is precisely the account
created in the first hour of GasCap's history with the outlier usage
profile the October 12 audit flagged (120 calculations, 4 vehicles, 23
fill-ups, 3 rental sessions, 145 active days). This is strong, non-PII,
structural evidence — not a guess — that this is the internal/admin
account, not an organic customer.

**No mutation performed.** `isTestAccount` was **not** set on this account,
per the explicit instruction. It remains `isTestAccount=false, role='admin'`
in production exactly as it was found. This document's own "external,
non-admin" counts throughout (§1–§3) exclude it by filtering on `role`, not
by changing the record.

**Still recommended:** Don's one-glance confirmation in the admin panel
remains worthwhile — `role='admin'` by itself doesn't prove the account was
never used by a real early customer who was later promoted to admin, though
the creation-timestamp coincidence makes that unlikely.

---

## 5. Exact signup-to-first-value measurement gaps

Checked the actual component code, not assumed. **Zero existing
instrumentation** in either onboarding surface:

- `components/UserModeSelector.tsx` — no `trackClientEvent`/
  `recordAnalyticsEvent` call anywhere in the file. No "shown" event, and
  (per CR-3B's finding, re-confirmed by reading the component) **no event
  is even structurally possible for "skipped,"** because the component has
  no skip/dismiss path to instrument in the first place.
- `components/OnboardingModal.tsx` — same: zero instrumentation.

Cross-referencing the existing, already-quite-mature event taxonomy
(`app/api/analytics/event/route.ts` — a strict per-event-type metadata
schema system, not an open-ended logger) against the exact path the brief
asked about:

| Step | Existing coverage | Gap |
|---|---|---|
| Registration completed | `signup_completed` (server) — **but only for Google/OTP paths**, per the October 12 audit's cited Finding A; email+password (the primary path) emits nothing | **Close this gap first** — it's a missing call site on an existing event, not a new event type. Highest-value, lowest-effort fix in this whole list. |
| Account/session ready | No distinct signal, and none needed — this is infrastructure, not a UX step; `signup_completed` already covers the moment that matters | None |
| Initial onboarding (`OnboardingModal`) shown/dismissed | **None** | Needs new instrumentation |
| `UserModeSelector` shown | **None** | Needs new instrumentation — this is the CR-3B-flagged blocking modal with no skip path; if it's where signups abandon, there is currently no way to see that |
| Mode selected (no "skipped" state exists in the UI) | **None** | Needs new instrumentation |
| Calculator reached | **None** — `calculator_completed` only fires on a *successful* calculation, not on reaching the input screen | Needs new instrumentation — this is the one genuinely missing split between "saw it" and "did it" |
| First calculation initiated/completed | `calculator_completed` (client, metadata `{calculator: 'target'\|'budget'\|'ev'}`) | Covered for "completed"; "initiated" (started typing/dragging but abandoned) has no signal — lower priority |
| Vehicle saved | `vehicle_saved` (server) | Covered |
| First fill-up logged | `fillup_logged` (server) | Covered |
| Returned another day | `User.activeDays` (not an event, but a reliable persisted signal) | Covered, with the existing caveat (October 12 audit, TC-2B Finding) that it only records days with a qualifying action, not mere visits |

---

## 6. Recommended event instrumentation (minimum, no duplication)

**Diagnosis only, per the brief — none of this is implemented.** Three new
client event types, following the exact existing pattern (strict metadata
schema, bounded enums, no PII, same allowlist/denylist machinery already in
`app/api/analytics/event/route.ts`):

1. **`onboarding_mode_selector_shown`** — fired once when `UserModeSelector`
   mounts. No metadata needed.
2. **`mode_selected`** — fired on the one action the modal supports.
   Metadata: `{mode: 'personal'|'gig'|'rental'|'fleet'}` (reuses the exact
   enum already on `User.userMode`).
3. **`calculator_viewed`** — fired once when a calculator tab/surface
   renders, distinct from `calculator_completed`. Metadata:
   `{calculator: 'target'|'budget'|'ev'}` (same enum `calculator_completed`
   already uses).

Plus the **zero-new-event-type fix**: wire `signup_completed`/`trial_started`
into the email+password registration path
(`app/api/auth/register/route.ts`), closing TC-2B's Finding A. This should
be sequenced **before** the three new events above — it fixes the
denominator for every other metric in this program, for free.

**Not recommended:** any new analytics provider, any new persistent JSON
store, or an "initiated-but-abandoned calculation" event (the UX cost of
instrumenting every partial drag/keystroke outweighs the diagnostic value at
this stage).

---

## 7. Status of the Phase 1D argument-parser fix

**Done, isolated, not merged, not pushed, not deployed**, per the explicit
instruction.

- **Branch:** `fix/conversion-funnel-argparser-digits`, in a separate git
  worktree (`/Users/dpark/Projects/gascap-argparser-fix`), based on
  `origin/main` at `26f6cfa`. The active session's own working branch
  (`feat/rental-history-reminders`, with its pre-existing uncommitted
  changes) was never touched.
- **Fix:** `scripts/diagnostics/conversionFunnelLib.ts`'s flag-name regex
  was `/^--([a-zA-Z-]+)(?:=(.*))?$/` — it excludes digits entirely, so any
  flag with a digit in its name (`--tc2a-start`) was rejected as
  `"Unrecognized argument"` before it ever reached the known-flag check.
  Changed to `/^--([a-zA-Z][a-zA-Z0-9-]*)(?:=(.*))?$/` (still requires a
  leading letter).
- **Fail-first proof:** confirmed directly, isolated from the file edit,
  that the old pattern does not match `--tc2a-start=...` and the new one
  does, while the new one still rejects a malformed flag (`--2fa=1`) and
  still matches every existing flag (`--days=14`, `--json`, etc.).
- **Tests added** (`__tests__/conversionFunnelDiagnostic.test.ts`): accepts
  `--tc2a-start`; accepts it alongside existing flags in the same
  invocation; still rejects a flag with no leading letter; still rejects a
  genuinely unknown digit-containing flag. **4 new tests, all passing.**
- **Full gate run on the isolated branch:**
  - `npx vitest run __tests__/conversionFunnelDiagnostic.test.ts` → **129
    passed** (125 pre-existing + 4 new).
  - `npm test` (full suite) → **184 test files, 3195 tests passed, 5
    pre-existing skips, 0 failures.**
  - `npx tsc --noEmit` → **0 errors.**
  - `npm run build` → **succeeded.** (The build regenerated
    `public/sw.js` as a side effect — that regenerated file was discarded,
    not committed, since it's unrelated to this fix.)
- **Commit:** staged and committed exactly the two intended files
  (`conversionFunnelLib.ts`, its test file) — nothing else.
- **Not yet pushed, no PR opened.** Will do either on Don's go-ahead — this
  respects the "no action visible to others without confirmation" rule
  separately from the "no merge/deploy without authorization" instruction.

---

## 8. Campaign attribution implementation packet

See the dedicated packet:
[`2026-10-12-workstream01-campaign-attribution-packet.md`](2026-10-12-workstream01-campaign-attribution-packet.md).
**Not implemented.** Per the brief, this is for ChatGPT's architecture/
security review before any code is written — it builds directly on the
TRNDY §13 design (already scoped in
[`2026-09-30-trndy-pre-meeting-readiness.md`](2026-09-30-trndy-pre-meeting-readiness.md))
and states explicitly that GasCap remains the entitlement system of record
and GHL never grants or modifies entitlement.

---

## 9. GHL consent / STOP / DND finding

**[VERIFIED FACT]** GasCap's own consent gate is real and is checked before
the one SMS call site that matters for marketing: `app/api/cron/email-
campaign/route.ts:143` only calls `sendGhlSms()` when **both**
`user.phone` and `user.smsOptIn` are true. The only other SMS call site,
`app/api/otp/send-phone/route.ts`, sends a one-time passcode the user just
requested — transactional, not marketing, and not gated on `smsOptIn` for
that reason (consistent with how OTP codes work generally).

**[VERIFIED FACT] — the open question.** There is **no path, anywhere in
this codebase, that reads GHL-side STOP/DND state back into GasCap.**
`User.smsOptIn` is GasCap's own flag, set only from GasCap's own UI
(`app/api/user/profile/route.ts`, signup). If a contact replies **STOP**
directly to a GHL-sent text — without ever touching GasCap's settings page
— `User.smsOptIn` stays `true` in GasCap's database, and the next scheduled
`sendGhlSms()` call will still be **attempted**. Whether that attempt
actually reaches the phone depends entirely on GHL/the carrier enforcing
the STOP at their end — which this repository has no way to observe or
confirm.

**[UNVERIFIED — exact question for Don to put to GHL support/docs]:**
*"When a contact in GasCap's GHL sub-account replies STOP to any text from
our A2P number, does GHL's Conversations API (`POST
/conversations/messages`, the exact endpoint `sendGhlSms()` calls) silently
refuse or error on a subsequent send attempt to that contact, or does it
attempt to send regardless and rely on carrier-level filtering?"* This
matters because `sendGhlSms()`'s code treats any non-OK response as a
loggable failure, not as a meaningful "this contact opted out" signal fed
back into `User.smsOptIn` — so even if GHL *does* refuse the send, GasCap
would never learn that this particular user is now out of sync and would
keep attempting. Given the prior A2P 10DLC link-filtering incident (Error
30007, documented in memory) already showed that "GHL will handle it" has
failed silently in production once, this should be confirmed before any
new Workstream-01 SMS volume ships — not assumed either way.

**No new SMS campaign was launched or drafted as part of this task.**

---

## 10. Recommended first UX experiment after the data is available

**[PRODUCT INFERENCE]**, revised in light of §2's correction: **not** an
activation-funnel redesign yet — that premise just lost its evidentiary
support. The actual highest-value first move is **getting the measurement
foundation in place and accumulating more real conversions before
committing to a product hypothesis**:

1. Close the Finding-A instrumentation gap (§6) — immediate, zero
   ambiguity about what it buys.
2. Ship the three new onboarding events (§6) and let them run for several
   weeks — not to redesign onboarding yet, but to see, for the first time,
   whether the `UserModeSelector` step itself is where signups abandon
   (CR-3B's standing concern), versus the calculator step, versus before
   any of it.
3. **Do not** build an activation-focused UX change on the strength of
   this document's n=4 purchase-timing sample. Revisit once either (a) the
   trial cohort has grown meaningfully, or (b) campaign attribution (§8) is
   live and shows whether traffic-quality (H4) better explains the gap than
   anything product-side.

---

## 11. Files changed

```
fix/conversion-funnel-argparser-digits (separate worktree, NOT merged, NOT pushed):
  M scripts/diagnostics/conversionFunnelLib.ts
  M __tests__/conversionFunnelDiagnostic.test.ts

main session branch (feat/rental-history-reminders): UNCHANGED —
  no files in the active worktree were modified by this task.

New docs (this task, not yet committed to any branch):
  docs/reviews/2026-10-12-workstream01-phase1-reconciliation.md  (this file)
  docs/reviews/2026-10-12-workstream01-campaign-attribution-packet.md
```

No ad-hoc diagnostic script used for the Phase 1A/1B database reconciliation
was committed or left in the working tree — each was written to
`scripts/diagnostics/_tmp_*.ts` for `railway run` execution and deleted
immediately after.

---

## 12. Tests run and results

| Command | Result |
|---|---|
| `npx vitest run __tests__/conversionFunnelDiagnostic.test.ts` (isolated branch) | 129/129 passed |
| `npm test` (isolated branch, full suite) | 3195/3195 passed, 5 pre-existing skips, 184/184 files |
| `npx tsc --noEmit` (isolated branch) | 0 errors |
| `npm run build` (isolated branch) | Succeeded |
| Fail-first proof (old regex vs. new, isolated Node snippet) | Confirmed: old rejects `--tc2a-start`, new accepts it, both still reject malformed/unknown digit flags |

No test was run against production; all production interaction in this
task was read-only Prisma queries via `railway run`, never a test suite
pointed at the live database.

---

## 13. Security/privacy implications

- **No PII was selected, logged, or printed** at any point in this task.
  Every query used internal `userId` values (truncated to 8 characters in
  this document) purely as a join key across tables, per the brief's own
  allowance ("anonymous internal identifiers only where absolutely
  necessary for reconciliation"). No email, name, phone, or Stripe/
  RevenueCat identifier was printed, except the one Stripe **customer ID**
  in §1.2/§1.3 (`cus_Ux3Dqflrbe7XhU`) — included because it is the specific,
  non-reversible-to-a-person handle Don needs to check this one probable
  purchase in the Stripe dashboard himself; it is not a secret (not an API
  key) and does not by itself identify a person without separate,
  permissioned access to the Stripe account.
- **No production data was mutated.** `isTestAccount`, `role`, and every
  other field inspected in this pass were read, never written.
- **The Phase 1D code change has no security implications** — it only
  broadens a CLI argument-parsing regex in a read-only diagnostic script
  that already requires `DATABASE_URL` and Railway credentials to run; it
  does not touch any request-handling code, auth, or entitlement logic.
- **The campaign-attribution packet (§8) is explicitly staged for security
  review before implementation** — it touches auth (every signup path) and
  payments (Stripe checkout metadata, RevenueCat attributes) and is
  therefore exactly the category CLAUDE.md's standing rule flags for
  ChatGPT review before merge.
- **The GHL SMS finding (§9) is a privacy/consent-process gap, not a code
  defect** — no code enforces or fails to enforce anything incorrectly; the
  gap is that no mechanism exists at all to detect divergence between
  GasCap's and GHL's opt-out state.

---

## 14. Decisions still requiring Don's authorization

- **D-1.** Whether to push `fix/conversion-funnel-argparser-digits` and
  open a PR (not merge) — the fix is tested and ready; pushing/opening a PR
  is withheld pending explicit go-ahead per the risk-based workflow.
- **D-2.** Whether to check Stripe customer `cus_Ux3Dqflrbe7XhU` directly in
  the dashboard to resolve the one "probable" Lifetime purchase (§1.2) —
  one glance, resolves the 5-vs-6 ambiguity.
- **D-3.** Whether to add a `refundedAt`/refund-tracking field — a real,
  currently-unfillable gap (§1.2) — as a small, additive, direct-SQL schema
  change (no blind `prisma db push`, per CLAUDE.md).
- **D-4.** Whether to proceed with the campaign-attribution implementation
  packet (§8) to ChatGPT review, and from there to implementation — touches
  auth + payments, requires sign-off per the standing three-party model.
- **D-5.** Whether to confirm the GHL STOP/DND question (§9) with GoHighLevel
  support before any new Workstream-01 messaging ships.
- **D-6.** Given §2's correction, whether to formally deprioritize
  "activation-focused UX fixes" in the Workstream 01 roadmap (originally
  Phase 3) until either more real conversions accumulate or campaign
  attribution data distinguishes traffic-quality from product friction —
  this document recommends deprioritizing it; Don may have offline context
  (e.g., qualitative user feedback) that argues otherwise.
- **D-7.** Whether the fix for TC-2B's Finding A (wire `signup_completed`/
  `trial_started` into the email+password registration path, §6) should be
  scheduled immediately, given it's zero-new-event-type and fixes the
  denominator for every future funnel metric — this document recommends
  yes, ahead of any new instrumentation.

**Stopping here, as instructed. Returning this report to Don for ChatGPT
review before any further implementation.**
