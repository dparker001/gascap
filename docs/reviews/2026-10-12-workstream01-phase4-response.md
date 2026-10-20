# Workstream 01 — Phase 4: Final Review Packet

**Status:** `CURRENT`. One PR opened this phase (`#86`, campaign attribution
— pushed and opened per explicit authorization; **not merged**). One GHL
write attempt was blocked by this session's own permission system (not
performed, not worked around). No production mutation, schema migration,
customer messaging, or advertising change occurred.

**Date:** 2026-10-12
**Author:** Claude Code, responding to ChatGPT's Phase 4 instructions

---

## 1. PR #85 readiness

Reconfirmed, unchanged from Phase 3: head SHA
`1c645d45daf64b423c8349ac8cc2dffdcb1445b7`, 2/2 required checks `SUCCESS`,
`mergeable: MERGEABLE`, `mergeStateStatus: CLEAN`, exactly the two intended
files. **Not merged. Awaiting Don's authorization.**

---

## 2. Attribution PR — URL, exact SHA, CI, and the 9 investigated concerns

- **PR:** [dparker001/gascap#86](https://github.com/dparker001/gascap/pull/86)
- **Head SHA:** `a43274dda7191d4bec97d5cc6b612a4f77c759ce`
- **CI:** 2/2 checks passing, 0 failing
- **Files changed (11 total — 8 from Phase 3 + 3 from this phase's hardening):**
  `__tests__/acquisitionAttribution.test.ts` (+231),
  `__tests__/qrRedirectBackwardCompat.test.ts` (+82, new),
  `app/api/auth/register/route.ts` (+9),
  `app/go/[code]/route.ts` (+74, new),
  `app/q/[code]/route.ts` (+14/-1),
  `app/signup/page.tsx` (+18),
  `lib/acquisitionAttribution.ts` (+259, new),
  `lib/auth.ts` (+55),
  `prisma/schema.prisma` (+32),
  `scripts/add-acquisition-attribution-columns.mjs` (+66, new),
  `scripts/rollback-acquisition-attribution-columns.mjs` (+53, new)

### 2.1 The 9 concerns, each addressed

1. **Google OAuth cookie availability/redirect/callback behavior** — see
   §4 (its own numbered item). Not claimed as live-OAuth-verified.
2. **OTP client-supplied attribution and timestamp trust boundaries** —
   addressed with an explicit module-level doc comment
   (`lib/acquisitionAttribution.ts`): both cookies are `httpOnly:false` by
   design (the pre-existing `CampaignTracker` component already needs
   client-side read access), so the OTP path's client-resubmission isn't
   a *new* trust boundary — it's the same one the password path already
   has, just via a different transport. What's actually enforced,
   identically for every path: a code can only ever resolve to an
   already-registered row (never invented), and (new this phase) a
   timestamp must fall in a plausible window.
3. **Ambiguous attribution capture and recovery behavior** — documented
   explicitly: permanent under write-once by design; no automatic
   recovery; a future correction would need a manual admin action against
   that one row (no such tool exists or was built).
4. **Strict server-controlled source validation** — unchanged from Phase
   3, re-confirmed: both channels independently re-validated against
   their registries at capture time, regardless of what the cookie
   claims.
5. **Cookie tampering, replay, expiry, timestamp manipulation** — **new
   hardening this phase**: `parseTimestampMs()` now rejects a touch
   timestamp older than the cookie's own 90-day maxAge or more than 5
   minutes in the future, treating it as unparseable (→ ambiguous) rather
   than trusting it. 4 new tests prove this, including that the boundary
   itself isn't off-by-one strict. Replay of a cookie for a since-
   deactivated campaign code already correctly failed to attribute
   (checked at capture time, not cookie-set time) — unchanged, re-
   confirmed.
6. **Atomic first-touch under concurrent requests** — the mechanism is a
   single `UPDATE ... WHERE acqCapturedAt IS NULL` statement, which
   Postgres guarantees is atomic at the database-engine level; this isn't
   something application-level testing re-proves (the thing to verify is
   that exactly one such statement is issued, not a SELECT-then-UPDATE —
   already proven by the existing test asserting the exact `where` shape).
7. **Schema migration safety and rollback procedure** — **new this
   phase**: `scripts/add-acquisition-attribution-columns.mjs` (additive,
   `IF NOT EXISTS`, idempotent, ends with a read-only verification query)
   and `scripts/rollback-acquisition-attribution-columns.mjs`
   (destructive, prints before-state counts first, per CLAUDE.md's rule
   for destructive scripts). **Neither was run against any database.**
8. **Backward compatibility with existing QR-placard functionality** —
   **new this phase**: `__tests__/qrRedirectBackwardCompat.test.ts` locks
   in `/q/[code]`'s full pre-existing contract (including a sentinel
   behavior — `UNKNOWN:` prefix for an unrecognized code — that a first
   draft of this very test got wrong, caught by actually running it) and
   proves the new `gc_src_at` cookie is additive-only.
9. **Analytics behavior when campaign attribution is missing** — `null`
   on `acqSource`/`acqCampaign` is the correct, intentional "no
   attribution" state, never a placeholder. Nothing downstream reads these
   columns yet (the `--by-campaign` diagnostic flag remains explicitly
   deferred), so there is no current analytics behavior that could
   mishandle a null value — stated as a forward contract, not a present
   risk.

### 2.2 Test results (full, post-hardening)

```
npx vitest run __tests__/acquisitionAttribution.test.ts __tests__/qrRedirectBackwardCompat.test.ts
  -> 27/27 passed
npm test (full suite)        -> 186 files, 3218 passed, 5 pre-existing skips
npx tsc --noEmit              -> 0 errors
npm run build                  -> succeeded
```

**No SDK or paid dependency was introduced**, per the instruction — the
implementation uses only `next/headers`/`next/server` (already a Next.js
dependency) and the existing `pg`/Prisma stack.

---

## 3. Revised attribution security findings

- **No new attack surface for account takeover, privilege escalation, or
  financial harm.** The worst a malicious or confused client can do is
  misattribute their *own* account's acquisition-reporting row to a
  different, but still real and registered, campaign — never invent a
  campaign, never affect another account, never touch entitlement.
- **Timestamp plausibility bounds (§2.1 item 5)** close the one concrete
  tampering vector a reviewer would reasonably flag: forging an
  implausible (ancient or future) timestamp to force a precedence win.
- **The GHL/DND and refund findings in §9/§8 below have no bearing on this
  PR** — this PR touches none of that surface.
- **Honest self-correction, stated plainly rather than hidden:** the
  hardening pass's own test run caught two bugs in this phase's own
  prior work before they shipped — unrealistic timestamp fixtures in the
  Phase 3 precedence tests (now using a pinned, realistic `nowMs` anchor)
  and a wrong expected value in the new backward-compat test (the
  unknown-code sentinel). Both were found by running the tests, not by
  re-reading the code and assuming it was right.

---

## 4. OAuth verification status

**Not live-OAuth-verified. Stated precisely, not overclaimed, per the
explicit instruction.**

What **was** done: a temporary, unshipped scratch route
(`app/api/phase4cookieprobe/route.ts`, deleted immediately after use, never
committed) was hit against a real, running local Next.js 14 dev server
(not a unit-test mock) to test the exact primitive the Google `signIn`
callback's `cookies()` call depends on — reading request-scoped cookies
from inside a nested async function call, which is structurally identical
to how NextAuth internally invokes a configured callback (a plain function
call within the same request's execution, not a new HTTP request).

**Result:** `curl -b "gc_src_at=1234567890" http://localhost:3848/api/phase4cookieprobe`
→ `{"ok":true,"value":"1234567890"}`; the same request with no cookie
→ `{"ok":true,"value":"(cookie absent, but cookies() itself did not throw)"}`.
Both confirm `cookies()` works correctly in this exact Next.js
14/App-Router setup when called from a nested function.

**What this does NOT prove:** that NextAuth v4's own internal plumbing
(which this test did not exercise) preserves the same execution context
when it invokes the `signIn` callback specifically, or that a real Google
OAuth redirect round-trip (requiring real credentials and a reachable
callback URL, neither available in this session) behaves identically.
**A real Google sign-up smoke test — visit `/go/[code]` or `/q/[code]`,
then sign up with Google, confirm `acqSource`/`acqCampaign` populate on
the resulting `User` row — remains the recommended final verification
before merge**, now substantially de-risked rather than resolved.

(Full mechanism and cleanup already detailed in the commit message on
`feat/campaign-attribution-web` — restated here only as the verification
status, not re-derived.)

---

## 5. Migration/rollback plan

Already delivered in §2.1 item 7 — not duplicated here. Summary: additive
4-column + 1-table migration, `IF NOT EXISTS` throughout, ends with a
read-only verification query; destructive rollback drops the same
columns/table and prints before-state counts first. **Neither script was
run against any database.**

---

## 6. Commercial classification findings — revised, with the audit this time

### 6.1 The correction ChatGPT's instruction asked for

Phase 3's classification table implicitly treated "lacks `isTestAccount`"
as sufficient grounds to call the remaining ~351 users "organic external."
**That inference is not sound and is withdrawn.** The correct statement:
absence of a known disqualifying signal (test flag, admin role, comp
grant, a personal relationship Don has directly identified) is evidence of
*nothing disqualifying being known* — not positive evidence of being
genuinely organic. The revised categories:

| Category | Basis | Who's in it |
|---|---|---|
| **Confirmed organic customer** | A real, completed purchase, with no known personal/test relationship | Thomas Miles — the only one with *positive* confirmation on both counts |
| **Confirmed test/friends-and-family customer** | A real, completed purchase, where Don has directly identified a personal relationship | The 4 identified in Phase 2/3 (`be4de691`, `2b6a90bc`, `59fa65e3`, `72c9e982`) — only 1 of these 5 total is currently flagged `isTestAccount=true` |
| **Internal/admin account** | `role='admin'` | Don's own account |
| **Complimentary grant** | `ambassadorProForLife=true` | The 2 apparent family-member comp grants |
| **Unclassified** | Everything else — no known disqualifying signal, but also **no positive confirmation of being organic** | The remaining ~344 non-test, non-admin, non-comp, non-identified-friend signups. **This is the honest label for the bulk of the population** — not "confirmed organic," which Phase 3 incorrectly implied |
| **Deleted, insufficient evidence** | `DeletedAccountLog` row exists, no corroborating signal found | 17 of the 18 deleted rows (the 18th, `72c9e982`, has corroborating evidence via the `paid-p1` match and moves to the test/friends-and-family row above) |

**Practical effect on reporting:** the corrected trial→paid conversion
rate's *numerator* stays "1" (only a confirmed-organic purchase counts),
but the *denominator* question becomes more honest too: most of the ~365
matured cohort is "unclassified," not "confirmed organic" — the rate is
still computed the same way (1 / 365), but the label on the 364 who didn't
pay should read "unclassified, no purchase," not "confirmed organic, no
purchase." This doesn't change the number; it changes what the number is
allowed to be used to claim.

### 6.2 The `isTestAccount` audit, as required before any reclassification proposal

**Grepped every reference to `isTestAccount` across the live application**
(not just the diagnostic scripts already known about). It gates **real
product behavior**, not just reporting:

| File | What `isTestAccount=true` actually does |
|---|---|
| `app/api/vehicles/route.ts` | **Exempts the account from the vehicle-count limit entirely** — a test account can save unlimited vehicles regardless of plan |
| `lib/giveaway.ts` (line 447, comment: *"exclude test/internal accounts from draws"*) | **Removes the account from sweepstakes draw eligibility** |
| `app/api/cron/digest/route.ts`, `streak-reminder/route.ts`, `fillup-reminder/route.ts` | Skips the account from these scheduled emails/pushes entirely |
| `app/api/cron/getaway-reminder/route.ts`, `integrity-check/route.ts`, `trial-conversion/route.ts` | Excludes the account from each cron's candidate pool |
| `app/api/admin/founding-member-blast/route.ts` | Skips the account from this one-time blast |
| `app/api/stripe/webhook/route.ts` (referrer check) | Suppresses only a referral-credit-email notification to a test-account *referrer* — the underlying credit itself is unaffected |

**Conclusion: flagging the 4 friends-and-family accounts `isTestAccount=true`
would not be a clean, side-effect-free relabeling.** It would also exempt
them from vehicle limits and — the one with real compliance weight —
**retroactively and prospectively exclude them from the sweepstakes draw
pool.** Given they're real product users (not pure QA accounts), that
might be *wrong* to impose on them.

**Revised recommendation (unchanged from a preference stated in Phase 2,
now justified by this audit rather than asserted):** do **not** reuse
`isTestAccount` for this. Classify at the *reporting layer* only — a
derived/computed category (as in §6.1's table, applied at query time),
or, if Don wants it persisted, a new, narrowly-scoped column (e.g.
`knownRelationship: 'friend_family' | null`) that **no functional code
path reads** — reserved for reporting exclusion only. **No production
mutation was performed or proposed as ready-to-apply; this section is the
audited recommendation, not an action.**

### 6.3 A compliance angle this audit surfaced, worth Don's attention directly

Because `isTestAccount` already gates sweepstakes draw eligibility, and
the 4 friends-and-family accounts are **not** currently flagged, they are
**currently eligible to win GasCap's real-money sweepstakes** if they've
accumulated entries through ordinary use — the same draw pool any other
customer is in. Whether family/friends of the person running the
sweepstakes should be eligible at all is a fairness/compliance question
independent of the "clean KPI" question this task was actually about, and
this audit surfaced it as a side effect. Flagged for Don's judgment, not
acted on.

---

## 7. April Lin remediation proposal

**Read-only. No account mutation.**

| Field | Content |
|---|---|
| **Available evidence** | (1) `EmailLog`: `trial-d1`/`d2`/`d3` sent normally, then nothing — no `d4`/`d5`/`trial-ended`. (2) Current state: `plan='pro'`, `isProTrial=false`, `trialExpiresAt=null`, zero Stripe charges/subscriptions/sessions ever (verified directly via Stripe's API), zero RevenueCat entitlement, zero comp flag, zero matching admin-audit entry. (3) `git log`: commit `b92ef22` (2026-07-23 15:01 ET) fixes the exact bug — `setUserPlan()` wiping trial flags on any non-free-plan call, including the billing-portal's customer-ID-attach call, with zero purchase. (4) Timing: her signup (04:47 ET) precedes the fix by ~10 hours; the fix commit names two other victims, neither her. |
| **Confidence level** | **High.** Every piece of evidence is independently consistent with exactly one mechanism, and no alternative mechanism (comp grant, admin action, Stripe/RevenueCat purchase, gift redemption, a second bug) has any supporting signal at all. Not certain in the sense of a confirmed admin confession or a log entry naming her specifically — that evidence doesn't exist because the bug predates the audit logging that would have captured it. |
| **Current entitlement state** | `plan='pro'`, `isProTrial=false`, `trialExpiresAt=null` — full, permanent, unpaid Pro access. Unchanged since the bug occurred. |
| **Proposed correction** | Apply the **same treatment Don already used** for the two known victims from the same bug (`servant4hire@gmail.com`, `petersonbrenta@outl00k.com`) — not independently invented here, since the exact values used for those two were not found in this repository's history (§5.4 of the Phase 3 report, restated: likely a manual, undocumented one-off). **Recommend Don recall or re-derive that exact correction and apply it identically**, rather than this task guessing at a value (e.g., "restore a fresh 30-day trial" vs. "downgrade to Free" are both plausible but materially different choices with different user-fairness implications, and CLAUDE.md's "prefer settling a debt over revoking something a user was already shown" principle argues for whichever of those two was judged correct the first two times, applied consistently here). |
| **Customer impact** | If corrected by downgrading to Free: she loses unlimited fill-up logging and Rental Return access she's had (unknowingly, for free) for ~11 weeks. If corrected by restoring a trial: she gets a bounded, honest second chance rather than an indefinite free ride. Either way, she was never aware this was an error — the correction should not be presented to her as "we caught you," since she did nothing wrong. |
| **Rollback mechanism** | Whatever single-row UPDATE applies the correction should be preceded by a snapshot of her exact current field values (same CLAUDE.md "print before/after state" rule used in both prepared migration scripts this phase) — trivially reversible by restoring that snapshot if the correction turns out to be wrong. |

**Not performed.** Awaiting Don's explicit approval and his recollection
of the original two-victim repair, per instruction.

---

## 8. Refund architecture corrections

Revises Phase 3 §6 with the specific identifier/idempotency corrections
requested — the case table there is unchanged and not repeated; only the
identifier mechanics are revised:

- **Use the refund's own provider ID, not a derived composite.** Stripe's
  `charge.refunded` event payload includes the charge's `refunds` list,
  each with its own `re_...` ID — `refunded_history, duplicate-delivery, and
  out-of-order` handling should key on **that ID**
  (`stripe_refund:${refund.id}`), not the composite
  `charge.id:amount_refunded` Phase 3 proposed. The composite breaks if a
  refund is later adjusted/reversed and `amount_refunded` changes under
  the same key; the refund's own ID never does.
- **Idempotency needs two layers, matching the existing
  `purchase_completed` pattern exactly (not a new pattern):** the Stripe
  **event** ID (`event.id`, dedupes a redelivered webhook) *and* the
  **refund** ID (`refund.id`, dedupes two different events describing the
  same underlying refund — e.g. `charge.refunded` and a corresponding
  `charge.refund.updated`, if Stripe sends both for one action).
- **Authoritative current-state reconciliation, restated precisely:**
  never derive "is this account still entitled" from the refund event's
  own fields in isolation — always re-resolve through the existing
  authoritative resolver (`revokeCompProForLife`'s already-proven pattern,
  cited in Phase 3) against the account's *current* Stripe/RevenueCat
  state at the moment the refund is processed, not the state implied by
  the refund event alone.
- **Subscriptions vs. one-time Lifetime, as distinct identifier
  families:** a Monthly subscription refund should key on the
  **subscription** ID + **invoice** ID (Stripe ties a subscription refund
  to a specific invoice, and the existing `customer.subscription.deleted`
  handler already keys on subscription ID — reuse that, don't introduce a
  third identifier scheme); a one-time Lifetime refund has no subscription
  or invoice at all — it keys on the **charge**/**refund** ID pair only.
  Treating these as the same shape was the specific error Phase 3's design
  risked; corrected here.

**No payment webhook code was changed.** This remains design-only, per
instruction.

---

## 9. GHL consent verification

**Channel-specific semantics, now confirmed against the real API schema,
not a third-party guess.** Querying this connector's own tool definitions
(derived from GHL's actual OpenAPI contract, not web speculation) confirms
the contact object's write schema includes exactly three DND-related
fields: **`dnd`** (boolean, global), **`dndSettings`** (object, per-channel
— exact populated internal shape still not empirically observed, see
below), and **`inboundDndSettings`** (object, separate from outbound) —
this last field was not in Phase 3's finding at all and is a genuinely new
discovery: GHL distinguishes **inbound** DND (the contact doesn't want to
be able to message GasCap) from the outbound DND this task cares about
(GasCap shouldn't message the contact) — confirms the design should read
`dndSettings`, not `inboundDndSettings`, which is easy to get backwards.

**Attempted a controlled test, using an existing known test contact rather
than creating a new one** (creating a fresh contact in Don's live CRM with
no delete capability available in this connector would leave permanent
clutter — rejected as not "controlled" in the reversible sense). Read
Don's own test contact (`dparker001+gascap-testing@gmail.com`,
`MdECc9aW7Y4T9z7uKCs0`) to confirm its baseline (`dnd`/`dndSettings` both
absent from the response at default state — itself a finding: GHL omits
these fields entirely when unset, rather than always returning
`false`/`{}`). **The write to test a populated value was blocked by this
session's own permission system** ("External System Writes" — not
authorized to attempt a workaround, per the tool's own guidance, and I
did not). **The exact populated `dndSettings` internal shape (e.g.
per-channel sub-keys) remains unconfirmed** — this is the one item in this
phase that could not be completed as asked, and is reported as such
rather than guessed at.

**Focused test design (prepared, not implemented, per "no payment webhook
change" / "no new marketing automation" scope):**

| Test | Setup | Expected |
|---|---|---|
| STOP / global DND | Contact with `dnd: true` | Pre-send check returns `skipped: 'dnd'`, no send attempted |
| SMS-only DND | Contact with `dnd: false` but `dndSettings` indicating SMS is off (exact key TBD — the one unconfirmed item above) | Same — skipped for SMS specifically, unaffected for any other channel GasCap might someday use |
| Global DND, non-SMS send | N/A — GasCap only sends SMS via this mechanism today | Not applicable; noted so a future channel addition doesn't assume this test covers it |
| API error on the pre-send lookup | Simulate `GET /contacts/{id}` failing | **Fail closed** — skip the send, per the explicit instruction, not GasCap's current send-time-only failure handling |
| Missing contact (no GHL record yet) | Contact ID not found | Skip, log, do not attempt a send to an unresolvable contact |

**No promotional SMS was sent. No live workflow was changed.**

---

## 10. RevenueCat configuration findings — actual status, separated from documented capability

**Actual configuration status: cannot be checked from this session.**
Grepped `.env.example` and the full codebase for any RevenueCat
dashboard/management-API credential (distinct from the SDK public key and
the inbound webhook secret, both of which only let GasCap *receive*
events, not *query its own project settings*) — **none exists.** This
session has no access path to RevenueCat's dashboard or any API that
would answer "is the Meta integration actually enabled for this project."

**This is a materially different answer than Phase 3's**, which reported
documented platform *capability* (what RevenueCat's Meta integration can
do, per their public docs) without having distinguished that from actual
*configuration* (whether GasCap has it on) — the instruction's "report
actual configuration status separately from documented platform
capabilities" is a fair correction to make explicit: Phase 3 only ever
had the capability half of this answer, and should have said so more
plainly.

**No integration was enabled, no advertising identifier was collected, no
SDK was introduced, no cost was incurred.**

---

## 11. Decisions requiring Don's authorization

- **D-1.** Merge PR #85 (parser fix) — ready.
- **D-2.** Merge PR #86 (attribution) — ready, with the Google-OAuth
  live-smoke-test caveat from §4 stated in the PR description itself.
- **D-3.** Whether/how to classify the 4 friends-and-family accounts for
  reporting purposes **without** reusing `isTestAccount` (§6.2) — a design
  decision, not yet a production change.
- **D-4.** Whether family/friends of Don should be excluded from
  sweepstakes draw eligibility on principle (§6.3) — a new consideration
  this audit surfaced, entirely Don's call.
- **D-5.** Recall/provide the exact correction previously applied to the
  two known billing-portal-bug victims, so the identical fix can be
  proposed for April Lin (§7).
- **D-6.** Whether to grant this session (or a future one) write access to
  the `ghl-gascap` connector's `contacts_update-contact` tool, if
  completing the DND-shape verification (§9) is wanted — currently
  blocked by the session's own permission settings, not by GHL or by
  policy in this task.
- **D-7.** Whether to pursue RevenueCat dashboard access (a human login,
  not an API credential this session could use) to answer the Meta-
  integration-enabled question definitively (§10).
- **D-8.** Whether to implement the `charge.refunded` webhook handler
  (§8) — still not built, still flagged as a real, open gap.

**Stopping here, as instructed, for ChatGPT's review of this packet.**
