# Phone Verification Bonus — Remediation Design, Revision 3

**Status: PLANNED — READY FOR REVIEW.** Nothing implemented. No schema change, migration, grant, drawing change, cron change, rules change, deploy or Part B.

**History:**
- **Rev 1** `e42938f`.
- **Rev 2** `cdf89ab`: ChatGPT "PASS WITH CONDITIONS — do not implement".
- **Rev 3** (this doc): resolves R1–R4 round 2 and is reconciled with `docs/reviews/2026-10-05-monthly-drawing-integrity-emergency-review.md` (D7/D8).

> **Rev 3 delta (2026-10-05, after ChatGPT round 3):** the period model in §2 below is **withdrawn**. Phone bonus accounting now uses the D7 immutable credit ledger: the grant is `EntryCredit{phone_verification, 25, sourceKey 'phone_verification:<userId>'}`. `phoneBonusEntries` is retired (dual-write only), the grant-marker columns become optional, and the 4 legacy OTP users get a 0-amount marker credit. See `docs/reviews/2026-10-05-drawing-integrity-rev2.md` §3. WS-3 is sequenced after the ledger (WS-2b).

**Retained, agreed in principle:**
- +25 after successful OTP, once per account;
- permanent grant marker;
- current-number verification;
- no blanket award to the 152 legacy users;
- independent SMS marketing consent.

---

## 1. Round-2 resolution matrix
| Req | Issue | Rev 3 resolution |
|---|---|---|
| **R1** | Two accounts could verify the same unverified number at once (each locks only its own row) | A **database-enforced partial unique index** on the verified number (§3.2), plus a pre-send check. The loser of a race gets a unique violation, a full rollback, and 409. Test: two distinct users verify the same number concurrently and exactly one succeeds. |
| **R2** | Advisory-lock API, timeouts, retries, notifications, cron/admin sync; conflict with D7 | **The draw transaction is owned by the D7 durable workstream** (snapshot + decrement reset, `@unique` month, outbox). The phone grant then needs **no advisory lock** for exactly-once counting (§2). An interim, lock-based variant is specified with the correct Prisma API, for use only if D7-durable is delayed. |
| **R3** | Current-number display, number changes, permanent grant, consent, STOP sync | Retained, with row locking. STOP sync was investigated read-only: **none exists** (only the `ghl-placement` webhook), so `smsOptIn` can be stale after a GHL STOP. Logged as D10 (§4). |
| **R4** | A gap-period OTP under old code changes `phoneVerifiedAt` while the source stays `legacy_*` | G4b also detects **`source LIKE 'legacy_%' AND phoneVerifiedAt > <G4a start>`**. Such rows become `legacy_otp_number_unproven` (uncertainty preserved; no upgrade to proven current-number verification). Temporary-alert handling is in §5. |
| Rules | Achievement bonuses undisclosed | Source-backed discrepancy matrix (§7). Legal and compliance decisions are listed, and the rules are not edited. |

---

## 2. Draw interaction (R2), reconciled with D7

### 2.1 Preferred: D7-durable draw transaction (separate workstream, prerequisite)
Owned by the drawing workstream (emergency review §4):
- **One transaction** for cron and admin. It draws the **closed ET Entry Month** (explicit), with a `month @unique` recheck inside the transaction.
- It writes a **per-entrant snapshot** (`GiveawayDrawEntrant`).
- "Reset" becomes a **per-user decrement by the snapshotted amounts**.
- Notifications go through an **outbox** after commit (a retry never re-draws).

**Consequence for phone:** the grant does `phoneBonusEntries = phoneBonusEntries + 25`, an **increment** (it was "set 25" in Rev 2), in its own transaction. Then:
- if the grant was visible to the snapshot, it's counted and decremented;
- if not, including in-flight grants and grants after ET midnight, it survives and counts next month.

That's exactly-once counting with **no advisory lock and no coupling to draw timing**. It also covers every other counter writer (daily gift, price report, gig log, …), which Rev 2 left outside the lock.

### 2.2 Interim fallback only if D7-durable is delayed: the B1 advisory lock (corrected)
- **Prisma API:** `pg_advisory_xact_lock` returns `void`, which `$queryRaw` can't deserialize. Use:
  ```ts
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(${NS}::int4, ${KEY}::int4)`;        // draw
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock_shared(${NS}::int4, ${KEY}::int4)`; // grant
  ```
- **Namespace:** one shared `GIVEAWAY_LOCK` constant in `lib/giveawayLock.ts`, on the same database.
- **Timeouts:** the draw transaction uses `timeout: 20_000, maxWait: 5_000`, staying under GitHub's `curl --max-time 30`. A curl timeout after commit is harmless, because the retry hits the `@unique` month skip and notifications go out after commit.
- **Cron/admin sync:** both call the same `runRecordedDraw(month)` under the exclusive lock.
- **Real-Postgres test:** a CI Postgres service container (infra change, needs approval) runs two connections to prove grant/draw serialization. The mock harness (as in PR #60) supplements it.
- **Limitation:** other counter writers stay outside the lock (millisecond window). This is why §2.1 is preferred.

## 3. OTP ownership, uniqueness and grant (R1)

### 3.1 Challenge
- **Key:** `phone:<userId>:<normalized>`, stored in `OtpCode` (no schema change). It's account- and number-bound, and can't be overwritten across accounts.
- **Normalization:** one shared `normalizePhone()` (US-default E.164; invalid → reject), used for send, verify, profile, uniqueness and comparisons.
- **Rate limits** (`checkRateLimitDb`): send ≤ 5 per user per hour and ≤ 3 per number per hour; verify ≤ 5 attempts per challenge, after which the challenge is deleted.
- **Pre-send:** refuse with 409 if another user has the number verified.
- **Legacy `phone:<raw>` rows:** ignored by the new verify path; they expire within 10 minutes. Optional cleanup under G5.

### 3.2 Verified-number uniqueness (database-enforced)
```sql
CREATE UNIQUE INDEX CONCURRENTLY "User_phoneVerifiedNumber_otp_key"
  ON "User" ("phoneVerifiedNumber") WHERE "phoneVerificationSource" = 'otp';
```
- Additive and online (`CONCURRENTLY`), it's part of G3.
- Pre-index check: zero duplicates exist. After G4a no rows have `source = 'otp'` (the 4 become `legacy_otp_number_unproven`), so creation can't fail on existing data.
- A concurrent second verifier violates the index (P2002), so the whole verify transaction rolls back (code not consumed, no grant), returning 409 "already verified on another account".

### 3.3 Verify transaction (one Prisma interactive transaction, one connection)
```
$transaction(async tx => {
  [interim §2.2 only: shared advisory lock]
  tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`
  consumed = tx.$queryRaw`DELETE FROM "OtpCode" WHERE email = ${key} AND code = ${code}
                           AND expires > now() RETURNING 1`          → none: InvalidCode (no changes)
  tx.$executeRaw`UPDATE "User" SET phone = ${n}, "phoneVerifiedAt" = now()::text,
                 "phoneVerificationSource" = 'otp', "phoneVerifiedNumber" = ${n} WHERE id = ${userId}`
                                                                     → unique violation: NumberTaken (rollback)
  granted = tx.$queryRaw`UPDATE "User" SET "phoneVerificationBonusGrantedAt" = now()::text,
                 "phoneVerificationBonusGrantSource" = 'otp',
                 "phoneBonusEntries" = "phoneBonusEntries" + 25
                 WHERE id = ${userId} AND "phoneVerificationBonusGrantedAt" IS NULL RETURNING 1`
})  → after commit: GHL sync (opt-in tag only if consent is true)
```
- Wrong, expired, reused or foreign codes never grant.
- Any failure rolls back the code, the verification and the grant together.
- A retry after a lost response returns 400, then the UI re-reads its state; a double grant is impossible.

## 4. Phone changes and consent (R3)
- **Verified = `source = 'otp' AND phoneVerifiedNumber = normalize(phone)`**. Settings stops using `phone && smsOptIn`.
- **Profile phone change:** a transaction with `FOR UPDATE` on the user. A different normalized number clears the three verification fields; **the grant is untouched**. The interleavings from Rev 2 §3.5 are kept: the latest explicit OTP wins; clear and re-add leaves the number unverified; a replacement OTP gives no second grant.
- **Consent:**
  - The OTP route **never** sets `smsOptIn`.
  - Marketing consent comes only from an explicit, **unchecked** opt-in, with A2P wording that Don approves.
  - An opt-out is never reversed by verification or a number change.
  - The GHL opt-in tag is applied only when consent is true.
- **STOP propagation [VERIFIED read-only]:** no inbound GHL opt-out/DND webhook exists (the only webhook is `ghl-placement`). After a STOP, GHL blocks sends (DND) but the app's `smsOptIn` stays true.
  - **D10:** add a GHL DND/opt-out webhook, or a periodic read-only sync, as its own reviewed change.
  - Until then, consent-gated features must not assume `smsOptIn` reflects STOP.

## 5. Historical cohorts and cutover (R4)
| Cohort | G4a (pre-cutover, new columns only) |
|---|---|
| 4 OTP (`phoneVerifiedAt` ≠ bulk stamp) | grant marker (`legacy_otp_inferred`, `GrantedAt = phoneVerifiedAt`); `source = 'legacy_otp_number_unproven'`; `verifiedNumber` NULL |
| 152 legacy proxy (`= 2026-08-17T00:00:00.000Z`) | `source = 'legacy_proxy_2026_08_17'`; `verifiedNumber` NULL; **no grant** |
| 25 phone on file, never verified | none |
| Historic profile-save payouts | unidentifiable (D5) |

**G4a** runs in one transaction and is idempotent (`WHERE <new col> IS NULL`). It records `g4aStartedAt` in its output, includes a `GiveawayDraw` checksum (must be unchanged), and never touches existing columns.

**G4b, post-deploy reconciliation** (one transaction; idempotent; re-runnable):
- **Gap award:** `phoneBonusEntries > 0 AND GrantedAt IS NULL` → `GrantedAt = now`, `GrantSource = 'gap_reconciled'`. The +25 they already have is honoured, and a second is prevented.
- **Gap OTP on an unclassified row:** `phoneVerifiedAt IS NOT NULL AND source IS NULL` → `source = 'legacy_otp_number_unproven'`, number NULL.
- **Gap OTP on a legacy-classified row (new in Rev 3):** `source LIKE 'legacy_%' AND phoneVerifiedAt > g4aStartedAt` → `source = 'legacy_otp_number_unproven'`, number NULL. Grant per the gap-award rule above (old-code OTP paid only if the counter was 0).
- Uncertainty is preserved: none of these are upgraded to `source = 'otp'`. The user can re-verify, and the grant gate prevents a double award.

**Temporary integrity alerts.** The new checks ship in G5 and could flag gap rows before G4b runs. Mitigation:
- deploy in the ET afternoon;
- run G4b **immediately** after the deploy, then an integrity **dry run** (expect clean);
- the daily integrity email (11:00 UTC / 7 AM ET) runs only after reconciliation.

If G4b can't run the same day, set the existing `INTEGRITY_*` suppression for the four phone checks until it does. This is documented, time-boxed, and never a code removal.

**Rollback:**
- The grant gate is not feature-flagged; only UI and copy are.
- No revert to code that reintroduces the save award or the counter-gated grant.
- Post-cutover grant markers are never nulled. The reversal file covers only G4a/G4b ids, and is usable only before G5.
- Draw history and `phoneBonusEntries` history are never modified.

## 6. Integrity checks (ship in G5, after G4a/G4b)
These are carried over from Rev 2:
- `phone-otp-verified-no-grant`
- `phone-bonus-without-grant`
- `phone-grant-unsourced`
- `phone-verified-number-mismatch`
- `phone-verified-source-missing`
- `phone-grant-open-period-missing-credit`

**Plus:** `phone-number-verified-twice`, which becomes a *defense-in-depth* check because the unique index makes it impossible.
**Removed:** the old `phone-verified-no-bonus`, in the same deploy.

## 7. Official-rules discrepancy matrix (source-backed; for legal/compliance review; no edits made)
| Entry source | Published rules (`app/sweepstakes-rules/page.tsx`) | Implementation (`lib/giveaway.ts` + writers) | Discrepancy |
|---|---|---|---|
| Base daily entries | 1/day; Ambassador 2–5/day | `activeDays × ambassadorEntryMultiplier` | Aligned (ET vs UTC day keys: D7) |
| Streak bonus | 7–29 → 3; 30–89 → 8; 90–179 → 40; 180–364 → 70; 365+ → 120; "as of last day of Entry Month" | tiers include **3–6 → 1** (`STREAK_BONUS_TIERS`), evaluated at **draw time** | **3–6 day tier undisclosed**; timing (D7) |
| Lifetime bonus | "25–40 entries every draw period" | 25 base / 40 with Perks | Aligned |
| **Annual plan bonus** | not mentioned | `ANNUAL_BONUS_ENTRIES = 15` per period | **Undisclosed** |
| Referral bonus | +15 per successful referral per draw period | `refCount × 15` | Aligned |
| **Referral lifetime bonus** | not mentioned | `referralLifetimeBonusEntries` (Lifetime Supporter substitute) | **Undisclosed** |
| **Early upgrade bonus** | not mentioned | `earlyUpgradeBonusEntries` (+20, stacks monthly) | **Undisclosed** |
| **Garage bonus** | not mentioned | `garageBonusEntries` (+10/day Pro) | **Undisclosed** |
| **Email verify bonus** | not mentioned | `verifyReminderBonusEntries` (+25 ≤48h / +10) | **Undisclosed** |
| **Phone bonus** | not mentioned | `phoneBonusEntries` +25 (this design) | **Undisclosed** |
| **Daily gift box** | not mentioned | `dailyBonusEntries` 3–15/day | **Undisclosed** |
| **First calculation** | not mentioned | `firstCalcBonusEntries` +5 | **Undisclosed** |
| **Price reports** | not mentioned | `priceReportEntries` +5 each | **Undisclosed** |
| **Gig logs** | not mentioned | `gigLogEntries` +5 each | **Undisclosed** |
| **Streak milestone bonus** | not mentioned | `streakMilestoneBonusEntries` | **Undisclosed** |
| **Consistency bonus** | not mentioned | +20 for 15+ active days | **Undisclosed** |
| **Community bonus** | not mentioned | +15 when the community goal is met | **Undisclosed** |
| AMOE | 1 entry per Entry Month, ET deadline | 1 entry; month = **UTC** | Timing (D7) |
| Entry Month / draw timing | ET month; draw at month end | UTC month; draws about 26h early | **D7** |

**For counsel (no unilateral change):**
- disclose or remove each undisclosed source;
- the effect on AMOE odds parity (most bonuses are available only to app users, not to AMOE entrants);
- whether past draws need remedy (with D7c);
- timing of the rules update relative to the Oct 31 draw.

## 8. Test plan (Rev 2's 40 cases, plus)
- **41:** two distinct users verify the same number concurrently. Exactly one succeeds; the other gets 409 with no code consumed and no grant (unique-violation path; also a real-Postgres test if the CI Postgres service is approved).
- **42:** the grant increments rather than sets (a pre-existing period value is preserved).
- **43:** decrement-reset interplay with the D7-durable draw. A grant visible to the snapshot is counted and decremented; a grant after the snapshot survives into the next period.
- **44:** G4b catches a gap OTP on a `legacy_proxy` row (`phoneVerifiedAt > g4aStartedAt`) without upgrading it to `otp`.
- **45:** the interim lock uses `SELECT 1 FROM pg_advisory_xact_lock(...)` (static guard), and the void-return form is absent.
- **46:** the unique index exists and is partial on `source = 'otp'` (migration verification).

## 9. Dependency and authorization map
```
[WS-1  D7 Oct-31 operational]  O-1 auto-draw switch (fail-closed) + O-2 AMOE ET month
        │   gates: D7a approval → impl PR → review → deploy (before Oct 30) → run-book Nov 1
        ▼
[WS-2  D7/D8 durable drawing]  closed-ET-month period, snapshot table, decrement reset,
        │                        outbox, one draw transaction, ET tests, CI Postgres
        │   gates: D7b approval → impl PR → review → schema (GiveawayDrawEntrant,
        │          notificationsSentAt) → deploy (not month-end)
        ▼
[WS-3  Phone bonus]  this design (Rev 3)
            gates: G1 design approval → G2 impl PR → G3 schema (4 cols + partial unique
                   index) → G4a classify → G5 deploy + checks → G4b reconcile → (G6 grants
                   only if a decision chooses one)
[WS-4  Rules/compliance]  §7 matrix + emergency review §2.6 → counsel → G7 rules change
[WS-5  STOP sync (D10)]    read-only GHL investigation → design → impl
[Queued, independent]      "Scope refuel recovery lookups by userId"
[Part B]                   after WS-1..WS-3 at minimum (Don's call)
```
- WS-3 **depends on WS-2** for the preferred §2.1. If WS-2 slips, WS-3 can use the §2.2 interim lock under D4, but must not ship near a month-end draw.
- WS-1 is independent and **time-critical** (before Oct 30).

## 10. Owner decisions
- **D1–D6:** as in Rev 2 / the ChatGPT recommendations.
- **D7a / D7b / D7c / D8:** see the emergency review §5.
- **D4 (revised):** prefer the D7-durable decrement design; B1 is the interim only.
- **D10:** STOP/DND sync approach.
- **D11:** approve a CI Postgres service for real-database concurrency tests (infra).

**Stop: READY FOR REVIEW.** No production writes, cron disablement, drawing reruns, bonus grants, schema migrations, merge, deploy, rules changes or Part B.
