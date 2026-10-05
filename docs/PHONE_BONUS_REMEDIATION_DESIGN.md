# Phone Verification Bonus — Remediation Design / Implementation Plan

**Status: PLANNED — READY FOR DESIGN APPROVAL.** Nothing implemented, migrated or backfilled. No giveaway entries changed. No Part B work.
**Basis:**
- `docs/reviews/2026-10-05-phone-verification-bonus-audit.md`, accepted by ChatGPT ("AUDIT ACCEPTED; remediation design approved in principle, with additional requirements A–E");
- `main` @ `b7005f0`.

**Proposed baseline** (needs Don's explicit authorization):
- **+25 giveaway entries, one time per account, after a successful phone OTP verification.** Saving a phone alone awards nothing.
- No blanket award to the 152 legacy proxy records.

---

## 0. Additional findings since the audit (inputs to this design)
1. **Settings "✓ Verified" is not OTP-based.** On load, `app/settings/page.tsx` sets verified when `d.phone && d.smsOptIn`, not from `phoneVerifiedAt`. Signup stores exactly that pair, so signup users with an SMS-consented phone are shown "Verified" without ever doing OTP.
2. **SMS consent is coupled to verification by design.** The Settings copy reads "We'll text a code to verify your number and enable SMS alerts". The OTP route sets `smsOptIn = true`, the SMS status card is "read-only — set by phone verification", and "Remove" clears phone and `smsOptIn` together. Signup can also set `smsOptIn` without OTP.
3. **The draw has no lock between snapshot and reset.** The cron and admin paths both run `runWeightedDraw()` (reads entrants, picks) → `recordDraw()` → `resetPeriodBonusEntries()` (unconditional `updateMany`, all users), as separate statements.
4. **OTP consumption isn't atomic with the award.** The code row is read, compared in JS, then deleted, and the user update is a separate statement afterwards. Two concurrent submissions can both pass the check, and a failure after the delete leaves the code consumed with nothing persisted.
5. **Official rules omit achievement bonuses.** The rules' plain-English summary and Section 4 describe daily use, streaks, Lifetime and referral bonuses. They **do not disclose** the phone bonus, or any other implemented achievement bonus: email verify, first calculation, daily gift box, price reports, gig logs, consistency, community. See §E; this needs Don's (and likely counsel's) decision.

---

## 1. Proposed schema fields and invariants
All additive, nullable, no default, `User` only. Direct SQL, never `prisma db push`.

| Field | Type | Meaning |
|---|---|---|
| `phoneVerificationBonusGrantedAt` | `TEXT NULL` (ISO, DB clock) | **Lifetime** marker: the one-time +25 was granted. Never cleared by resets, phone changes or re-verification. |
| `phoneVerificationBonusGrantSource` | `TEXT NULL` | `'otp'` (granted by the live OTP path) or `'legacy_otp_inferred'` (the 4 historical OTP verifiers; inferred from the code path, not a ledger). Any future remediation grant gets its own value (e.g. `'remediation_YYYY_MM'`). |
| `phoneVerificationSource` | `TEXT NULL` | Provenance of `phoneVerifiedAt`: `'otp'` or `'legacy_proxy_2026_08_17'`. |
| `phoneVerifiedNumber` | `TEXT NULL` | The **normalized** number (E.164) that `phoneVerifiedAt` refers to. |

`phoneBonusEntries` is unchanged: it stays the **current-period** contribution and is still reset after each draw.

**Invariants:**
- **I1, one grant per account:** `phoneVerificationBonusGrantedAt` goes from NULL to a value at most once.
- **I2, consistent award:** a grant and its current-period credit are written in the same transaction. `phoneBonusEntries > 0 ⇒ phoneVerificationBonusGrantedAt IS NOT NULL`.
- **I3, provable verification:** "verified" means `phoneVerificationSource = 'otp' AND phoneVerifiedNumber = normalize(phone)`. Legacy proxy rows are never treated as proven verification.
- **I4, resets touch only the period credit:** the period reset clears `phoneBonusEntries` only, never the grant or verification fields.
- **I5, exactly-once counting:** each grant's +25 is counted in exactly one draw (§4).
- **I6, consent stays its own state:** `smsOptIn` / `smsOptInDate` are not derived from the verification fields (§3).

## 2. OTP / profile behaviour
**OTP route (`/api/otp/verify-phone`) becomes one transaction** (§4C): consume the code atomically, mark the current number verified, and conditionally grant.
- Verification succeeds whether or not a grant happens.
- The response gains `bonusGranted: boolean`, so the UI never claims +25 that wasn't granted.

**Profile route (`/api/user/profile`):**
- **Remove the +25 save award** (Don decision D1).
- Saving a phone **never** sets verification or a grant.
- If the normalized saved number differs from `phoneVerifiedNumber`, clear `phoneVerifiedAt`, `phoneVerificationSource` and `phoneVerifiedNumber`: the current number becomes unverified. **The grant is untouched.**

**Signup:** unchanged. It stores the phone (unverified) and consent as given.

## 3. Phone-change verification handling
- **Normalization:** a single `normalizePhone()` (US-default E.164: digits, leading `+1`). It reuses or extracts the logic of `toE164` in `lib/ghl.ts` and is used by:
  - profile save;
  - OTP send/verify (including the `OtpCode` key `phone:<normalized>`);
  - the comparisons below;
  - the phone-uniqueness check.
- **"Verified" in the UI = I3**, served by `/api/user/profile` and `/api/user/giveaway-entries` as `phoneVerified`. Settings stops inferring it from `phone && smsOptIn`.
- **Changing a verified number:** the saved number becomes unverified (fields cleared per §2). Settings shows "Verify" for the new number, and the grant stays.
- **Verifying a replacement number:** the OTP path sets the verification fields for the new number. The grant is already set, so no second +25 (I1).
- **Rewards nudge** (`RewardsTab`, giveaway page):
  - grant NULL and not verified → "Verify your phone — get +25 entries";
  - grant set and current number unverified → "Verify your new number" with **no** +25 promise;
  - verified → no nudge.
- **SMS consent (I6):** verification and consent stay separate states. The current product deliberately captures consent *through* the verification step, with disclosure text. Recommendation (**Don decision D3**):
  - keep the existing disclosure;
  - set `smsOptIn = true` on OTP only when the disclosure was shown in that flow;
  - **never** re-enable consent for a user who opted out unless they re-confirm;
  - "Remove phone" continues to clear consent;
  - changing the number keeps consent only if the user re-confirms on the new number.

  A2P/consent wording changes need Don's approval.

## 4. Atomic grant and draw-reset concurrency
**C. One atomic OTP transaction (PostgreSQL):**
```sql
BEGIN;
SELECT pg_advisory_xact_lock_shared(<GIVEAWAY_PERIOD_LOCK>);            -- see B
DELETE FROM "OtpCode"
 WHERE email = 'phone:' || $normalized AND code = $code AND expires > now()
 RETURNING 1;                                   -- 0 rows → invalid/expired → ROLLBACK, 400
UPDATE "User" SET phone = $normalized, "phoneVerifiedAt" = now()::text,
       "phoneVerificationSource" = 'otp', "phoneVerifiedNumber" = $normalized
       /* consent per D3 */
 WHERE id = $userId;
UPDATE "User" SET "phoneVerificationBonusGrantedAt" = now()::text,
       "phoneVerificationBonusGrantSource" = 'otp', "phoneBonusEntries" = 25
 WHERE id = $userId AND "phoneVerificationBonusGrantedAt" IS NULL
 RETURNING 1;                                   -- 1 row → bonusGranted = true
COMMIT;                                         -- GHL sync only after commit
```
- **Repeated or concurrent OTP submissions:** `DELETE … RETURNING` consumes the code exactly once, so only one request proceeds.
- **Changed numbers, profile updates, future resets:** the conditional `WHERE … GrantedAt IS NULL` makes a second grant impossible. The profile route no longer awards, and resets never clear the marker.
- **Concurrent grants:** two grant attempts serialize on the user row; the loser updates 0 rows.
- **Partial failure:** any error rolls back the code consumption, the verification and the grant together. The user can retry the same code, and the marker and credit can never disagree (I2).
- **Expired code:** cleanup stays a separate statement outside the transaction, as today.

**B. Draw-reset race:** today a grant committed between the entrant snapshot and `resetPeriodBonusEntries()` is erased without being counted.

**Recommended, B1: a period lock.**
- The draw's critical section (snapshot → pick → `recordDraw` → reset) runs in one interactive transaction holding `pg_advisory_xact_lock(<GIVEAWAY_PERIOD_LOCK>)`.
- OTP grants take the **shared** form of the same lock.
- A grant therefore lands either fully before the snapshot (counted in this draw, then reset) or fully after the reset (kept, and counted in the next draw). That is exactly once (I5).
- Grants made after the last-day draw count toward the next period. That's the intended next open period, because the current one has closed.
- **Impact:** the draw functions (`runWeightedDraw`, `recordDraw`, `resetPeriodBonusEntries`) must accept a transaction client. No change to odds, eligibility, prize or schedule. The lock is held for milliseconds, and grants wait at most for one draw.
- **Needs approval (D4)** because it touches the drawing path.

**Alternative, B2: no draw-transaction change.** The reset becomes conditional: `… SET phoneBonusEntries = 0 WHERE phoneVerificationBonusGrantedAt <= $snapshotAt`, with `$snapshotAt` read from the DB clock immediately **before** the entrant query.
- **Residual:** a sub-second window remains, where a grant whose transaction started before the snapshot commits after it.
- **Mitigation:** the §6 warn check (`phone-grant-open-period-missing-credit`).

**Alternative, B3: derive the contribution** from the grant timestamp versus stored draw snapshot boundaries.
- This needs a new `GiveawayDraw` boundary column, which is a schema change to the draw table.
- It has the same visibility issue unless locked. **Not recommended.**

## 5. Historical migration and cohort treatment
**Explicit, reversible, and writing ONLY the new columns.** It never touches `phoneVerifiedAt`, `phoneBonusEntries`, `phone` or `smsOptIn`, and **never** turns proxy rows into verifications or grants.

| Cohort (prod 2026-10-05) | Evidence | Treatment |
|---|---|---|
| **4 real OTP records** (`phoneVerifiedAt` ≠ legacy stamp; 08-18 → 09-10) | Real OTP timestamps; the post-08-17 code paid deterministically | `phoneVerificationSource = 'otp'`; `phoneVerifiedNumber = normalize(phone)` **only if** the number still exists; `GrantedAt = phoneVerifiedAt`, `GrantSource = 'legacy_otp_inferred'`. **No new entries** (they were credited in their period). |
| **152 legacy proxy** (`phoneVerifiedAt = '2026-08-17T00:00:00.000Z'`) | Only "phone + smsOptIn existed on 08-17", the same data signup writes without OTP | `phoneVerificationSource = 'legacy_proxy_2026_08_17'`; `phoneVerifiedNumber` NULL (verification unproven); **GrantedAt NULL** (payout unknown). They can earn +25 by real OTP; whether to invite them is **D2**. No blanket award. |
| **25 phone on file, never verified** | `phoneVerifiedAt` NULL | No change. They can verify normally. |
| **Historic profile-save payouts** (pre-reset; "8 had +25" on 08-17) | Counter values erased by resets; no ledger | **Unidentifiable.** No marker, so they could earn +25 once more via OTP. Accept, or **D5**. |
| Test accounts | `isTestAccount` | Same rules; excluded from integrity counts. |

**Script:**
- header **WRITES**;
- dry run by default, prints before/after counts per cohort;
- idempotent: sets only rows where the new columns are NULL;
- `--apply` only under the production gate;
- emits a reversal file of the affected ids, kept in the scratchpad, never committed.

**Reversal:** NULL the four new columns for the listed ids. No existing column is touched, so reverting fully restores today's state.

**Resulting states are distinguishable:**
- verified + granted (`source = otp`, grant set);
- verified but genuinely unpaid (`source = otp`, grant NULL; should be 0);
- previously granted and normally reset (grant set, `phoneBonusEntries = 0`);
- legacy uncertain (`source = legacy_proxy_…`).

## 6. Proposed integrity checks
These replace `phone-verified-no-bonus` **in the same deploy that ships them**, after the migration has populated the new columns. The old check is never removed without its replacement.

| Id | Rule | Severity |
|---|---|---|
| `phone-otp-verified-no-grant` | `phoneVerificationSource = 'otp' AND phoneVerificationBonusGrantedAt IS NULL AND NOT isTestAccount` | error |
| `phone-bonus-without-grant` | `phoneBonusEntries > 0 AND phoneVerificationBonusGrantedAt IS NULL` | error |
| `phone-grant-unsourced` | `phoneVerificationBonusGrantedAt IS NOT NULL AND phoneVerificationBonusGrantSource IS NULL` | error |
| `phone-verified-number-mismatch` | `phoneVerificationSource = 'otp' AND (phoneVerifiedNumber IS NULL OR phoneVerifiedNumber <> normalize(phone))` | error (should be impossible after §2) |
| `phone-grant-open-period-missing-credit` | grant after the latest draw's reset AND `phoneBonusEntries = 0` | warn (B2 residual, or a regression) |

The legacy cohort is **not** an alarm (it's expected state); it's reported only in the dry-run payload.

## 7. Regression-test matrix
| # | Scenario | Expect |
|---|---|---|
| 1 | Phone saved via Settings, no OTP | stored, unverified, **no** +25, no grant |
| 2 | Phone at signup | stored, unverified, no grant; consent per input |
| 3 | First OTP verification | verified (`source = otp`, `verifiedNumber`), grant set, `phoneBonusEntries = 25`, `bonusGranted: true` |
| 4 | Same code submitted twice / concurrently | one success; second gets 400; one grant |
| 5 | Wrong or expired code | 400; nothing changed; code not consumed when wrong |
| 6 | Change a verified number (profile save) | current number unverified; grant **kept**; no +25 |
| 7 | Verify the replacement number | verified for the new number; **no** second grant; `bonusGranted: false` |
| 8 | Re-verify after the period reset | verified; no grant; `phoneBonusEntries` stays 0 |
| 9 | Clear phone, reset, re-save, verify | no second grant |
| 10 | Account already granted keeps its marker through reset, change and re-verify | marker unchanged |
| 11 | Failure after code consumption (simulated) | full rollback: code, verification and grant all unchanged |
| 12 | Grant vs draw (B1 model): grant before the snapshot | counted in this draw, then reset |
| 13 | Grant vs draw: grant while the draw holds the lock | waits; lands after the reset; counted next draw |
| 14 | Reset leaves grant/verification fields untouched | true |
| 15 | Legacy proxy row | shown unverified; may earn +25 via OTP (or per D2); never auto-granted |
| 16 | Normalization (`(407) 555-…`, `+1407…`, `407…`) | equal |
| 17 | Consent (D3): opted-out user re-verifies | consent not silently re-enabled |
| 18 | Integrity checks: each rule fires on a seeded bad row and is silent on good rows | true |
| 19 | Settings / Rewards / giveaway UI states per §3 (EN/ES) | correct nudge and verified badge |
| 20 | Migration script: dry run counts, idempotent re-run, reversal file | true |

## 8. Deployment order and rollback
1. **Design approval**: this document plus decisions D1–D6.
2. **Implementation PR**: code, tests, migration script and integrity rewrite. Not merged. It includes ChatGPT review.
3. **Production schema gate**: the additive columns. Dry run, then apply, then verify (as in PR #58). The current code ignores the new columns.
4. **Data migration gate**: dry run, Don reviews the counts, then apply. New columns only; reversal file saved.
5. **Merge/deploy gate**: never on the last day of a month (the draw runs at 7:50 PM ET), and not 9:45–10:15 AM ET.
6. **Post-deploy verification**:
   - an integrity dry run (expect 0 errors);
   - an OTP test on Don's own number (a real SMS);
   - one change-number test;
   - no draw is run.
7. **Rollback**:
   - revert the PR: the code ignores the columns, and the old award/check logic returns;
   - reverse the data migration via the reversal file if needed;
   - the columns can stay (harmless) or be dropped later under authorization;
   - `phoneBonusEntries` and draw history are never touched, so odds are unaffected by a rollback.

## 9. Outstanding owner decisions (Don)
- **D1:** confirm the canonical rule. +25 one time per account for OTP verification only, and **remove the profile-save award**.
- **D2:** the 152 legacy proxy users.
  - (a) silent: they're shown unverified only if they open Settings;
  - (b) invite them to verify (nudge shows +25);
  - (c) a read-only GHL "GasCap Phone Verify" cross-check as *supporting* evidence (not a ledger, and it involves PII).
  - Recommended: **(b)**.
- **D3:** SMS consent handling on verify and number change (§3); A2P wording.
- **D4:** draw concurrency: **B1** (lock in the draw path, recommended) or B2 (conditional reset with a documented residual).
- **D5:** accept that historic profile-save recipients are unidentifiable and could earn +25 once via OTP.
- **D6:** official-rules disclosure of achievement bonuses (§E). Decide whether and when the rules are updated (likely with counsel), and whether that must precede shipping (D1 changes *who* earns +25, not the amount).

## E. Giveaway rules consistency
| Source | Trigger | Amount | One-time? |
|---|---|---|---|
| Implementation (today) | save **or** OTP | 25 | **No**: repeatable each period (audit §8) |
| Help (2 FAQs) | verify in Settings | +25 | "one-time bonuses" |
| AI `APP FEATURES` | verify in Settings | +25 | "one-time bonuses" |
| Translations EN/ES nudge | verify | +25 | — |
| `lib/giveaway.ts` comment | **adding** | **+30** | one-time (**stale**) |
| Official rules | **not mentioned** | — | — |

**Material discrepancies to resolve before changing live odds or balances:**
1. Implementation versus all user copy: save-award and repeatability. Fixed by this design.
2. The stale +30 comment. A doc fix only; no computation uses 30.
3. **The official rules don't disclose achievement bonuses at all (D6).** This is not phone-specific, and it's compliance-sensitive.

## 10. Separate gates
| Gate | Authorizes | Not authorized by it |
|---|---|---|
| G1, design approval | this plan + D1–D6 | any code merge or production change |
| G2, implementation PR | code, tests, scripts on a branch; ChatGPT review | merge, schema, data |
| G3, production schema | the four additive nullable columns | data writes, deploy |
| G4, data migration | new-column writes per §5 | entry grants, `phoneBonusEntries`, draws |
| G5, merge/deploy | shipping the code + integrity rewrite | running a draw, granting entries |
| G6, any entry grant / remediation award | only if D2/D5 choose it | anything else |
| G7, official-rules change | per D6 | — |

**Stop: READY FOR DESIGN APPROVAL.** No migration, backfill or entry change, no implementation PR, no Part B.
