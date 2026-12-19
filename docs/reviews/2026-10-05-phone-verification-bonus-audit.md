# Phone Verification Bonus — Integrity Audit (READ-ONLY / DESIGN ONLY)

**Status: CURRENT findings + PLANNED design. Nothing implemented. No production writes.**
**Branch:** `audit/phone-verification-bonus` from `main` @ `b7005f0` (local, not pushed).
**Trigger:** the daily integrity check reports `phone-verified-no-bonus: 156` (seen in the PR #60 dry run, 2026-10-03).
**Production evidence:** `scripts/audit-phone-bonus-cohorts.mjs`, which reads only and returns aggregates (run 2026-10-05, `transaction_read_only = on`).

---

## 1. Business rule as implemented today
Two routes award the bonus, and both use the same resettable counter as their gate.

| Route | Trigger | Gate | Writes |
|---|---|---|---|
| `app/api/user/profile/route.ts` (since 2026-05-07, `6cc401b`) | First non-empty phone **saved** in Settings. **No OTP.** | `!existing.phone && phoneBonusEntries === 0` | `phoneBonusEntries = 25` |
| `app/api/otp/verify-phone/route.ts` (since 2026-06-25, `05cbdd2`; gate changed 2026-08-17, `6729ee9`) | Successful SMS **OTP verification** | `alreadyPaid = phoneBonusEntries > 0` | `phone`, `smsOptIn = true`, `phoneVerifiedAt = now`, and `phoneBonusEntries = 25` unless `alreadyPaid` |

**Reset.** `resetPeriodBonusEntries()` (`lib/giveaway.ts`, since 2026-08-07, `d38327e`) sets `phoneBonusEntries = 0` for **every user**, via an unconditional `updateMany`. It runs right after every draw:
- automated: `app/api/cron/giveaway-draw/route.ts`;
- admin: `app/api/admin/sweepstakes/route.ts`.

**Signup** (`app/api/auth/register/route.ts`) stores `phone` and `smsOptIn` directly. That is neither OTP nor a bonus.

**Net effect today:** "+25 for saving *or* verifying a phone, once per draw period that the counter happens to be 0".

## 2. Business rule as documented / user-facing
- **Help** (sign-up FAQ, giveaway FAQ): "verifying it earns +25 bonus giveaway entries" and "verifying your phone number in Settings adds +25 entries" (listed under "One-time bonuses").
- **AI assistant `APP FEATURES`:** "One-time bonuses: verifying a phone number in Settings earns +25 entries".
- **Translations, EN/ES:** `phoneNudgeTitle` "Verify your phone — get +25 entries" / "Verifica tu teléfono — gana +25 entradas".
- **Official sweepstakes rules / AMOE:** no mention of a phone bonus.

**Authoritative rule (documented):** +25, **one-time per account**, for **verifying** a phone, not merely saving one.

**Amount drift (documentation only):** `lib/giveaway.ts` `EntrantRow.phoneBonusEntries` has the comment "+30 one-time for adding phone number in settings". **No computation uses 30**: both writers set 25, and the draw sums the stored value. That comment is stale on both the amount and the trigger. `lib/users.ts` ("one-time +25, paid on first successful verification") matches the documented intent, but not the profile route.

**Conflict:** the profile route's "save = +25" contradicts the documented "verify = +25". Which route is canonical is a **product decision for Don**. The documentation, nudge copy and integrity wording all say **verify**.

## 3. Every code path that awards / resets / reads
- **Award:**
  - `app/api/user/profile/route.ts` (save);
  - `app/api/otp/verify-phone/route.ts` (OTP).
- **Reset:** `lib/giveaway.ts resetPeriodBonusEntries()`, called by `cron/giveaway-draw` and `admin/sweepstakes`.
- **Read, draw weight:** `lib/giveaway.ts getEligibleEntrants()` (selects the column; `entryCount` includes `phoneBonusEntries`). The weighted pick at `lib/giveaway.ts` ~L664–671 and ~L827–833 uses `entryCount`.
- **Read, user/UI:**
  - `app/api/user/giveaway-entries/route.ts` (entry total plus `phoneBonusEntries` and `phoneVerified`);
  - `app/giveaway/page.tsx` (breakdown row "phone");
  - `components/native/tabs/RewardsTab.tsx` (the nudge now keys on `phoneVerified`, not the counter).
- **Read, integrity:** `app/api/cron/integrity-check/route.ts` (`phoneVerifiedAt != null AND phoneBonusEntries = 0 AND NOT isTestAccount`).
- **No analytics or audit event records a phone verification or a bonus award.**

### Lifecycle (with the points where state becomes ambiguous)
```
signup ──(phone + smsOptIn stored, no OTP, no bonus)──────────────────────────┐
                                                                               ▼
phone SAVE in Settings ──[gate: phone was null && counter==0]──► counter = 25  │  ⚠ A: +25 without verification
                                                                               │
phone OTP VERIFY ──[gate: counter == 0]──► phoneVerifiedAt = now, counter = 25 │  ⚠ B: gate reads a resettable counter
                                                                               ▼
draw: entryCount = … + counter ──► weighted pick (real odds)                   │
                                                                               ▼
period RESET (after every draw): counter = 0 for ALL users                     │  ⚠ C: erases the only "was paid" evidence
                                                                               ▼
next period: clear+re-save phone ──► gate passes again ──► +25                 │  ⚠ D: repeatable, no OTP
             verify a new number ──► gate passes again ──► +25                 │  ⚠ E: repeatable via OTP
2026-08-17 backfill: phoneVerifiedAt := '2026-08-17T00:00:00Z' for 152 users   │  ⚠ F: "verified" set by proxy
             with phone + smsOptIn (signup data), no OTP evidence               ┘
```

## 4. Is the `156` finding trustworthy? **No.**
- **The counter carries no history.** `phoneBonusEntries` is **0 for all 352 users**, because the Sep 30 reset zeroed it. So `phoneBonusEntries = 0` says nothing about past payment.
- **`phoneVerifiedAt` is mostly a proxy.** 152 of the 156 share one bulk timestamp, **`2026-08-17T00:00:00.000Z`**: the Aug 17 backfill of "phone + smsOptIn". Signup stores exactly that pair with no OTP, so this cohort is overwhelmingly **signup-entered phones, not verifications**. The Aug 17 commit message called it "real, unresolved debt"; that conclusion rested on the proxy.
- **The other 4 are real OTP verifications** (timestamps 2026-08-18 → 2026-09-10). All came *after* the Aug 17 gate fix, under which OTP success **deterministically** set `phoneBonusEntries = 25` (there is no failure branch other than an exception, which would also have prevented `phoneVerifiedAt` from being written). They were then reset by the Aug 31 / Sep 30 draws. **They were almost certainly paid.**

## 5. Production cohort counts (aggregates, 2026-10-05)
Draws on record: 2026-04 (drawn 05-20), 2026-05 (06-06), **2026-08 (08-31 01:39Z)**, **2026-09 (09-30 02:26Z)**. There were no June or July draws. Resets exist since 08-07, so they ran after the Aug and Sep draws. **Latest reset: 2026-09-30 02:26Z.**

| Cohort | Count | Draw-eligible now* |
|---|---|---|
| All users | 352 | 10 |
| Phone on file | 181 | — |
| `phoneVerifiedAt` set | 156 | 2 |
| SMS opt-in | 156 | — |
| 1. Verified **before** the latest reset | 156 | 2 |
| 2. Verified **after** the latest reset | **0** | 0 |
| 3. `phoneBonusEntries = 25` | **0** | 0 |
| 4. `phoneBonusEntries = 0` | **352** (all) | 10 |
| 5. Phone on file, never verified | 25 | 1 |
| 6a. "Verified" by the 08-17 **backfill stamp** | 152 | 2 |
| 6b. Verified by a **real OTP** timestamp | 4 | 0 |
| 7. Bonus present without verification (old save-bonus, current state) | 0 (history erased by reset) | 0 |
| 8. Test/internal accounts verified | 0 (1 test account total) | — |
| **Flagged now** (verified ∧ bonus 0 ∧ non-test) | **156** = 152 backfill + 4 OTP | 2 |

\*Draw-eligible pool = non-test, plan `pro`/`fleet`, email verified. The draw additionally requires ≥1 active day in the period.

## 6. Strong candidates genuinely owed +25 in the current period
**0.** No user completed OTP verification after the latest reset (09-30) with a missing bonus.

## 7. Evidence for older users
| Cohort | Evidence | Conclusion |
|---|---|---|
| 4 OTP verifiers (08-18 → 09-10) | Real `phoneVerifiedAt`; the code path at that time awarded deterministically | **Paid** (by code path; the counter is since reset) |
| 152 backfill-stamped | Only "phone + smsOptIn existed on 08-17" — the same data signup stores without OTP. No OTP record (codes are deleted on use), no analytics/audit event, draw records hold only the winner's total. | **Unknown, and mostly not verified.** The DB cannot separate true pre-08-17 OTP verifiers from signup-only users. |
| Pre-08-07 save-bonus recipients | Counter values before the first reset, which the reset erased | **Unknown** from DB. The 08-17 commit noted only **8** users had ever received +25 at that time. |

**External evidence that may exist (not accessed; contains PII, so it's Don's call):**
- the OTP route tags GHL contacts with source **"GasCap Phone Verify"**, while signup uses a different path;
- a read-only GHL lookup could identify which backfilled users truly OTP-verified before 08-17.

## 8. Duplicate-award risks (today's code)
| Scenario | Double award? |
|---|---|
| Verify → reset → **verify a different number** (Settings shows verify whenever the number differs from saved) | **YES**, +25 again each period. The phone-uniqueness check only blocks numbers owned by *other* accounts. |
| Save phone → reset → **clear phone** (stored `null`) → **re-save** | **YES**, +25 again each period, **no OTP**. |
| Save (+25 via profile) → same period OTP verify | No (counter > 0). |
| Save (+25) → reset → OTP verify | **YES**, a second +25. |
| SMS opt-out / re-opt-in | No (the toggle never touches the counter). |
| Concurrent profile save + OTP verify, same period | No double: both *set* 25, which is idempotent. Not atomic, but harmless. |

## 9. Impact on actual giveaway weighting
- `phoneBonusEntries` is part of `entryCount`, which **is the weight** in the real draw.
- A missing or extra phone bonus changes real odds, but only for **draw-eligible** users (Pro/Fleet, email verified, non-test, active that period). Today that is **10 users**, and **2 of the flagged 156**.
- For free users it only affects UI totals.
- Draw records store only the winner's `entryCount` and `totalEntries`, so per-user historical impact can't be reconstructed.
- **Historical note (out of scope):** before the 08-07 reset existed, a one-time +25 kept counting in every later draw (Apr/May).

## 10. Recommended durable state model
Separate **lifetime grant** from **current-period contribution**. This mirrors the existing, correct email pattern (`emailVerifyBonusGranted` gates `verifyReminderBonusEntries`).

**Option A (recommended): `phoneVerificationBonusGrantedAt String?`**
- Additive, nullable, no default.
- Set exactly once, in the same atomic statement as the award.
- `phoneBonusEntries` stays the **current-period** counter, still reset monthly.
- **Award (OTP route):** a conditional update `WHERE id = $user AND phoneVerificationBonusGrantedAt IS NULL` → set `phoneBonusEntries = 25`, `phoneVerificationBonusGrantedAt = now`. Concurrent requests can't double-grant, and no reset or number change can re-grant.
- **Profile route:** stops awarding (saving ≠ verifying). This needs Don's decision.

**Option B: `phoneVerifyBonusGranted Boolean @default(false)`**
- Identical semantics, and closest to `emailVerifyBonusGranted`.
- Records no timestamp, which loses audit value.

**Option C (no schema): use `AnalyticsEvent` as a ledger.** Insert an idempotency-keyed `phone_bonus_granted` event and gate on it.
- **Not recommended:** it couples entitlement to an analytics table not designed for authorization.

**Also recommended: `phoneVerificationSource String?`** (`'otp'` | `'legacy_backfill_2026_08_17'`), or an equivalent marker. This keeps "verified by OTP" distinguishable from the 08-17 proxy. Alternatively, a remediation decision could re-stamp or clear the backfill cohort.

**Invariants:**
- granted at most once per account;
- the reset removes the period contribution but never the grant;
- saving, changing or re-verifying a phone can't grant again;
- the integrity check can tell apart:
  - never granted;
  - granted earlier and reset;
  - granted this period;
  - verified but missing the award.

## 11. Recommended integrity-check correction
Replace `phone-verified-no-bonus` (it keys on the resettable counter) with:
- **`phone-otp-verified-no-grant` (error):** `phoneVerificationSource = 'otp' AND phoneVerifiedAt IS NOT NULL AND phoneVerificationBonusGrantedAt IS NULL AND NOT isTestAccount`. These are users who truly completed OTP but never got the promised award.
- **`phone-bonus-without-grant` (error):** `phoneBonusEntries > 0 AND phoneVerificationBonusGrantedAt IS NULL`. This catches an award that skipped the marker.
- **`phone-grant-this-period-missing-entries` (warn):** `phoneVerificationBonusGrantedAt >= <latest reset> AND phoneBonusEntries = 0`. This is a current-period award failure.
- Keep the check (don't delete it); it becomes accurate. Until the schema lands, the current check should be treated as **known-inaccurate**, not as debt.

## 12. Schema change required?
- **Yes, for the durable fix:** one additive nullable column (Option A or B), plus the optional `phoneVerificationSource`. This needs separate production authorization (direct additive SQL, as with PR #58).
- **No** schema is needed to remove the profile-route award or to correct the stale comment.

## 13. Proposed remediation / backfill (NOT executed)
After the column lands and Don decides the rule, run a one-off script. It would state READ/WRITE in its header, print before/after counts, and be idempotent.
- **4 OTP verifiers:** set `phoneVerificationBonusGrantedAt = phoneVerifiedAt` and `source = 'otp'`. **No new entries:** they were paid in their period.
- **152 backfill-stamped: Don decides.** Options:
  - **(i) Goodwill grant.** Set `phoneBonusEntries = 25` for the **current period only**, plus `grantedAt = now`. This affects real odds only for the 2 draw-eligible users, and it changes entry values, so it needs explicit approval.
  - **(ii) Mark `source = 'legacy_backfill_2026_08_17'`, no grant.** Let them earn +25 by actually verifying via OTP. The nudge would need to key on `source = 'otp'` to invite them.
  - **(iii) Read-only GHL cross-check** to find true pre-08-17 OTP verifiers, then grant only those. This involves PII, so it's Don's call.
- **25 phone-on-file, never verified:** no action. They can verify normally.

## 14. Nearby one-time bonus fields reset by `resetPeriodBonusEntries()`
| Field | Gate | Same risk? |
|---|---|---|
| `verifyReminderBonusEntries` (email verify +25/+10) | **`emailVerifyBonusGranted`** (permanent) | **No.** This is the correct pattern. |
| `firstCalcBonusEntries` (+5) | permanent `calcCount + budgetCalcCount === 0` (and the counter) | **No.** Permanent counts gate it. |
| `streakMilestoneBonusEntries` | permanent `streakMilestonesHit[]` | **No.** |
| `dailyBonusEntries` | permanent `dailyBonusDays[]` (per-day idempotency) | **No.** |
| `priceReportEntries`, `gigLogEntries` | per-event, not one-time | **No.** |
| **`phoneBonusEntries`** | **the resettable counter itself** | **YES. This is the only one.** |

## 15. Recommended sequencing before Part B
1. **Don decides:**
   - canonical trigger (verify-only? remove the save award?);
   - Option A vs B;
   - treatment of the 152 backfill cohort (i / ii / iii).
2. **Fix PR:**
   - the additive column(s), under separate production authorization;
   - an atomic one-time grant in the OTP route;
   - profile-route award removed (if approved);
   - integrity check rewritten per §11;
   - the stale `+30` comment fixed;
   - regression tests for every §8 scenario.
3. **Remediation script** under Don's authorization, read-only dry run first.
4. Then the **Part B B1 proof-of-concept**.

The queued "Scope refuel recovery lookups by userId" task is independent and can run at any time.

**Nothing in this audit changes production. No entries granted, no counters reset, no draw or odds touched, no Part B work.**
