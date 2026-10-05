# Phone Verification Bonus — Remediation Design, Revision 2

**Status: PLANNED — READY FOR DESIGN APPROVAL.** Nothing implemented, migrated or backfilled. No schema change, no entry change, no drawing change, no implementation PR, no Part B.
**History:**
- **Rev 1** (`e42938f`): ChatGPT "PASS WITH CONDITIONS — revise before design approval" (R1–R4).
- **Rev 2:** this document.

**Basis:**
- `docs/reviews/2026-10-05-phone-verification-bonus-audit.md` (accepted);
- `main` @ `b7005f0`.

---

## ⚠ Urgent finding outside this design (owner attention before the Oct 31 draw)
**The automated draw runs before the published Entry Month ends.**

**What the rules say** (`app/sweepstakes-rules/page.tsx`): the Entry Month runs "12:00:00 AM **Eastern Time** on the first day of the month … to 11:59:59 PM **Eastern Time** on the last day", and "a new drawing is held at the end of each Entry Month". AMOE submissions are accepted "before 11:59:59 PM Eastern Time on the last day".

**What the implementation does:**
- `currentMonth()` is the **UTC** month (`toISOString().slice(0,7)`).
- Active-day keys default to the **UTC** date (`todayStr()`).
- The cron (`.github/workflows/crons.yml`, `50 23 * * *`) is gated by `isLastDayOfMonth()` on the **UTC** date.

**What actually happened:** the August and September draws were recorded at **2026-08-31 01:39Z** and **2026-09-30 02:26Z**. Those are the *previous* day's 23:50 UTC job running about 2 hours late, landing on the UTC last day: **Aug 30 ~9:39 PM ET and Sep 29 ~10:26 PM ET, about 26 hours before the Entry Month ended**. Even an on-time 23:50 UTC run on the last UTC day is 7:50 PM EDT / 6:50 PM EST, which is still 4–5 hours early.

**Consequences:**
- Entries (app use, AMOE) made in the final hours of the Entry Month were not in that month's draw.
- **AMOE submissions in that window could not win the month they were submitted for.** That is directly against the posted rules and CLAUDE.md's "AMOE must always be in the draw".

**Recommendation (D7, urgent, separate workstream):** before the **Oct 31** draw, either pause the automated draw and run it manually after 11:59:59 PM ET, or ship an ET-correct schedule and guard (period = ET month; run after the ET month closes). Also review the Aug/Sep draws and any affected AMOE entrants with counsel. **This design does not change it;** §2.6 only notes its interaction with the lock.

---

## 1. R1–R4 resolution matrix
| Req | Issue | Resolution (where) |
|---|---|---|
| **R1** | OTP keyed `phone:<raw>`, not account-bound; cross-account overwrite; uniqueness only via GHL; separate connections; no attempt cap | Account-bound, normalized challenge key; server-side uniqueness check; one Prisma transaction for consume → verify → grant; attempt cap; legacy OTP rows handled at cutover (§3.1–3.3) |
| **R2** | Draw helpers use the global client; lock coverage unproven | `db` client threaded through every draw-path DB call; one interactive transaction under an exclusive advisory lock; idempotency recheck inside; reset failure rolls back; notifications after commit; dry run untouched; alternate-winner unchanged; a "poisoned global client" test proves nothing escapes (§2) |
| **R3** | Phone-change concurrency; consent coupling | User-row `FOR UPDATE` in both OTP and phone-change paths; verified ⇔ `source = 'otp'` ∧ `verifiedNumber = normalize(phone)`; explicit, separate marketing consent; opt-out never silently reversed (§4) |
| **R4** | 4 OTP rows ≠ proof of the current number; old-code gap; rollback safety | The 4 get a grant marker but **not** current-number verification; pre/post-cutover reconciliation; idempotent single-transaction scripts; grant gate never feature-flagged; rollback never nulls post-cutover markers; draw history is checksum-verified unchanged (§5) |

---

## 2. Precise transaction / locking sequence (R2)

### 2.1 Lock namespace
New `lib/giveawayLock.ts`:
```ts
export const GIVEAWAY_LOCK = { ns: <fixed int32 app namespace>, key: 1 } as const;   // one shared namespace
// exclusive:  SELECT pg_advisory_xact_lock(ns, key)        — monthly draw critical section
// shared:     SELECT pg_advisory_xact_lock_shared(ns, key) — phone-bonus grant
```
- There is one Postgres database (Railway caring-integrity), and every caller uses the same `prisma` datasource, so it's the same lock space.
- The transaction-scoped form releases automatically on commit or rollback, so no session leak through pooling.

### 2.2 Draw critical section (cron + admin "record" path)
New `runRecordedDraw(month, { notes, source })` in `lib/giveaway.ts`, used by **both** `app/api/cron/giveaway-draw` and `app/api/admin/sweepstakes` (non-dry-run):
```
prisma.$transaction(async (tx) => {
  tx.$executeRaw`SELECT pg_advisory_xact_lock(${ns}, ${key})`         // 1 exclusive lock
  existing = tx.giveawayDraw.findUnique({ where: { month } })           // 2 idempotency recheck INSIDE lock
  if (existing) return { skipped: true, existing }
  result = runWeightedDraw(month, tx)                                  // 3 snapshot + pick (all reads via tx)
  draw   = recordDraw(result, notes, tx)                               // 4 insert (month @unique)
  resetPeriodBonusEntries(tx)                                          // 5 reset — failure THROWS → rollback of 4
  return { draw, result }
}, { timeout: 60_000, maxWait: 10_000 })
→ after COMMIT only: fireDrawNotifications / emails / GHL (unchanged content)
```

**Threading the client.** Each helper gains a trailing `db: Prisma.TransactionClient | PrismaClient = prisma` parameter. The default keeps every other caller unchanged.

| Helper | DB operations | Change |
|---|---|---|
| `runWeightedDraw(month, db)` | via `getEligibleEntrants`, `getDrawHistory` | pass `db` |
| `getEligibleEntrants(period, db)` | `user.findMany`; `getCommunityActiveDays` | pass `db` |
| `getCommunityActiveDays(period, db)` | `user.findMany` + **module cache** | when `db !== prisma`, **bypass the cache** (no stale outside-transaction value) |
| `mergeAmoeEntrants` | reads the **AMOE JSON file** (`readAmoeEntries`) — not the DB | unchanged; **not covered by the DB lock** (see 2.5) |
| `getDrawHistory(db)` | `giveawayDraw.findMany` | pass `db` |
| `ineligibleWinners` | pure | — |
| `recordDraw(result, notes, db)` | `giveawayDraw.create` | pass `db` |
| `resetPeriodBonusEntries(db)` | `user.updateMany` | pass `db`; callers stop swallowing its error |

**Proof that nothing escapes (test):**
- During `runRecordedDraw`'s callback, the *global* Prisma mock's methods throw `"escaped transaction"`.
- The test passes only if every DB call goes through `tx`.
- A source guard lists the helpers and asserts each forwards `db`.

**Unchanged:**
- **Dry run** (admin `dryRun: true`): calls `runWeightedDraw(month)` with the global client, with no lock, no record and no reset, exactly as today. It consumes nothing.
- **Alternate winner** (`runAlternateWeightedDraw`, `updateDrawWinner`): unchanged. *Pre-existing note (D8):* it recomputes entrants **after** the period reset, so its weights exclude the reset bonus counters that the original draw included.
- **`release_winner_email`, `send-winner-email`, hold-and-verify:** unchanged; they run after commit.

### 2.3 OTP grant (shared lock)
Covered in §3.3. The grant transaction takes `pg_advisory_xact_lock_shared` **before** reading or writing the user, so a grant lands either wholly before the draw snapshot (counted, then reset) or wholly after the reset (counted next period): exactly once.

### 2.4 Phone-change path
No lock needed: it never writes `phoneBonusEntries` or the grant.

### 2.5 Bonus writers outside the lock protocol (pre-existing, unchanged by this design)
- `dailyBonusEntries` (`/api/giveaway/daily-bonus`)
- `priceReportEntries` (`/gas/report-price`)
- `gigLogEntries` (gig fillups/mileage)
- `firstCalcBonusEntries`, `streakMilestoneBonusEntries` (activity recording)
- `verifyReminderBonusEntries` (email verify)

**Implication:** an increment committed between the snapshot and the reset is erased uncounted. The window is milliseconds once the draw runs in one transaction. The same shared lock can be adopted by these writers later (D9); this design doesn't touch them. **AMOE** lives in a JSON file, so it isn't covered by any DB lock. A submission during the draw is included or not depending on timing. That's pre-existing, and AMOE file-to-DB migration is already a known item.

### 2.6 Timezone interaction
The lock is timezone-neutral. It doesn't fix, or worsen, the early-draw issue above (D7). Standard time shifts the 23:50 UTC run to 6:50 PM EST, which is the same class of problem.

---

## 3. OTP ownership and consent model (R1, R3)

### 3.1 Normalization
One `normalizePhone(input): string | null` returns US-default E.164 (strips non-digits; 10 digits → `+1…`; 11 digits starting with 1 → `+…`; else `null` = invalid). It's used everywhere: send, verify, profile save, uniqueness and comparisons. The existing `lib/ghl.ts toE164` logic is reused or extracted.

### 3.2 Challenge (send)
- **Key:** `phone:<userId>:<normalized>`. It's still stored in `OtpCode` (no schema change: `email` is the string PK).
- **Bound to account and number:**
  - another account can't overwrite or consume it (its key differs);
  - a new request by the same user for the same number replaces that user's own pending code.
- **Server-side uniqueness** before sending: refuse if another user has the normalized number **verified** (`phoneVerificationSource = 'otp' AND phoneVerifiedNumber = $n AND id <> $user`). Return a 409 with the existing copy. GHL's `phone-claimed` stays as a secondary signal.
- **Rate limits** (existing `RateLimitCounter` / `checkRateLimitDb`): send ≤ 5 per user per hour and ≤ 3 per number per hour; verify attempts ≤ 5 per challenge. On the 5th wrong attempt the challenge is deleted. This closes today's unlimited 6-digit guessing.

### 3.3 Verify, consume and grant (one Prisma transaction, one connection)
```
prisma.$transaction(async (tx) => {
  tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${ns}, ${key})`
  tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`              // serialize vs phone-change
  consumed = tx.$queryRaw`DELETE FROM "OtpCode" WHERE email = ${'phone:'+userId+':'+n}
                           AND code = ${code} AND expires > now() RETURNING 1`
  if (!consumed.length) → throw InvalidCode (attempt counter incremented outside tx; nothing else changed)
  if (another user has n verified) → throw NumberTaken (409)                       // recheck under lock
  tx.$executeRaw`UPDATE "User" SET phone = ${n}, "phoneVerifiedAt" = now()::text,
                 "phoneVerificationSource" = 'otp', "phoneVerifiedNumber" = ${n} WHERE id = ${userId}`
  granted = tx.$queryRaw`UPDATE "User" SET "phoneVerificationBonusGrantedAt" = now()::text,
                 "phoneVerificationBonusGrantSource" = 'otp', "phoneBonusEntries" = 25
                 WHERE id = ${userId} AND "phoneVerificationBonusGrantedAt" IS NULL RETURNING 1`
  return { bonusGranted: granted.length === 1 }
})
→ after COMMIT: GHL contact sync (sms-optin tag ONLY if consent is true — §3.4)
```
- **Wrong, expired or reused code:** `DELETE … RETURNING` finds nothing, so no verification and no grant.
- **Conflicting number** (taken by someone else): rolled back, nothing granted.
- **Partial failure:** the whole transaction rolls back, so the code isn't consumed and the user can retry.
- **Retry after success** (lost response): the code is gone, so it returns 400. The UI re-fetches the profile, and if the number is now verified it shows success. No double grant is possible.
- **Legacy OTP rows at cutover:** codes keyed `phone:<raw>` live at most 10 minutes. The new verify path doesn't read them, so a user mid-flow at deploy sees "invalid or expired, request a new code". They expire naturally. Optionally, a deploy-time cleanup deletes `email LIKE 'phone:%' AND email NOT LIKE 'phone:%:%'`. That cleanup is a write, so it sits under gate G5.

### 3.4 Consent model (D3)
- **Transactional vs marketing:** the OTP code SMS is transactional and user-initiated, so it needs no marketing consent (it keeps "Reply STOP to opt out"). **Marketing consent** (`smsOptIn`, `smsOptInDate`, GHL `gascap-sms-optin`) is separate.
- **Capture:** an explicit, **unchecked** checkbox with A2P-approved wording (e.g. "Text me gas-price alerts and offers. Msg & data rates may apply. Reply STOP to opt out."). It's shown at signup (as today) and in Settings next to the phone, independent of verification.
  - The OTP route **never** sets `smsOptIn`. The current behaviour (verify ⇒ `smsOptIn = true` and the GHL tag) is removed.
  - The Settings copy "We'll text a code to verify your number and enable SMS alerts" changes to verification-only wording. **Wording needs Don's approval** (A2P).
- **Opt-out persistence:** after `smsOptIn = false`, by toggle or by STOP if GHL syncs it back (D10: confirm whether STOP reaches the app), re-verification or a number change never re-enables consent. Only the checkbox does.
- **Number change:** consent belongs to the account and the current number. On a change, consent stays as is only if the user re-confirms it for the new number; otherwise it's cleared (recommended; part of D3).

### 3.5 Current-number semantics and phone-change concurrency
- **Verified (UI and API)** means `phoneVerificationSource = 'otp' AND phoneVerifiedNumber = normalize(phone)`. Settings stops using `phone && smsOptIn`.
- **Profile phone change** runs in a transaction with `SELECT … FOR UPDATE` on the user, the same row lock as OTP. If `normalize(new) <> phoneVerifiedNumber`, it clears the verification fields. **Grant untouched.**

| Interleaving | Result |
|---|---|
| OTP(X) commits → profile saves Y | Y unverified; grant kept |
| Profile saves Y → OTP(X) completes | OTP is the explicit user action, so phone = X verified (documented "latest explicit verification wins"); Y discarded |
| Clear phone → re-add Z | Z unverified; grant kept; verifying Z grants nothing |
| Changed-number OTP | verified for the new number; `bonusGranted: false` |
| Same number, formatting differs | normalized equal, so verification kept |
| SMS opt-out → re-verify | verified; `smsOptIn` stays false |

---

## 4. Corrected historical cohort treatment (R4)
| Cohort (prod 2026-10-05) | Treatment by migration (new columns only) | Rationale |
|---|---|---|
| **4 real OTP** (`phoneVerifiedAt` ≠ legacy stamp) | `GrantedAt = phoneVerifiedAt`, `GrantSource = 'legacy_otp_inferred'`; `phoneVerificationSource = 'legacy_otp_number_unproven'`; **`phoneVerifiedNumber = NULL`** | An OTP happened and the post-08-17 code paid +25 (or a profile-save already had), so the grant is safe to mark. But the *current* number may have changed since (profile changes didn't clear verification before), so they show **unverified** and may re-verify **without** a second grant. |
| **152 legacy proxy** (`= '2026-08-17T00:00:00.000Z'`) | `phoneVerificationSource = 'legacy_proxy_2026_08_17'`; `phoneVerifiedNumber = NULL`; **`GrantedAt = NULL`** | No OTP proof and no payout proof. They show unverified and may verify voluntarily for +25 (D2). No blanket award. |
| **25 phone on file, never verified** | no change | Normal path. |
| **Historic profile-save payouts** | unidentifiable; no marker | D5: accept that they could earn +25 once via OTP (bounded: 8 known as of 08-17, plus any later). |
| Existing `phoneVerifiedAt`, `phoneBonusEntries`, `phone`, `smsOptIn` | **never modified** | Evidence preserved. |

The resulting states are distinguishable:
- **verified + granted:** `source = otp`, number matches, grant set;
- **verified, unpaid:** `source = otp`, grant NULL (an alarm; should be 0);
- **granted earlier and normally reset:** grant set, `phoneBonusEntries = 0`;
- **legacy uncertain:** `source = legacy_*`.

---

## 5. Migration and rollback sequence (R4)
**Gap problem:** after the columns exist (G3) but before new code deploys (G5), old code can still award via profile or OTP without a marker, and can set `phoneVerifiedAt` without a source.

1. **G3, schema:** add the four nullable columns. Old code ignores them (it doesn't select them explicitly; Prisma client regeneration only happens with the deploy).
2. **G4a, pre-cutover migration** (one transaction, idempotent):
   - classify the 4 and the 152 per §4 (`WHERE <new cols> IS NULL`);
   - print before/after counts and a **checksum of `GiveawayDraw`** (count plus a hash of the rows), which must be unchanged;
   - write a reversal file listing **only the ids this run set**.
3. **G5, deploy** the new code (grant gate always on; never on a month's last day; not 9:45–10:15 AM ET; not within 2 hours of 23:50 UTC).
4. **G4b, post-cutover reconciliation** (one transaction, idempotent, re-runnable). Covers rows changed during the gap, identified by `phoneBonusEntries > 0 AND GrantedAt IS NULL` or `phoneVerifiedAt > <G4a time> AND phoneVerificationSource IS NULL`:
   - gap award → `GrantedAt = now`, `GrantSource = 'gap_reconciled'` (they already have +25 this period; honoured, and the marker prevents a second);
   - gap OTP verification → `source = 'legacy_otp_number_unproven'`, number NULL (re-verify is harmless).
5. **Post-deploy checks:** the integrity dry run is clean; a real OTP test on Don's number; a number-change test; no draw run.

**Retry and idempotency:** every script statement is `WHERE <target new column> IS NULL`, so re-running writes 0 rows. A partial run rolls back as a whole.

**Rollback without reopening the vulnerability:**
- **The atomic grant gate is not feature-flagged**; it's core.
- Only UI, consent copy and the nudge sit behind a flag. Rollback means flag off, or a forward fix.
- A full code revert would restore the double-award paths, so the plan forbids it. If an emergency revert is unavoidable, revert to a build that keeps the gate.
- **Markers are never nulled for post-cutover grants.** The reversal file covers only G4a/G4b ids, and is only applicable **before** G5. After G5, markers are left in place.
- **Draw history is never touched:** the migration doesn't read or write `GiveawayDraw` (checksum before/after), and doesn't touch `phoneBonusEntries`. Past draws are unaffected.

---

## 6. Integrity checks
These replace `phone-verified-no-bonus` in the G5 deploy, only after G4a/G4b. The replacement ships in the same deploy.

| Id | Rule | Severity |
|---|---|---|
| `phone-otp-verified-no-grant` | `source = 'otp' AND GrantedAt IS NULL AND NOT isTestAccount` | error |
| `phone-bonus-without-grant` | `phoneBonusEntries > 0 AND GrantedAt IS NULL` | error |
| `phone-grant-unsourced` | `GrantedAt IS NOT NULL AND GrantSource IS NULL` | error |
| `phone-verified-number-mismatch` | `source = 'otp' AND (verifiedNumber IS NULL OR verifiedNumber <> normalize(phone))` | error |
| `phone-verified-source-missing` | `phoneVerifiedAt IS NOT NULL AND source IS NULL` (after G4b) | error |
| `phone-number-verified-twice` | the same `phoneVerifiedNumber` with `source = 'otp'` on more than one user | error |
| `phone-grant-open-period-missing-credit` | grant after the latest draw's reset AND `phoneBonusEntries = 0` | warn |

Legacy cohorts are expected state: they're reported only in the dry-run payload, never alarmed daily.

## 7. Regression and concurrency test plan
**OTP ownership (R1):**
1. Send and verify for the same user and number grants once.
2. A different user's verify with a valid code for someone else's challenge key fails.
3. A second user's send to the same number doesn't overwrite the first user's challenge.
4. A number verified by another user gets 409 on send and on verify (recheck under lock).
5. Normalization variants are equal.
6. Wrong code: nothing changes and the attempt counter increments.
7. The 5th wrong attempt deletes the challenge.
8. Expired code fails.
9. Reused code returns 400.
10. Concurrent double submit: exactly one success.
11. A simulated failure after `DELETE` rolls everything back.
12. Retry after a lost response: 400, profile shows verified, no double grant.
13. Legacy-key OTP rows are ignored.

**Grant and number changes (R3):**
14. Save without OTP: no grant.
15. First OTP grants.
16. Change the verified number: unverified, grant kept.
17. Verify the replacement: no second grant.
18. Re-verify after reset: no grant.
19. Clear, re-add and verify: no grant.
20. Both orders of concurrent profile save and OTP, per the §3.5 table.
21. Opt-out then re-verify: `smsOptIn` stays false.
22. The OTP route never sets `smsOptIn`; the GHL tag only appears with consent.

**Draw (R2):**
23. The poisoned global client shows no escape during `runRecordedDraw`.
24. The idempotency recheck inside the lock skips a second draw.
25. Reset failure rolls back `recordDraw`.
26. Notifications fire only after commit, and never on rollback.
27. Dry run: no record, no reset, no lock.
28. Alternate-winner path unchanged (snapshot of calls).
29. Grant before the snapshot: counted, then reset.
30. Grant while the draw holds the lock: lands after the reset, counted next draw (lock model, as in PR #60's race harness).
31. Community-days cache is bypassed inside the transaction.

**Migration (R4):**
32. 4 / 152 / 25 classification is exact.
33. Idempotent re-run writes 0 rows.
34. `GiveawayDraw` checksum unchanged.
35. `phoneBonusEntries`, `phoneVerifiedAt`, `phone` and `smsOptIn` unchanged.
36. Gap reconciliation marks gap awards and gap verifications.
37. The reversal file contains only migration-set ids.
38. Rollback never nulls a post-cutover marker.

**Integrity and UI:**
39. Each §6 check fires on a seeded bad row and is silent on good rows.
40. Settings verified badge and Rewards nudge states (EN/ES) per §3.5.

## 8. Deployment safeguards
- Not on the last day of any month; not within ±2 hours of 23:50 UTC; not 9:45–10:15 AM ET.
- If D7 is unresolved, keep the giveaway draw **manual or paused** around the deploy.
- Every production write script states READ/WRITE in its header, runs a read-only dry run first, prints before/after state and a `GiveawayDraw` checksum, is idempotent, and writes a reversal file to the scratchpad (never committed).
- ChatGPT review before G2 merge, and again before G4.
- Post-deploy: an integrity dry run; and a real OTP on Don's own number (the only real-SMS test; no customer numbers).

## 9. Remaining owner decisions
| # | Decision | Recommendation |
|---|---|---|
| **D1** | +25 once per account, OTP-only; remove the profile-save award | Yes |
| **D2** | Legacy 152 may re-verify voluntarily; no blanket award | Yes (nudge invites them) |
| **D3** | Independent SMS marketing consent; explicit re-consent after opt-out; verification copy and A2P wording | Yes; wording for Don |
| **D4** | B1 advisory lock with the R2 threading | Yes |
| **D5** | Accept that historic profile-save recipients (unidentifiable) may earn +25 once via OTP | Accept (bounded, documented) |
| **D6** | Published rules reviewed and aligned (achievement bonuses undisclosed) before reward changes affect a drawing | Yes, with counsel |
| **D7 — URGENT** | **Draw runs before the ET Entry Month ends; UTC period/day keys; AMOE late-window exclusion.** Pause or manual-run the Oct 31 draw, or an ET-correct fix as its own workstream; counsel review of Aug/Sep | Decide before Oct 31 |
| **D8** | Alternate-winner draw recomputes weights after the bonus reset (pre-existing) | Review with D7 |
| **D9** | Adopt the shared lock for the other reset-counter writers later | Later |
| **D10** | Confirm whether GHL STOP opt-outs sync back to `smsOptIn` | Investigate (read-only) |

## 10. Separate gates
| Gate | Authorizes | Not authorized by it |
|---|---|---|
| G1 | design approval (this Rev 2) + D1–D10 | anything executable |
| G2 | implementation PR (code, tests, scripts) + ChatGPT review | merge, schema, data |
| G3 | the four additive nullable `User` columns in production | data writes, deploy |
| G4a | pre-cutover classification migration | entry grants, `phoneBonusEntries`, draws |
| G5 | merge/deploy + optional legacy-OTP-row cleanup | running a draw, granting entries |
| G4b | post-cutover reconciliation | new grants beyond honouring gap awards |
| G6 | any remediation entry grant (only if a decision chooses one) | anything else |
| G7 | official-rules change (D6) | — |
| G8 | D7 draw-timing fix / Oct 31 handling — **separate workstream** | — |

**Stop: READY FOR DESIGN APPROVAL.** No production writes, schema changes, grants, migrations, drawing modifications, implementation PR or Part B.
