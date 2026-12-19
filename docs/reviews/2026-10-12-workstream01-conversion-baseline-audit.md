# Workstream 01 — Conversion Growth Program: Baseline Audit & Diagnosis

**Status:** `CURRENT` (audit + synthesis). **Read-only.** No code, pricing, trial
eligibility, or production data was changed. No message was sent to a real
customer. No ad was launched.

**Date:** 2026-10-12
**Author:** Claude Code, at Don's direction, per the pasted "Workstream 01" brief
**Repo state at time of audit:** branch `feat/rental-history-reminders`, `main` unaffected.

**Label convention (matches the house style of prior audits in this folder):**
- **[VERIFIED FACT]** — read directly from the repository or queried, read-only, directly from the production database in this pass, with a citation.
- **[PRODUCT INFERENCE]** — a judgment call, built on verified facts, not itself directly measured.
- **[UNVERIFIED]** — could not be confirmed in this pass.

---

## 0. Why this document looks different from a typical first-draft audit

Before touching the database, I checked what already existed. **Most of what
Workstream 01 Task 1 asks for has already been done, thoroughly, in this
repo** — some of it in more depth than a single pass could repeat:

| Prior audit | Covers | Status |
|---|---|---|
| [`2026-09-01-trial-conversion-tc1-audit.md`](2026-09-01-trial-conversion-tc1-audit.md) (TC-1) | Full trial lifecycle, day-by-day journey, Free/Trial/Pro capability matrix, analytics event inventory, funnel measurability, top-5 non-conversion hypotheses | Read-only audit, code-verified |
| TC-2A (shipped, `18fe6db`) | Personalized trial-value recap injected into the Day-21/28 emails and the in-app `TrialExpiryBanner` | **Shipped to production** |
| [`2026-09-01-tc2b-conversion-measurement-design.md`](2026-09-01-tc2b-conversion-measurement-design.md) (TC-2B) | Full analytics-event inventory with trust tiers, activation-cohort definitions, a measurable-funnel matrix, exact SQL for every metric, sample-size math, security/privacy design | Read-only design doc |
| `scripts/diagnostics/conversion_funnel.ts` + `conversionFunnelLib.ts` (TC-2B-B) | **TC-2B's own recommended script, already built and merged** — computes activation, retention, recap attribution, checkout attribution, cohort maturity | **Already exists in the repo, tested** |
| [`2026-08-29-cr3-conversion-polish-audit.md`](2026-08-29-cr3-conversion-polish-audit.md), [`cr3b`](2026-08-29-cr3b-promotional-density-audit.md), [`cr3c`](2026-08-29-cr3c-pricing-upgrade-conversion-audit.md) (CR-3 series) | Promotional banner stacking/density per user-state, a modal-collision bug, pricing/upgrade entry-point inventory, a RevenueCat-Lifetime recognition bug | Read-only audits; several fixes already merged |
| [`2026-09-30-trndy-pre-meeting-readiness.md`](2026-09-30-trndy-pre-meeting-readiness.md) | Campaign-attribution readiness (visit→install→registration→trial→paid), GHL/TRNDY business context, rental-partnership integration ladder | Read-only audit ahead of the Oct 5 TRNDY meeting |

Every one of these explicitly flagged the same gap: **"PRODUCTION COHORT QUERY
NOT EXECUTED — no read-only access path available in this environment."**
That gap is now closed — Railway CLI is linked in this session
(`railway status` resolves to project **GasCap**, service `gascap`,
environment `production`), so **§2 below is the first pass that reports real
numbers** rather than a measurement design. Everything else in this document
is a synthesis of what already exists, re-verified only where the real data
changes the conclusion, plus the four things Workstream 01 asks for that no
prior pass covered: a ranked hypothesis list informed by real data, a GHL
architecture proposal, a phased roadmap, and a consolidated decision list for
Don.

**Engineering controls followed, confirmed:** no code was written to the
repository (two ad-hoc read-only diagnostic scripts were run via `railway
run` and then deleted — never committed, never written outside the local
checkout); no migration, commit, merge, or deploy occurred; no email/SMS/push
was sent; no ad was launched; no pricing or trial-eligibility value was
changed; `isTestAccount=true` rows were excluded from every query; no PII
(email, name, phone, Stripe/RevenueCat identifiers) was selected or printed —
only counts.

---

## 1. Current-state Conversion Audit — pointer, not a re-derivation

Re-reading and re-verifying TC-1/CR-3's hundreds of file:line citations in
this pass would be wasted effort — they're sound, dated two and six weeks
ago respectively, and I spot-checked (not exhaustively re-traced) that the
core mechanisms they describe are unchanged:

- **[VERIFIED FACT]** 30-day trial auto-granted on every signup
  (`grantNewSignupProTrial(user.id, 30)`,
  `app/api/auth/register/route.ts:108`), unchanged since TC-1.
- **[VERIFIED FACT]** Entitlement gating is server-side
  (`lib/serverPlan.ts`, `app/api/fillups/route.ts`,
  `app/api/rental-sessions/route.ts`) — TC-1's "P0: none found" (purchase
  technically broken) still holds; I found no new broken-purchase evidence.
- **[VERIFIED FACT]** `lib/ghl.ts` confirms GasCap→GHL contact sync, additive
  tagging, and GHL Conversations-API SMS exist (detail in §5).
- **[VERIFIED FACT]** GHL→GasCap flows exactly one direction today beyond
  that push: `app/api/webhooks/ghl-placement/route.ts` is a form-submission
  webhook for ambassador station placements — **not** a consent/opt-out, event,
  or entitlement sync. There is no GHL→GasCap webhook for SMS opt-out/DND
  status; GasCap's own `User.emailOptOut` is the only consent flag read
  server-side before a send (confirmed no `smsOptOut`/DND field in
  `prisma/schema.prisma`).

If you need the full day-by-day trial journey, the complete capability
matrix, or the banner-stacking detail, those are in TC-1/CR-3/CR-3B/CR-3C —
re-reading this document's citations table above is faster than re-running
the audit.

**What follows is new.**

---

## 2. Verified baseline metrics — the production data pull

### 2.1 Methodology and a critical caveat up front

**[VERIFIED FACT]** `scripts/diagnostics/conversion_funnel.ts` was run
read-only against production (`railway run --service gascap -- npx tsx
scripts/diagnostics/conversion_funnel.ts --since=2026-01-01T00:00:00Z
--until=2026-10-13T00:00:00Z`), plus two ad-hoc, read-only, non-committed
Prisma queries for context the script doesn't compute (overall `User.plan`
distribution; per-converter activation detail). All three are reproducible;
none wrote to the database.

**[UNVERIFIED — fixed in this pass, not yet in the script]** The script's own
CLI arg-parser rejects `--tc2a-start` and `--authoritative-start`-style flags
whose name contains a digit (`/^--([a-zA-Z-]+)(?:=(.*))?$/` excludes
`[0-9]`), so `--tc2a-start=...` throws `"Unrecognized argument"` — the
pre/post-TC-2A comparison section could not be run as designed. I worked
around it with `--since`/`--until` (unaffected, no digit in the flag name).
This is a small, real bug in `conversionFunnelLib.ts`'s regex, flagged here
rather than fixed (read-only scope) — see §7, Decision D-6.

**[VERIFIED FACT] — the single most important caveat on every number below:**
the `AnalyticsEvent` table's earliest row across **all** event types is
`2026-08-20T08:47:02.327Z` (979 total rows ever, as of this run). GasCap has
been live and accepting signups since **2026-03-27**. **Every event-based
metric in TC-2B's design — and everything the `conversion_funnel.ts` script
reports — only has visibility into roughly the last 7.5 weeks of a ~7-month
product history.** This was not knowable before this pass (no prior audit
had DB access to check it), and it changes the reading of every number TC-2B
drafted: the event-based "0.3% matured trial→paid" figure below is **not**
a measure of GasCap's true historical conversion rate — it's a measure of
conversion **since instrumentation began**, over a window that happens to
contain only one completed, event-visible purchase. The ground-truth number
is in §2.3.

### 2.2 Event-based funnel (the TC-2B-B script's output, `--since=2026-01-01 --until=2026-10-13`)

**[VERIFIED FACT]**

| Metric | Value |
|---|---|
| Reconstructed cohort size (non-test `User` rows created in window) | **352** |
| Activated (any usage) | 163 (46.3%) |
| Unactivated (zero calculations, zero vehicles, zero fill-ups, zero rentals) | **189 (53.7%)** |
| Returned another day (`activeDays ≥ 2`) | 155 (44.0%) |
| "Highly activated" (analysis hypothesis, not a validated threshold) | 31 (8.8%) |
| `trial_started` events (post-Aug-20 only; **excludes email+password signups per TC-2B Finding A**) | 77 events / 72 unique users |
| `trial_expired` events (post-Aug-20 only) | 122 events / 122 unique users |
| `trial_value_recap_viewed` (TC-2A's shipped feature) | 1 event / 1 unique viewer, ever |
| `iap_checkout_started` (native, client-reported) | 22 events / 5 unique users |
| `checkout_started` (web, server-authoritative) | **0** |
| `purchase_completed` (all providers, event-visible) | 1 event / 1 unique buyer (RevenueCat, iOS, Lifetime) |
| MATURED (30+ day) TRIAL → PAID, event-only | **0.3%** (1 of 348) |

That `trial_expired` (122 unique users) is nearly **double** `trial_started`
(72 unique users) is itself direct confirmation of TC-2B's Finding A: the
`trial_started` event undercounts the real cohort because email+password
signups — GasCap's primary signup path — never emit it. The event stream is
useful going forward; it is not a usable historical denominator.

### 2.3 Ground-truth baseline — direct `User` table query, the number that matters

**[VERIFIED FACT]** Querying `User.plan`/`isProTrial`/`stripeInterval`
directly (not through `AnalyticsEvent`) for all non-test users:

| | Count |
|---|---|
| Total non-test users | **352** |
| Currently `plan='free'` | 342 |
| Currently `plan='pro'`, `isProTrial=true` (active trial right now) | 4 |
| Currently `plan='pro'`, `isProTrial=false` (**genuinely paid, ever**) | **6** |
| Test accounts (excluded from all counts above) | 2 |

**Historical trial→paid conversion, ground truth: 6 / 352 = 1.7%.** This
directly confirms the task brief's "historical registration volume
approximately 350 users... historical paid conversion is extremely low"
without needing to take that framing on faith — it is now a verified,
reproducible number, and it is **5–6× higher** than the event-stream's 0.3%,
because the event stream missed 5 of the 6 real purchases (they happened
before `2026-08-20`).

**[UNVERIFIED — flagged, not resolved]** One of the 6 paid accounts was
created `2026-03-27T22:56:56Z` — the very first hour of the earliest
non-test user in the database — and has by far the heaviest usage of any
account in the dataset (120 calculations, 4 vehicles, 23 fill-ups, 3 rental
sessions, 145 active days). This has the profile of an internal/dev account
that was never flagged `isTestAccount=true`, rather than an organic
customer. I did not look up the account's email (out of scope — no PII was
selected), so I cannot confirm this either way. **If it is internal, true
external-customer conversion is 5/352 = 1.4%, not 6/352.** Don can confirm
this in one glance at the admin panel; I'm flagging it rather than silently
treating it as a real customer or silently excluding it.

### 2.4 The activation hypothesis, tested directly against the real converters

**[VERIFIED FACT]** Per-converter activation detail for all 6 paid accounts
(`calc` = calculator uses, `v`/`f`/`r` = vehicles/fill-ups/rental sessions,
`activeDays` = distinct days with a recorded action):

| Signed up | calc | vehicles | fill-ups | rentals | activeDays |
|---|---|---|---|---|---|
| 2026-03-27 (the likely-internal account, §2.3) | 120 | 4 | 23 | 3 | 145 |
| 2026-04-28 | 1 | 1 | 0 | 0 | 16 |
| 2026-07-16 | 8 | 0 | 0 | 0 | 8 |
| 2026-07-23 | 0 | 1 | 1 | 0 | 8 |
| 2026-08-11 | 5 | 0 | 2 | 0 | 6 |
| 2026-08-25 | 0 | 0 | 0 | 0 | 1 |

**5 of 6 paying customers (83%) had used the product — a calculation, a
saved vehicle, or a logged fill-up — before paying.** Exactly one of six
bought with zero recorded usage (`activeDays=1`, same day as signup). Set
against the **53.7% of all 352 signups who never use the product once**
(all-time, not just this window — confirmed by a separate all-time query):
paying customers are drawn almost entirely from the ~46% of signups who ever
activate. **This is now a data-backed finding, not a hypothesis**, and it
directly answers Task 3's instruction not to assume the trial length is the
problem — see §3, Hypothesis H1.

### 2.5 Platform and other context

**[VERIFIED FACT]**
- Signup platform breakdown: `web=105, ios=17, android=10, unknown=220`.
  **220 of 352 (62.5%) have no recorded signup platform** — `signupPlatform`
  was added to the schema after most of these users signed up; this is an
  instrumentation-rollout gap, not a real "unknown" source, and it means
  **platform-level conversion analysis has no reliable denominator for the
  majority of the historical cohort.**
- `plan x stripeInterval` breakdown surfaced a minor data-hygiene artifact:
  2 users show `plan='free'` with `stripeInterval='monthly'` still set — a
  lapsed/canceled Stripe subscription whose `stripeInterval` field was never
  cleared on downgrade. Low-impact (doesn't affect entitlement, which reads
  `plan`), but worth a one-line fix someday; not actioned here (read-only).

### 2.6 Data gaps Workstream 01 Task 2 asked about, answered plainly

| Requested | Status |
|---|---|
| Registered users | **352** (non-test), verified directly |
| Started and expired trials | **352** by reconstruction (everyone who signs up gets one); event-based `trial_started`/`trial_expired` counts exist only from 2026-08-20 and undercount (see §2.2) |
| First meaningful feature use | Measurable: 163/352 (46.3%) ever activated, all-time |
| First and second fill-ups | Measurable per-user via `Fillup` count; not separately aggregated into "≥2" in this pass — add to a follow-up if needed |
| Vehicle Garage usage | Measurable: per-user `Vehicle` count (used above) |
| Rental Car Mode usage | Measurable: per-user `RentalSession` count (used above); only 4 of 352 users have ever recorded one |
| Pro offer impressions | **Not reliably measurable historically** — `paywall_viewed` only exists from 2026-08-20 onward, client-reported |
| Checkout attempts | Web (`checkout_started`): 0 events in the entire window — either nobody attempted a web Stripe checkout since Aug 20, or (more likely, given 5 of 6 real purchases predate Aug 20) checkout activity is concentrated before instrumentation existed |
| Verified paid purchases | **6**, ground truth, §2.3 |
| Refunds and cancellations | **Not pulled in this pass** — `stripeSubscriptionId` is 0 for all non-test users, meaning no one currently holds a live recurring subscription row; a dedicated refund/cancellation query was out of this pass's scope and should be a named follow-up, not assumed zero |
| Source attribution | **Not available for the historical cohort.** No UTM/campaign column on `User`; this is the exact gap TRNDY §13 already documented in detail (see §5) |

---

## 3. Root-cause hypotheses — ranked by evidence, impact, effort, risk

Unlike TC-1's hypothesis list (which was necessarily speculative — no DB
access at the time), these are now weighted against real data.

### H1 — Activation failure, not trial length, is the dominant leak. **[HIGH confidence, HIGH impact, LOW effort to test further, LOW risk]**

**Evidence:** 53.7% of all 352 signups (all-time) never run a single
calculation, save a vehicle, or log a fill-up. 83% of actual paying customers
had activated first. A 30-day vs. 7-day trial argument is downstream of a
problem that happens in the first session, often the first few minutes.
Shortening the trial cannot fix a leak that occurs before day 1 ends for the
majority of signups; it could even reduce the trial pool's total
opportunity surface. **Do not treat the 7-day-trial question as this
program's first move** — it's priced lower than fixing activation, per the
brief's own instruction not to assume it's the answer.

**What this doesn't yet tell us:** *why* 189 people never activate — is it
onboarding friction, a confusing landing experience, the `UserModeSelector`
blocking modal CR-3B found with no skip path, drop-off before email
verification, or simply low-intent traffic (e.g., Facebook/Instagram clicks
that never meant to sign up)? That's the first thing a Phase-1 investigation
should answer (§6).

### H2 — Promotional density dilutes the free→trial→paid message for the ~46% who do activate. **[HIGH confidence per CR-3/3B, MEDIUM impact, MEDIUM effort, LOW-MEDIUM risk]**

CR-3/CR-3B already proved (not inferred) that a fresh signup can face up to
6–8 stacked banners/modals before reaching the calculator, several already
asking for money before the user has run one calculation, and CR-3B proved a
genuine modal-collision bug (`UserModeSelector` → `AdLandingBanner` back to
back). This doesn't explain the 53.7% who never activate at all (most of
these banners gate on having calculated once), but it plausibly explains why
even activated users see a confusing, serially-changing price anchor ($9.99
week 1, then $2.99/mo-or-$19.99 weeks 3–4, per TC-1 §9/§13) rather than one
clear offer.

### H3 — No personalized value demonstration at the highest-leverage moment, and the one fix already shipped (TC-2A) is nearly invisible in the data. **[MEDIUM confidence, MEDIUM impact, re-evaluate before building more]**

TC-2A shipped a personalized trial-value recap. In this pass's window, it
has exactly **1 recorded view, ever**. That is consistent with TC-2B's own
prediction (web-only, last-15-days-of-trial-only, requires non-zero
activity) — the eligible population is small by construction. **Before
investing further here, Phase 1 should answer: of the 4 currently-active
trials and the historical cohort, how many ever reach day 15+ of a 30-day
trial on the *web* with *any* activity?** If that number is structurally
small (plausible, given 53.7% never activate and native users never see the
banner at all per FINDING B), the ceiling on this mechanism's impact is low
regardless of copy quality — the leak above it (H1) matters more.

### H4 — Campaign/acquisition traffic quality is unmeasured, and Facebook/Instagram was the dominant historical source. **[MEDIUM confidence — directly stated in the brief, not independently re-verified by this pass; HIGH potential impact; MEDIUM effort]**

The brief states Facebook/Instagram generated most of the original 350
signups. §2.5 confirms there is **no acquisition-source column on `User`** —
this cannot be cross-checked against the activation/conversion data in this
database today. TRNDY §13 already scoped the fix (three nullable
write-once columns, a `/go/[code]` first-touch capture route, campaign
metadata on Stripe checkout). **If a large share of the 189 never-activated
signups trace to low-intent ad clicks rather than product friction, that
materially changes which lever (acquisition quality vs. onboarding UX)
Phase 1 should pull first** — and today nobody can tell which it is.

### H5 — Entitlement-correctness fragility (TC-1's finding) is a latent risk, not a conversion driver. **[Unchanged from TC-1, LOW priority for this program]**

`getLivePlan()` trusts the stored `plan` field rather than live-computing
trial expiry; correctness depends on the daily cron. No evidence found in
this pass that it has caused an actual free-ride incident (0 users show
`stripeSubscriptionId` set with `plan='free'`, which is the shape such an
incident would leave). Keep on the radar; not a Workstream 01 action item.

---

## 4. Measurement system — what to build, if anything, in Phase 1

TC-2B already designed this in full (event taxonomy, trust tiers, cohort
definitions, exact SQL, sample-size requirements, security/privacy pattern),
and TC-2B-B already *built* the recommended first step (a read-only
diagnostic script, not a dashboard — deliberately, per TC-2B §12.2, to avoid
hard-coding unvalidated activation thresholds into a UI before real data
existed). **The honest Phase-0 conclusion is: the measurement foundation
Workstream 01 Task 4 asks for already exists** — what's missing is:

1. **Campaign/UTM attribution** — the one genuinely unbuilt piece, already
   fully scoped in TRNDY §13 (3 nullable `User` columns, a `/go/[code]`
   route, write-once capture at every signup path, Stripe checkout metadata,
   RevenueCat `$campaign` attribute). ~2–3 days, touches auth + payments →
   **ChatGPT review required** per `CLAUDE.md`'s standing rule.
2. **The arg-parser bug** (§2.1) blocking the pre/post-TC-2A comparison —
   small, mechanical, should be fixed before the next diagnostic run.
3. **A refund/cancellation query** — not yet written; low effort, should be
   added as a named section in the next `conversion_funnel.ts` run or a
   small sibling script.
4. **GHL event synchronization** — covered next, §5. Nothing here requires a
   new third-party analytics provider or a new dashboard; CLAUDE.md's "no new
   persistent JSON stores" and TC-2B's "no dashboard yet" conclusions both
   still hold.

---

## 5. Proposed GasCap/GHL technical architecture

### 5.1 Current state (verified)

**[VERIFIED FACT]** GHL integration today is **almost entirely one-directional,
GasCap → GHL**:

- `upsertGhlContact()` (`lib/ghl.ts:56`) pushes name/email/phone/plan/locale
  to GHL on signup (`app/api/auth/register/route.ts`), OTP phone verify,
  profile update, QR-campaign lead capture, and an admin "comp Pro for
  life"/gift-redeem path. Plan tags (`gascap-free`/`gascap-pro`/`gascap-fleet`)
  are added **additively** (a deliberate, correct design — tags are never
  overwritten on re-sync, per the code comment at `lib/ghl.ts:79-82` and the
  memory note this matches).
- `updateGhlContactPlan()` fires from the Stripe webhook
  (`app/api/stripe/webhook/route.ts:472`) and gift redemption
  (`app/api/gift/redeem/route.ts:65`) to keep the GHL plan tag current on
  upgrade/downgrade.
- `sendGhlSms()`/`sendGhlSmsToPhone()` send transactional/campaign SMS
  through GHL's Conversations API from the A2P-approved number.
- Campaign attribution tags (`buildCampaignTags()`) exist specifically for
  the QR-placard pilot, not for Facebook/Instagram traffic.
- **The only GHL→GasCap webhook is `app/api/webhooks/ghl-placement`**, and
  it's scoped narrowly to ambassador station-detail form submissions — it
  has nothing to do with consent, messaging state, or entitlements.
- **No SMS/DND opt-out sync exists in either direction.** GasCap's own
  `User.emailOptOut` is read before email sends; there is no equivalent
  `smsOptOut` field, and GHL-side STOP/DND state is never read back into
  GasCap before `sendGhlSms()` fires. **[UNVERIFIED]** whether GHL's own API
  silently refuses to send to an opted-out number (plausible, A2P carriers
  generally enforce this) — not confirmed in this pass; worth a direct
  question to GHL support rather than an assumption either way, given the
  task brief's statement that "GoHighLevel will manage consent-based
  customer messaging."

### 5.2 Proposed architecture for consent-based messaging + conversion workflows

**[PRODUCT INFERENCE]**, built strictly on top of what already exists —
no new provider, no new persistent JSON store:

1. **Treat GHL as the consent system of record for SMS, GasCap as the
   system of record for email opt-out and entitlement state** — this
   matches what's already true in practice (GHL enforces A2P/STOP
   mechanics; GasCap already gates email sends on `emailOptOut`). Make
   this split explicit in a short internal doc rather than leaving it
   implicit, since Don's brief explicitly assigns GHL the consent role and
   the current code never states that assumption anywhere.
2. **Add the campaign-attribution columns from TRNDY §13** and have
   `upsertGhlContactWithCampaign()` (which already exists, currently used
   only for the QR pilot) carry Facebook/Instagram campaign tags the same
   way — this reuses the existing additive-tag mechanism rather than
   building a second one.
3. **Wire `trial_started`/`trial_expired`/`purchase_completed` server
   events to also fire a GHL tag update**, using the existing additive-tag
   pattern (`gascap-trial-active`, `gascap-trial-expired-unconverted`,
   `gascap-converted-monthly`/`gascap-converted-lifetime`). This lets GHL
   workflows (the win-back SMS sequence already does this via the
   `gascap-winback` tag, per memory) trigger consent-respecting, throttled
   messaging **without GasCap needing its own SMS-sending logic for new
   campaigns** — it already doesn't, and this keeps it that way.
4. **Do not build a GHL→GasCap entitlement sync.** Entitlements must stay
   resolved from GasCap's own database per `CLAUDE.md`'s standing rule;
   GHL should only ever receive state, never grant it.
5. **Explicitly confirm the SMS-opt-out question in §5.1** with GHL support
   or in their docs before relying on `sendGhlSms()` for any new
   higher-volume Workstream-01 messaging — the current win-back SMS
   deliverability incident (memory: A2P 10DLC link-filtering, Error 30007)
   is a reminder that "GHL will handle it" has already gone wrong once in
   production.

---

## 6. Phased 60–90 day roadmap

**[PRODUCT INFERENCE]**, sequenced so each phase's output gates the next —
consistent with the brief's own "scale-or-stop decision gates" ask and with
`feedback_risk_based_workflow` (LOW/MED risk work stays fast; payments/
pricing/entitlements work keeps full gates + ChatGPT review).

**Phase 0 (done, this document).** Diagnosis, real baseline numbers,
ranked hypotheses. Decision gate: Don picks which hypothesis Phase 1
investigates first (§7, D-1).

**Phase 1 (weeks 1–2) — Answer H1 before building anything.** Low
risk, no schema change: instrument *why* 53.7% never activate. Concretely:
session-replay or funnel-step logging on the signup → first-calculation
path (where exactly do the 189 drop?), and a one-time look at whether the
`UserModeSelector` blocking modal (CR-3B, no skip path) correlates with
non-activation. This is research, not a UX rewrite — don't change the
onboarding flow until Phase 1 shows where the drop actually is.

**Phase 2 (weeks 2–4) — Measurement foundation completion.** Fix the
arg-parser bug (§2.1); add campaign/UTM attribution per TRNDY §13 (requires
ChatGPT review — touches auth + payments); add a refund/cancellation
section to the diagnostic. Decision gate: does Facebook/Instagram traffic
show meaningfully different activation than other sources, once
attribution exists? That answers H4.

**Phase 3 (weeks 3–6) — Activation-focused fixes, informed by Phase 1.**
Whatever Phase 1 finds (e.g., a skippable mode selector, a faster path to
first calculation, reduced promotional density per CR-3/3B's already-proven
findings). This is the highest-leverage phase per H1/H2, and the smallest
risk category — no pricing or entitlement change required.

**Phase 4 (weeks 5–8) — GHL workflow wiring (§5.2 items 2–3).** Additive
tags on trial-state transitions; campaign tags beyond the QR pilot. No
entitlement logic moves into GHL.

**Phase 5 (weeks 6–10) — Trial-duration experiment, only if Phase 1–3 show
activation is fixed and conversion is still low post-activation.** Per the
brief's own instruction, this is explicitly **not** Phase 1 — it's gated on
evidence that trial length, not activation, is the remaining bottleneck.
Needs a real A/B framework (none exists today — TC-2B §7.3 already notes
TC-2A shipped to 100% with no holdout); building that holdout mechanism is
itself a task, not a flag flip.

**Phase 6 (weeks 8–12) — Controlled Meta acquisition test + scale/stop
decision.** Only after attribution (Phase 2) exists, so spend can be
measured against real activation/conversion, not signup volume alone.

**TRNDY/Howie Mandel ($39,900):** Per the brief, **not approved for payment
or implementation** — nothing in this roadmap assumes it. If/when it
proceeds, the TRNDY doc's §13 attribution work is a **precondition of launch,
not of this program** — the economics illustration in that doc
(~1,700 paid conversions needed to break even at a flat $25k fee, at a
10–20% trial→paid rate) should be re-run against the *real* 1.7% baseline
from §2.3, not the illustrative 10–20% figure — at 1.7%, the signup volume
required to break even on a flat fee is roughly 6–12× higher than that
doc's illustration assumed. This is a materially different negotiating
position and should be recalculated and shared with Don before any TRNDY
commercial terms are finalized.

---

## 7. Decisions requiring Don's approval

- **D-1.** Which hypothesis Phase 1 investigates first — this document
  recommends H1 (activation failure) over H4 (acquisition quality) or H3
  (recap visibility), but Don may have context (e.g., knowledge of the
  actual Meta campaign's targeting/intent quality) that reorders this.
- **D-2.** Whether the `2026-03-27` heavy-usage paid account (§2.3) is
  internal/Don's own account — changes the true external conversion rate
  from 1.7% to 1.4%. One-glance confirmation, not a research task.
- **D-3.** Whether to proceed with campaign/UTM attribution (§4 item 1,
  TRNDY §13) — touches auth + payments, requires a ChatGPT review packet
  per `CLAUDE.md` before merge, per the standing three-party model.
- **D-4.** Whether `sendGhlSms()`'s SMS-opt-out behavior should be
  independently confirmed with GHL before any new Workstream-01 messaging
  volume rides on it (§5.2 item 5) — given the prior A2P deliverability
  incident.
- **D-5.** Whether to build an A/B holdout mechanism before any
  trial-duration experiment (Phase 5) — none exists today, and without one
  a 7-day trial test would again be an uncontrolled pre/post comparison
  (TC-2B's §7.3 confound list would apply again).
- **D-6.** Low-priority: fix the digit-excluding regex bug in
  `conversionFunnelLib.ts`'s arg parser (§2.1) so `--tc2a-start` can be
  passed — small, mechanical, not security/payment-sensitive, but it's
  currently blocking one section of GasCap's own best diagnostic tool.
- **D-7.** TRNDY/Howie Mandel economics should be recalculated against the
  real 1.7% baseline (§6) before any commercial terms are finalized — flagged
  here because the existing pre-meeting doc's illustrative 10–20% trial→paid
  assumption is now known to overstate the real number by 6–12×.

---

## Appendix — exact commands run (read-only, reproducible)

```bash
# TC-2B-B's own script, read-only by design (see its header comment)
railway run --service gascap -- npx tsx scripts/diagnostics/conversion_funnel.ts \
  --since=2026-01-01T00:00:00Z --until=2026-10-13T00:00:00Z

# Two ad-hoc Prisma read-only queries, run from scripts/diagnostics/ (for
# node_modules resolution only) and deleted immediately after — never
# committed, never left in the working tree:
#   - User.plan / stripeInterval / isProTrial distribution (§2.3)
#   - Per-paid-user Vehicle/Fillup/RentalSession/activeDays counts (§2.4)
```

No other commands were run against production in this pass.
