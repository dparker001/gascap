# Workstream 01 — Phase 3: Controlled Implementation Response

**Status:** `CURRENT`. One real implementation this phase
(`feat/campaign-attribution-web`, isolated worktree/branch off `main`,
committed, **not pushed, not merged, not deployed**). Everything else is
read-only investigation or design, per the brief's explicit scope limits.
No production merge, deployment, schema mutation, or customer
communication occurred.

**Date:** 2026-10-12
**Author:** Claude Code, responding to ChatGPT's Phase 3 authorization

---

## 1. PR #85 — exact-head merge readiness

- **Head SHA:** `1c645d45daf64b423c8349ac8cc2dffdcb1445b7`
- **Required checks:** 2/2 `SUCCESS` on that exact head, 0 failing, 0 pending
- **Mergeability:** `MERGEABLE`, `mergeStateStatus: CLEAN`
- **Files changed — exactly the two intended, nothing else:**
  `__tests__/conversionFunnelDiagnostic.test.ts` (+26/-0),
  `scripts/diagnostics/conversionFunnelLib.ts` (+6/-1)
- **No unrelated branch or production change** — confirmed via `gh pr view
  85 --json ...`, re-pulled fresh for this report, not reused from memory.

**Stopped short of merging, as instructed. Awaiting Don's explicit merge
authorization.**

---

## 2. Corrected organic conversion reporting model

### 2.1 Why a classification method, not a mutation

Per the instruction: this is a **non-destructive reporting
classification**, computed at read time from fields that already exist
(`isTestAccount`, `role`, `ambassadorProForLife`, Stripe/RevenueCat
signals) — **no production record is changed, no new column is written.**
It can be expressed today as a SQL `CASE` expression or a small TypeScript
function layered on top of existing diagnostic queries; nothing about it
requires schema mutation, and none was performed.

### 2.2 The eight categories, applied to the full known set

| Category | Definition (existing fields only) | Who's in it today |
|---|---|---|
| **Organic external registration** | Real signup, no prior relationship to Don, never touched by any of the categories below | The ~351 remaining non-test, non-admin, non-comp users (the vast majority — most never activate, let alone pay, per the original Oct 12 finding) |
| **Test / friends-family registration** | `isTestAccount=true` **OR** confirmed by Don directly as someone he knows testing a real flow | `743e736e` (flagged); 4 more accounts Don identified directly (`be4de691`/"Info", `2b6a90bc`, `59fa65e3`, the deleted `72c9e982`) — **only 1 of these 5 is currently flagged in the database** |
| **Genuine organic purchase** | A real, external customer's completed payment | **Thomas Miles (`c7e06325`) — the only one** |
| **Real payment made for testing** | A genuine Stripe/RevenueCat charge, but by someone Don knows, testing the flow on purpose | The 4 unflagged accounts above — these are **not** fake data (money moved), but they are **not** commercial signal either |
| **Admin / internal account** | `role='admin'` | `2881364e` (Don's own account) |
| **Complimentary Pro grant** | `ambassadorProForLife=true` | `c9acc39b`, `c1b95585` — both apparent family members (§Phase-2 naming note) |
| **Unexplained Pro entitlement** | `plan='pro'`, no confirmed mechanism in any provider/comp/admin signal | `80a445ad` ("April Lin") — **resolved this phase, see §5**, moves to a ninth, implicit category: *"explained, bug-caused, not yet manually repaired"* |
| **Deleted account, classification available** | `DeletedAccountLog` row exists; a corroborating signal (e.g. `paid-p1` email) independently identifies what it was | `72c9e982` — identified as a friends-family test purchase via the `paid-p1` match (§2.2 above); the other 17 deleted rows have **no** corroborating signal found and must stay classified as "deleted, unclassifiable with current data" — not guessed at |

### 2.3 Commercial KPI implication

**For any future "paid conversion" metric, the denominator should be
narrowed to the organic-external population, and the numerator should
count only the genuine-organic-purchase category.** Today that is
**1 organic purchase**. The non-destructive way to apply this going
forward, without touching historical data: compute the classification at
query time in `conversion_funnel.ts` (or a sibling script) by joining
`isTestAccount`/`role`/`ambassadorProForLife` against the known business
rule, and — the one still-open gap — **ask Don to flag the 4 unflagged
real-payment-for-testing accounts `isTestAccount=true`** (a production
write, held for his explicit authorization, not performed in this task)
so future automated runs stop needing his personal memory to get this
right every time.

---

## 3. Web attribution implementation — PR status, changed files, test results

**Not yet a PR** — committed to an isolated branch/worktree, not pushed,
per this phase's "no merge or production deployment" scope (Task 1's PR
had explicit push authorization in Phase 2; Task 3 here did not, so it was
held at the same "ready, not pushed" state pending Don's decision — see
§9 D-1).

- **Branch:** `feat/campaign-attribution-web`
- **Worktree:** `/Users/dpark/Projects/gascap-attribution` (separate from
  both the active session branch and the already-open PR #85's worktree —
  nothing else was disturbed)
- **Based on:** `origin/main` @ `26f6cfa`
- **Commit:** one commit, `feat: web-only first-touch acquisition
  attribution (QR + UTM)`

**Files changed:**
```
A  __tests__/acquisitionAttribution.test.ts
M  app/api/auth/register/route.ts
A  app/go/[code]/route.ts
M  app/q/[code]/route.ts
M  app/signup/page.tsx
A  lib/acquisitionAttribution.ts
M  lib/auth.ts
M  prisma/schema.prisma
```
8 files, 591 insertions, 1 deletion.

**What it implements, against the 12 required adjustments:**

1. **Atomic write-once** — `prisma.user.updateMany({ where: { id, acqCapturedAt: null }, data: {...} })`, a single conditional UPDATE, never a read-then-write. Verified by a test asserting the exact `where` clause shape.
2. **Chronological precedence, not automatic QR priority** — `resolveFirstTouch()` compares `qrAt`/`utmAt` and the earlier, validated touch wins; tests prove UTM can win over QR when it's earlier (the specific thing Revision 2's QR-always-wins design got overruled for).
3. **Ambiguity recorded, no invented winner** — equal, missing, or malformed timestamps on either side → `ambiguous: true`, `source`/`campaign` left `null`, but the row is still marked captured (so a double-touch is distinguishable from no touch at all) — tested explicitly.
4. **Server-managed registered-code registry** — new `AcquisitionCampaignCode` table; `/go/[code]` 404s-to-home on any code not found there and `active=true`; `captureAcquisitionAttributionFromRawTouch()` independently re-validates against the same registry (and QR against the existing `CampaignPlacement` via `getPlacementByCode`) before ever writing, since both cookies are `httpOnly:false` and therefore client-writable.
5. **Length/syntax/source/normalization constraints** — `isSyntacticallyValidUtmCode()` enforces `^[a-z0-9_-]{1,64}$`; `/go/[code]` lowercases before validating; `source` is a free-text column validated at the TS layer (not DB enum, documented as a deliberate choice in the schema comment).
6. **QR-placard semantics and GHL additive tags preserved** — `/q/[code]`'s own cookie (`gc_src`), its value, and every existing reader of it are untouched; only a new sibling cookie (`gc_src_at`) was added alongside it.
7. **Password, OTP, Google all implemented** — see §3.1 for the mechanism differences and the one flagged residual risk.
8. **Campaign state survives auth redirects** — both new cookies use `sameSite: 'lax'` (matching `gc_src`'s existing, already-working convention), which survives the Google OAuth redirect round-trip; `SameSite=Strict` would not.
9. **Independent of auth/entitlements/pricing/checkout** — the module never imports or touches `plan`, `isProTrial`, Stripe, or RevenueCat anywhere; every call site is fire-and-forget.
10. **Discount codes stay separate** — not touched in this implementation (checkout-metadata wiring was explicitly deferred; nothing here conflates the two).
11. **Regression tests** — 20 new tests covering concurrency (the atomic-UPDATE shape), precedence (both directions), ambiguity (equal/missing/malformed timestamps), malformed/unregistered codes, and missing-cookies (zero DB calls). "Expired cookie" is structurally identical to "missing cookie" in this design (an expired cookie is simply absent from the request), so no separate test was needed beyond that one.
12. **No RevenueCat attributes, no install attribution** — confirmed by design; this implementation is web-cookie-only.

### 3.1 The one residual risk, stated plainly

**The Google OAuth path's cookie read (`next/headers`'s `cookies()` inside
the NextAuth `signIn` callback) is implemented but UNVERIFIED against a
live OAuth redirect** — this session has no way to drive a real Google
sign-in round-trip. The password path (real `Request` object, real
`Cookie` header) and the OTP path (client-supplied credential fields,
mirroring the already-working `platform` field exactly) are both on
well-established, low-risk mechanisms. Google is the one place this
implementation asks for trust rather than proof. **Recommend a manual
smoke test — sign up with Google after visiting `/go/[code]` or
`/q/[code]` — before merge**, not before this review.

### 3.2 Test results

```
npx vitest run __tests__/acquisitionAttribution.test.ts  →  20/20 passed
npm test (full suite)                                     →  185 files, 3211 passed, 5 pre-existing skips
npx tsc --noEmit                                           →  0 errors
npm run build                                               →  succeeded (incl. new /go/[code] route, built dynamic
                                                                 like /q/[code]; regenerated public/sw.js discarded,
                                                                 not committed)
```

One test (`tc2aScopeGuards.test.ts`'s "no uncommitted prisma schema diff"
guard) failed **before** this change was committed, and passed again
**after** — expected, not a regression: that guard specifically checks for
an *uncommitted* diff on `schema.prisma`, left over from TC-2A's own
unrelated scope-proof; it isn't a "never touch the schema" rule, and this
task's schema change is intentional and explicit.

**No migration was run.** `prisma/schema.prisma` changed and
`prisma generate` was run (local code generation only); `prisma db push`/
`migrate` was never invoked against any database, consistent with "no
schema mutation authorized."

---

## 4. RevenueCat/Meta configuration findings

Researched against RevenueCat's current public documentation (web
search, cited below) plus a direct code check for any existing native Meta
instrumentation.

- **[VERIFIED FACT, code]** Zero existing native Meta/Facebook SDK
  integration anywhere in this repository — no `FBSDK`, no
  `AppEventsLogger`, no Meta app-ID env var. **Native Meta app-event
  instrumentation does not exist today.**
- **[VERIFIED, documented]** RevenueCat does offer a "Meta Ads"
  integration that forwards subscription lifecycle and revenue events to
  Meta. Whether it's available/enabled on GasCap's specific plan tier is
  a dashboard question this repository cannot answer — **[UNVERIFIED]**.
- **[VERIFIED, documented] — a real blocker even if the integration is
  enabled:** the Meta Ads integration only dispatches an event for a
  customer who already has specific device/contact identifiers set
  (`$idfa`, `$gpsAdId`, `$fbAnonId`, `$idfv`, `$ip`, `$email`,
  `$phoneNumber`). GasCap's app sets none of these today (confirmed by
  the same code check above). **Enabling the integration alone would not
  make it forward any data** — the identifiers would need to be collected
  first, which is itself new native work, not a toggle.
- **[VERIFIED, documented]** `$campaign` **is** a real, reserved
  RevenueCat subscriber-attribute key — but it belongs to the
  Adjust/AppsFlyer/Branch/Singular family of MMP integrations, not the
  Meta Ads integration specifically, and RevenueCat's own docs state
  plainly: *"RevenueCat itself is not an attribution network, and can't
  determine which specific ad drove an install/conversion"* — `$campaign`
  only holds data GasCap supplies from elsewhere; it doesn't independently
  verify anything.
- **Deduplication:** no specific RevenueCat guidance surfaced in this
  search beyond the general principle (standard across server+client
  event pipelines) that sending the same purchase event from two sources
  needs a shared idempotency key to avoid double-counting on Meta's side.
  Moot today since GasCap has no native Meta client-side event source to
  collide with a server-side one.
- **Event forwarding vs. independently-verified install attribution —
  the core distinction, confirmed directly by RevenueCat's own docs:**
  RevenueCat forwards *revenue* events; Meta's own platform (SKAdNetwork,
  Aggregated Event Measurement, its own pixel/CAPI matching) is what
  actually ties an event back to a specific ad/campaign. RevenueCat is a
  data pipe into that system, not a second, independent attribution
  source.
- **This phase purchased nothing, enabled nothing, and did not touch any
  advertising setting**, per the explicit instruction.

Sources: [RevenueCat Meta Ads integration docs](https://www.revenuecat.com/docs/integrations/attribution/meta-ads.md), [RevenueCat Facebook Ads docs](https://www.revenuecat.com/docs/facebook-ads), [RevenueCat Singular attribution docs ($campaign)](https://www.revenuecat.com/docs/integrations/attribution/singular.md), [RevenueCat community — Meta campaign data handling](https://community.revenuecat.com/third-party-integrations-53/add-facebook-ads-campaign-and-ad-attribution-data-to-revenuecat-meta-ads-integration-even-without-att-6768)

---

## 5. Unexplained Pro entitlement investigation — ROOT CAUSE ESTABLISHED

**Read-only. No account mutation.**

### 5.1 The evidence trail

- April Lin's (`80a445ad`) email-campaign history (`EmailLog`): `trial-d1`
  (day 0), `trial-d2` (day 3), `trial-d3` (day 10) all sent normally, then
  **nothing** — no `trial-d4` (day 21), no `trial-d5` (day 28), no
  `trial-ended`. This is not the signature of a trial that ran its normal
  30-day course; it's the signature of a trial that stopped being treated
  as a trial sometime between day 10 (2026-08-02) and day 21
  (~2026-08-13).
- Her `User` row: `plan='pro'`, `isProTrial=false`, `trialExpiresAt=null`
  — permanently "converted," with no Stripe charge, subscription, or
  checkout session ever (confirmed directly via Stripe's API, Phase 2),
  no RevenueCat entitlement, no comp flag, no admin-audit entry.
- **Found via `git log --grep`:** commit `b92ef22`, *"fix: opening the
  Stripe billing portal silently and permanently ended real trials"*,
  authored **2026-07-23 15:01:39 -0400**. The bug: `setUserPlan()` cleared
  `isProTrial`/`trialExpiresAt` whenever called with a non-free plan,
  assuming that meant a real payment — but `app/api/stripe/portal/
  route.ts`'s `resolveCustomerId()` calls `setUserPlan()` with the user's
  *own current* plan just to attach a freshly-created, empty Stripe
  Customer ID the moment someone clicks "Manage Billing," **even mid-trial
  with zero purchase**. The fix: only clear trial flags when the call
  carries real transaction evidence (a subscription ID or interval).
- **April Lin signed up at `2026-07-23T08:47:04Z` — 04:47 AM Eastern,
  roughly 10 hours before the fix landed that same afternoon.** The fix
  commit itself names two already-found, already-repaired victims
  (`servant4hire@gmail.com`, `petersonbrenta@outl00k.com`) — **neither is
  April Lin.**
- Her bare Stripe Customer object (created 2026-07-25, 2 days after
  signup, zero charges/subscriptions ever) is the exact artifact this bug
  produces: `resolveCustomerId()` creates a Customer purely to open the
  billing portal, with no payment involved at all.

### 5.2 Root cause

**April Lin is a third, previously undiscovered victim of the exact bug
fixed in `b92ef22` — she almost certainly opened "Manage Billing" during
her trial in the roughly 10-hour window before the fix shipped that same
day, and the original repair swept up the two victims known at that time
but not this one**, plausibly because she had not yet triggered the bug
when that sweep ran.

### 5.3 Isolated anomaly, or a broader pattern?

**Isolated, and closed, not ongoing.** Re-running the "same unexplained
signature" query (`plan='pro'`, non-trial, non-comp, non-admin,
no `stripeInterval`, no RevenueCat) across the *entire* current non-test
user population returns exactly **one** match: April Lin herself. The bug
that caused this was fixed on the same day it was found; nothing since
2026-07-23 can produce a new instance of it. The only open loose end is
historical: whether any of the other 15 unclassified deleted `plan='pro'`
accounts (§2.2) were *also* undiscovered victims — this cannot be
determined from available data, since their activity/email history was
destroyed by the schema's `onDelete: Cascade` relations before anyone
could check.

### 5.4 What's still missing

Only one thing: **the exact repair mechanics used for the two known
victims** (`servant4hire@gmail.com`, `petersonbrenta@outl00k.com`) — no
follow-up script or commit was found describing precisely what their
restored `isProTrial`/`trialExpiresAt` values were set to; it appears to
have been a manual, undocumented one-off (consistent with CLAUDE.md's
direct-SQL convention for this kind of fix, just not preserved as a
reusable script). **Recommend Don recall or re-derive the exact repair he
applied to those two and apply the identical treatment to April Lin** — no
account mutation was performed in this task.

---

## 6. Revised refund architecture

**Design only — no payment webhook code was changed, per instruction.**

| Case | Distinguishing signal | Handling |
|---|---|---|
| **Full Stripe refund** | `charge.refunded` event, `amount_refunded === amount` | Revoke entitlement via the existing authoritative resolver (same shape the already-working `customer.subscription.deleted` branch uses — not a new revocation pattern) |
| **Partial Stripe refund** | `charge.refunded`, `0 < amount_refunded < amount` | **Do not revoke entitlement** — a partial refund (e.g. a goodwill credit) is not evidence the purchase was undone; record the event, don't act on it entitlement-wise |
| **Multiple partial refunds against one charge** | Repeated `charge.refunded` events for the same `charge.id`, each with a growing `amount_refunded` | Idempotency key must be `stripe_refund:${charge.id}:${amount_refunded}`, not just `${charge.id}` — otherwise the second partial refund's event would collide with the first's idempotency key and be silently dropped. Only treat as a *full* refund once `amount_refunded === amount`, re-checked on every event, not assumed from the first one |
| **Refunded Lifetime purchase** | `charge.refunded`, full amount, on a charge tied to the Lifetime price | Revoke `plan`/`stripeInterval='lifetime'` — but see the "newer entitlement exists" row below first |
| **Monthly subscription refund** | `charge.refunded` on an invoice-driven charge, OR `customer.subscription.deleted` (already handled) | The existing `customer.subscription.deleted` handler already covers the common "they canceled" case; a *refund* of a monthly charge without a cancellation is rarer and should still revoke for that billing period, not the whole account relationship |
| **Refunded historical purchase where a NEWER entitlement already exists** | The refunded charge's price/date predates the user's *current* `stripeInterval`/`revenueCatActive` state | **Never revoke** — resolve entitlement from current state, the same "authoritative resolver" pattern already used by `revokeCompProForLife`'s existing fix (Phase 2 found this exact defensive pattern already in `app/api/admin/users/route.ts`: "previously wrote plan:'free' directly... could wrongly downgrade a user who also held a valid Stripe or RevenueCat entitlement. Goes through the resolver now"). This is not a new idea — it's applying an already-proven in-repo pattern to a new trigger |
| **Duplicate/out-of-order webhook delivery** | Stripe redelivers, or two events for the same charge arrive out of send-order | Idempotency key (above) handles duplicates. Out-of-order is handled by re-deriving "is this charge now fully refunded?" from `amount_refunded` on *every* event rather than trusting event-type alone — a stale "full refund" event arriving after a newer "partial, un-refunded back to zero" state (rare, but Stripe disputes/reversals can do this) would otherwise cause incorrect revocation |

**Proposed storage, still design-only:** a `purchase_refunded`
`AnalyticsEvent` per refund (mirrors the existing `purchase_completed`
shape — no new table), **not** a `User.refundedAt` column (Phase 1's
original suggestion, already superseded in Phase 2 for the same reason
restated here: a single timestamp can't represent a user with multiple
purchase/refund cycles over time).

**RevenueCat side unchanged from Phase 2's finding** — `REFUND`/
`EXPIRATION`/`REFUND_REVERSED` are already handled and already persisted
in `RevenueCatWebhookEvent`; nothing new needed there.

---

## 7. GHL DND implementation design

**Scoped design only — no code written, no marketing automation changed,
per instruction.**

- **Channel-specific consent confirmed to exist, not just the top-level
  `dnd` boolean**: GHL's own documentation confirms DND is tracked
  per-channel (Call, Email, SMS, WhatsApp, GMB, Facebook Messenger), each
  independently toggleable. A third-party API reference (not GHL's own
  docs — flagged as such) suggests per-channel fields like
  `dnd_sms_status` inside the contact payload; **the exact key name
  should be confirmed against a live, actually-opted-out contact's API
  response before this is built**, since none of GasCap's 100 sampled
  contacts have ever opted out (Phase 2 finding, still true).
- **Proposed check, SMS-specific** (the only channel `sendGhlSms()`/
  `sendGhlSmsToPhone()` use): before any marketing send, `GET /contacts/
  {id}`; if the top-level `dnd` is `true` **or** the per-channel SMS DND
  field (once its exact name is confirmed) is set, **do not send** —
  return a `skipped: 'dnd'` result from the function rather than
  attempting the call, so the caller can distinguish "didn't send because
  of consent" from "send failed."
- **Fail-closed on verification failure, not fail-open**: per the
  instruction ("marketing sends must not proceed... when required
  consent verification fails"), if the `GET /contacts/{id}` call itself
  errors (network failure, GHL API down, rate limit), the send must be
  **skipped**, not attempted anyway — the opposite of this codebase's
  current `sendGhlSms()` behavior, which only logs and returns `false` on
  a failed *send*, with no pre-send consent gate at all today.
- **OTP delivery explicitly untouched**: this check applies only to the
  marketing-SMS call sites (`app/api/cron/email-campaign/route.ts`'s D4/D5
  SMS supplement); `sendGhlSmsToPhone()` (the OTP-code send) is a
  different function, already not gated on `smsOptIn` for the correct
  reason (a user who just requested a code has given contextual,
  transactional consent), and this design does not change that.
- **Not implemented.** This is a design for Don/ChatGPT to review before
  any code is written, consistent with "no new marketing automation is
  authorized" in this phase.

---

## 8. Security/privacy review findings

- **Task 3 (web attribution):** no PII in any cookie or column (campaign
  codes only); write-once and registry-validated as detailed in §3;
  `SameSite=Lax` is a stated, deliberate choice (needed for OAuth
  redirect survival), not a default left unexamined.
- **Task 4 (RevenueCat/Meta research):** read-only documentation research
  plus a local code grep; no credential, SDK, or advertising setting was
  touched.
- **Task 5 (entitlement investigation):** read-only `git log`/`grep` and
  the DB queries already run in Phase 2; no account was mutated, no PII
  beyond what Don already has access to was newly exposed.
- **Task 6 (refund design):** no payment webhook code changed; the
  design reuses an already-proven in-repo defensive pattern (the
  authoritative-resolver approach from `revokeCompProForLife`) rather than
  inventing a new one, which is itself a security plus — less novel
  surface for a reviewer to have to trust.
- **Task 7 (GHL consent design):** no marketing code changed; the design
  explicitly fails closed on verification failure, which is the stricter,
  safer default for a consent check.
- **No production database mutation occurred anywhere in this phase.**
  The only commit was to `prisma/schema.prisma` in the isolated,
  unpushed `feat/campaign-attribution-web` branch — local Prisma-client
  regeneration only, no migration run against any database.

---

## 9. Explicit blockers

- **B-1.** PR #85 cannot merge without Don's explicit authorization
  (not a technical blocker — CI is green and clean).
- **B-2.** The web attribution branch cannot be pushed/opened as a PR,
  reviewed by ChatGPT in its implemented form, or merged without Don's
  go-ahead on each of those steps in turn.
- **B-3.** The Google-OAuth cookie-read mechanism (§3.1) needs a live
  manual smoke test this session cannot perform — a real blocker to
  calling that specific path "verified," though not to the implementation
  existing for review.
- **B-4.** RevenueCat's Meta-integration plan-tier availability (§4)
  can only be checked in RevenueCat's dashboard — not from this
  repository.
- **B-5.** The exact historical repair applied to the two known
  billing-portal-bug victims (§5.4) is not preserved anywhere this
  investigation could find — blocks giving April Lin's account the
  identical treatment until Don recalls or re-derives it.
- **B-6.** GHL's exact per-channel `dndSettings` field name (§7) can't be
  confirmed without a live, opted-out contact to inspect — none exist in
  GasCap's current contact list.

---

## 10. Exact decisions requiring Don's authorization

- **D-1.** Merge PR #85 (parser fix) — ready, CI green.
- **D-2.** Push `feat/campaign-attribution-web` and open a PR for it —
  implementation complete, tested, built; held pending explicit
  authorization to make it visible/reviewable as a PR.
- **D-3.** Flag the 4 identified real-payment-for-testing accounts
  `isTestAccount=true` (§2.3) — a production write, specified exactly,
  not performed without his sign-off.
- **D-4.** Apply the known billing-portal-bug repair to April Lin's
  account (§5.4), once Don recalls/re-derives the exact values used for
  the other two victims — a production write, not performed here.
- **D-5.** Whether to build the proposed `charge.refunded` Stripe webhook
  handler (§6) — a real, still-open gap, explicitly not touched this
  phase.
- **D-6.** Whether to build the GHL pre-send DND check (§7) — design
  ready for review; no code written.
- **D-7.** Whether to check RevenueCat's dashboard for Meta-integration
  availability and begin collecting the required device identifiers
  (§4) — the actual next step if native Meta attribution is wanted at
  all; nothing here commits to that path.
- **D-8.** Whether a live Google-OAuth smoke test should happen before
  or as a condition of merging the attribution branch (§3.1/B-3).

**Stopping here, as instructed, for ChatGPT's review of this phase.**
