# Monthly Drawing Integrity — Revision 3: WS-1 Final Implementation Brief + WS-2 Ledger Invariant Corrections

**Status: PLANNED — READY FOR REVIEW.** No code, PR, deploy, configuration, historical drawing, entrant contact, entry grant, migration or Part B.
**Builds on:** `2026-10-05-drawing-integrity-rev2.md` (ChatGPT: PASS WITH CONDITIONS). Its §0 evidence is preserved unchanged for counsel:
- 10 authoritative AMOE records;
- 0 late-window AMOE exclusions in Aug/Sep;
- **5 June/July AMOE entries never drawn**;
- Postgres mirror 2/10.

---

# Part 1 — WS-1 Emergency Safeguards: Final Implementation Brief

## 1.1 Mandatory invariant
**No Entry Month may be recorded, by any path, before 12:00:00 AM ET on the first day of the following month,** i.e. after the published 11:59:59 PM ET deadline. One shared, tested guard enforces it for both entry points.

## 1.2 Files (narrow scope)
| File | Change |
|---|---|
| **`lib/giveawayPeriod.ts`** (new, pure) | ET period helpers (§1.3). There's no other date logic in drawing paths. |
| `app/api/cron/giveaway-draw/route.ts` | **First check after auth:** `GIVEAWAY_AUTO_DRAW === 'on'`, else `200 {skipped:'auto-draw disabled'}`. Remove `force` and `isLastDayOfMonth`. The target is `latestClosedEntryMonthET(now)`, and the record goes through `assertRecordableEntryMonth()`. An existing draw for that month is an idempotent skip. |
| `app/api/admin/sweepstakes/route.ts` | **POST record** (non-dry-run): `month` is **required** (400 if absent), then `assertRecordableEntryMonth()`. **POST dry run:** an explicit month is required; any valid month is allowed (it persists nothing), and the response labels `monthState: open \| closed \| historical`. **`send-winner-email` and `PUT` alternate:** unchanged, except they require a valid explicit month (they already operate only on a recorded draw). |
| `app/api/amoe/route.ts` | Replace the local UTC `currentMonth()` with `currentEntryMonthET(new Date())`, for both the tag and the one-per-month limit. |
| `app/api/cron/integrity-check/route.ts` | The `missing-draw` check uses `latestClosedEntryMonthET()`. The stale text ("run manually … not scheduled") is corrected. `GIVEAWAY_PAUSED` semantics are unchanged. |
| Help / AI copy | None needed; user-facing AMOE timing already says ET. |

**Not changed:**
- `.github/workflows/crons.yml` (schedule untouched; **no cron disabled**);
- O-4 (activity fallback date), not without separate approval;
- `lib/giveaway.ts` draw math and AMOE merge;
- other cron endpoints.

## 1.3 `lib/giveawayPeriod.ts` (all `America/New_York`, DST-aware via `Intl`)
- `etDateParts(instant)` → `{ y, m, d, hh, mm, ss }`
- `currentEntryMonthET(instant)` → `'YYYY-MM'`
- `entryMonthCloseInstant(month)` → the UTC instant of `00:00:00 ET` on the 1st of the next month (the exclusive end). Computed by resolving the ET offset **at that instant**: Oct 2026 → `2026-11-01T04:00:00Z` (EDT); Nov 2026 → `2026-12-01T05:00:00Z` (EST).
- `isEntryMonthClosed(month, instant)` ⇔ `instant ≥ entryMonthCloseInstant(month)`
- `latestClosedEntryMonthET(instant)` → the month before `currentEntryMonthET(instant)`
- `assertRecordableEntryMonth(month, instant, drawHistory)` → in order:
  1. `invalid_month` (400) unless `YYYY-MM`;
  2. `month_open` (409) unless `isEntryMonthClosed`;
  3. **`historical_month_requires_approval`** (409) unless `month === latestClosedEntryMonthET(instant)`. This blocks accidental or unapproved corrective drawings, e.g. June or July. Any corrective drawing would be a separately approved mechanism (counsel).
  4. `already_drawn` (409) if a draw exists.

## 1.4 Requirements traceability
| # | Requirement | How |
|---|---|---|
| 1 | Auto-draw fails closed | `!== 'on'` means skip; unset is skip; checked before anything else |
| 2 | `force=1` can't bypass | `force` removed from the cron route; the switch check precedes everything; a test passes `force=1` with the switch off and with an open month |
| 3 | Admin requires an explicit month | 400 on a missing month for record (and for dry run) |
| 4 | Admin rejects an open month | `month_open` 409 |
| 5 | Auto enforces close-time even when enabled | cron targets `latestClosedEntryMonthET` and runs `assertRecordableEntryMonth`, so the open current month can never be the target |
| 6 | No unapproved historical draw | `historical_month_requires_approval` 409 for anything but the latest closed month |
| 7 | No unrelated cron disabled | workflow unchanged; switch is endpoint-local; a test asserts other endpoints don't read it |
| 8 | `America/New_York` incl. DST | only `giveawayPeriod.ts` decides; boundary tests §1.5 |
| 9 | AMOE in the correct ET month | AMOE route uses `currentEntryMonthET` |
| 10 | Run-book states the limitations and needs Don + counsel | §1.7 sign-off block |

## 1.5 Tests
**`__tests__/giveawayPeriod.test.ts`:**
- Oct 31 23:59:59.999 EDT (`2026-11-01T03:59:59.999Z`) → October open; at `04:00:00.000Z` → closed, latest closed = `2026-10`.
- Nov 30 23:59:59.999 EST (`2026-12-01T04:59:59.999Z`) → open; `05:00:00Z` → closed.
- DST end Nov 1 01:00–02:00 (repeated) → current month `2026-11`.
- DST start 2027-03-14 02:00 (skipped) → current month `2027-03`.
- Year boundary Dec 31 → Jan 1.
- `assertRecordableEntryMonth` error ordering.

**`__tests__/giveawayDrawGuards.test.ts`:**
- **Cron:**
  - switch unset, `off`, `''`, `ON` → skipped, no DB write;
  - `force=1` with the switch off → skipped;
  - switch `on` at 23:50Z Oct 31 (open) → targets September, which already exists → idempotent skip with **no new draw**;
  - switch `on` at 04:00:30Z Nov 1 → draws `2026-10`;
  - a delayed run on Nov 2 → still `2026-10` if missing, else skip.
- **Admin:**
  - record without a month → 400;
  - `month = current` → 409 `month_open`;
  - `month = 2026-07` → 409 `historical_month_requires_approval`;
  - `month = latest closed`, not drawn → records;
  - already drawn → 409;
  - dry run on an open month → 200 with `monthState: 'open'`, no record and no reset;
  - `send-winner-email` and the alternate `PUT` unchanged.
- **Other crons:** source guard that only the giveaway route references `GIVEAWAY_AUTO_DRAW`; the workflow file is unchanged.

**`__tests__/amoeDraw.test.ts` (extend):**
- a submission at `2026-11-01T03:59:59Z` → `2026-10`; at `04:00:00Z` → `2026-11`;
- one-per-month uses the ET key.

**Integrity:** `missing-draw` checks `latestClosedEntryMonthET`.

**Required checks:** `npm test`, `npx tsc --noEmit`, `npm run build`, and the protected-path guard (no protected path is touched).

## 1.6 Operational checks
1. After deploy (by **Oct 29**, not a month's last day, and not 9:45–10:15 AM ET):
   - `GIVEAWAY_AUTO_DRAW` is unset in Railway (read-only `railway variables` check);
   - the next 23:50Z cron log shows `skipped: auto-draw disabled`.
2. **Oct 31 (read-only):** AMOE file aggregates via `railway ssh` (count only); the integrity dry run is clean.
3. **Nov 1 ≥ 12:00:30 AM EDT (04:00:30Z):**
   - admin dry run with `month 2026-10` (expect `monthState: closed`);
   - then a record with **hold-and-verify**;
   - archive the aggregates (pool size, total entries, winner entry count) for counsel.
4. **After winner verification:** release the emails.

## 1.7 Run-book sign-off (required before step 3)
> October 2026 will be drawn with known attribution limitations (Rev 2 §1.3):
> - counters include ~26h of September credits;
> - they may include minutes of November credits, which are then reset;
> - activity day keys are device-local or UTC-fallback;
> - eligibility and multiplier are taken at draw time;
> - the referral multiplier is retroactive across the month.
>
> ☐ Don accepts these limitations for October. ☐ Counsel has reviewed or been informed (date: ____).

## 1.8 Risks (WS-1)
- **A delayed or failed manual draw:** the run-book owner must be available just after midnight. A later run is permitted ("on or about"), with slightly more November-credit contamination.
- **Dry runs** use current state and are informational only.
- **June/July can't be drawn** through these routes, by design. Any remedy needs counsel and a separate mechanism.
- O-4 isn't included, so the UTC-fallback activity residual stays.

## 1.9 Gates
WS-1a design approval (this brief) → WS-1b implementation PR → ChatGPT review → Don merge/deploy approval (by Oct 29) → Railway variable check (read-only) → run-book sign-off (§1.7) → Nov 1 manual draw.

---

# Part 2 — WS-2 Ledger Design: Final Invariant Corrections

The design from Rev 2 §2 stands except where corrected here.

## L1. Late-commit and finalization race
**Problem:** a writer's transaction may start before the cutoff and commit after the close snapshot. `now()` is the transaction start, so it doesn't fix this.

**Protocol (per-month advisory locks, DB clock only):**
- **Writer** (every `EntryCredit` insert, inside its business transaction):
  1. `m1 := ET month of clock_timestamp()`; `SELECT 1 FROM pg_advisory_xact_lock_shared(LEDGER_NS, monthKey(m1))`.
  2. `t := clock_timestamp()` (taken **after** the lock is held); `m := ET month of t`.
  3. If `m ≠ m1` (crossed midnight while waiting), also take the shared lock on `m`. Months are always locked in ascending order, so there's no deadlock.
  4. Check `EntryMonthState(m).closedAt IS NULL`. If closed, raise `month_closed` (impossible by construction; defensive).
  5. `INSERT … (entryMonth = m, occurredAt = t) ON CONFLICT (sourceKey) DO NOTHING`.
- **Closer** (close job for month M; runs only when `clock_timestamp() ≥ close(M)`):
  1. `SELECT 1 FROM pg_advisory_xact_lock(LEDGER_NS, monthKey(M))` (exclusive). This **waits for every writer holding the shared M lock to commit or abort**.
  2. Read all committed `EntryCredit` rows with `entryMonth = M`.
  3. Write `EntryPeriodSnapshot(M)`.
  4. Set `EntryMonthState(M).closedAt = clock_timestamp()`.
  5. Commit.
- **Immutability:** a `BEFORE INSERT` trigger on `EntryCredit` rejects `entryMonth` values whose `EntryMonthState.closedAt IS NOT NULL`. That's defense in depth, with no app-only enforcement. After close, M is **immutable**; corrections go only into a separate audited `EntryCreditAdjustment` (counsel-approved) and never alter a recorded draw.

**Proof sketch:**
- (i) Any writer that assigned `m = M` took `t < close(M)` *after* acquiring the shared M lock. The closer acquires the exclusive M lock only after `close(M)`, so either the writer already held the shared lock (the closer waits until it commits, and its row is read), or it couldn't have assigned M (its `t` would be ≥ `close(M)`, giving M+1).
- (ii) Every credit in M's snapshot has `occurredAt < close(M)`.
- (iii) A writer that waited on the closer's exclusive lock re-reads the clock after acquiring and lands in M+1.

**So no credit with `occurredAt < close(M)` is silently excluded, and none after close is included.**

**Policies for edge sources:**
- **Delayed or async events** (webhooks such as `referral_paid`, retried jobs): the credit month is the **server receipt/processing time** (`t`), not the provider's event time. This is consistent with the rules' "entries received during that Entry Month" and needs counsel confirmation.
- **Retries:** idempotent by `sourceKey`. A first attempt that committed before close stays in M; one that never committed is credited when it succeeds (M+1 if after close).
- **Near-cutoff client actions:** the client time is ignored.

**Clock:** the single Postgres server clock (`clock_timestamp()`). App server clocks are never used for attribution.

**Test (real Postgres, D11):**
- two connections: a writer holds the shared lock past `close(M)` while the closer waits; the writer commits; the closer includes the row;
- a writer that starts after the closer holds the lock lands in M+1;
- the trigger rejects a post-close M insert.

## L2. Paid / AMOE identity reconciliation (preserves `mergeAmoeEntrants`)
- **Person resolution at the close snapshot:** AMOE `emailHash` (`sha256` of the normalized, lower-cased email) matches a `User` whose **email at close** has the same hash. Record `matchedUserId` and `matchBasis = 'email_at_close'`.
- **One snapshot row per person:**
  - **matched** → `entrantKey = user:<id>`, with `paidWeight` (if Method-A eligible at close) **+ 1 AMOE** (if a valid AMOE credit exists for M);
  - **unmatched** → `entrantKey = amoe:<hash>`, weight 1.
- **Cases:**
  - **(a)** registered, eligible paid user with AMOE → one row, `paid + 1`;
  - **(b)** registered but **ineligible** for Method A (free or lapsed plan) with AMOE → one row, `paidWeight 0`, `amoe 1`, eligible via Method B;
  - **(c)** standalone AMOE → one row, weight 1.
- **Email verification:** today an unmatched AMOE entrant needs no account. A matched user with an unverified email is currently excluded from the paid pool, and their AMOE becomes a standalone row. **This is preserved and flagged for counsel** (the rules' "verified account email" requirement versus Method B).
- **Dedup:** `sourceKey = amoe:<hash>:<M>` (UNIQUE) means one AMOE per person per month. There's no aliasing normalization beyond lower-casing (Gmail dots/plus are distinct); flagged.
- **Draw and alternates:**
  - selection is by snapshot row (person), so one position per person;
  - alternates exclude the **person key** (both methods) of every prior selection;
  - selections are recorded in `GiveawayDrawSelection`.
- **Tests:**
  - (a), (b), (c);
  - an email changed between AMOE submission and close (matched by email-at-close, documented);
  - two AMOE rows with the same hash (rejected by UNIQUE);
  - an alternate excludes the winner's person across both methods.

## L3. Historical state and computed bonuses (as of the ET close, not draw time)
**Inputs read by the close job:** only `EntryCredit` rows for M, plus history tables filtered `effectiveAt < close(M)`. Mutable `User` columns are **never** read for eligibility.

| State | Source (new where noted) | As of close |
|---|---|---|
| Plan / trial / Lifetime / Perks | **`EntitlementHistory`** (written by Stripe/RevenueCat webhooks, trial start/expiry, admin changes; seeded at deploy) | latest row with `effectiveAt < close` |
| Email verified | **`emailVerifiedAt`** column (new; set on verify; seeded from `emailVerified = true` at deploy with `effectiveAt = deploy`) | `emailVerifiedAt < close` |
| Test / exclusion flags | **`AccountFlagHistory`** (new; `isTestAccount` and staff/family exclusion changes) | latest before close |
| Referral multiplier | count of `referral_paid` credits with `occurredAt < close` | at close |
| Streak tier | consecutive ET days from `active_day` credits ending on M's last day | at close |
| Consistency / community | `active_day` credits in M | — |

**Credited vs computed (no double counting):**
| Source | Credit amount | Computed bonus |
|---|---|---|
| `active_day` | 1 (base; multiplier applied in the snapshot) | streak, consistency, community derive from it |
| `referral_paid` | **0** (event marker only) | multiplier + "+15 per referral per period" computed |
| `daily_gift`, `garage`, `price_report`, `gig_log` | their amount | none |
| `first_calc`, `email_verify`, **`phone_verification`**, `streak_milestone` | one-time amount | none |
| Lifetime / Annual / Perks / early-upgrade | none | computed from `EntitlementHistory` |

**Rule:** a source event either carries an amount **or** feeds a computed bonus, never both. A test asserts that every `kind` appears in exactly one column.

## L4. Migration and dual-write integrity
- **Atomic dual-write:** each writer updates the legacy counter **and** inserts the credit in **one** Prisma interactive transaction (same database), following the L1 locking. Either both happen or neither.
- **Complete first ledger month (M0):** dual-write and history seeding are deployed and verified **before** the ET start of M0. M0's credits are exactly those with `occurredAt ≥ start(M0)` (automatic). History seeding is the M0 baseline.
- **Idempotency and replay:**
  - `ON CONFLICT (sourceKey) DO NOTHING` returns "already credited";
  - legacy events are **not** replayed into the ledger;
  - re-running a writer is safe.
- **Historical one-time protection:** before M0, a one-time backfill (write; separately gated; idempotent) inserts **0-amount marker credits** with the writers' own `sourceKey`s for users who already received:
  - email verify (`emailVerifyBonusGranted`);
  - first calc (`calcCount + budgetCalcCount > 0`);
  - phone (the 4 legacy OTP users; **not** the 152);
  - streak milestones (`streakMilestonesHit`).

  The UNIQUE key then blocks any re-credit. Their `entryMonth` is a reserved `'legacy'` value that is never drawn.
- **No historical draw changes:** the ledger is new tables only; `GiveawayDraw` gains nullable columns only. A checksum of existing rows is verified before and after.
- **Shadow comparison:** for M0, the close job writes the ledger snapshot while the legacy draw still runs. A per-entrant report (legacy weight vs ledger weight, plus a reason code for each difference) goes to Don before the cutover approval.
- **Rollback without loss or duplication:**
  - dual-write continues for **at least one full month after cutover**, so legacy counters stay authoritative-capable;
  - rollback means switching the draw source back to legacy (flag);
  - credits are immutable, so they're never deleted or duplicated;
  - the legacy reset stays enabled until the cutover is final.
- **AMOE store cutover (separate gate):**
  - backfill the mirror from the file;
  - **reconcile all 10** by `(month, emailHash, submittedAt)` count and hash;
  - then make the database authoritative and write AMOE credits;
  - the file is archived read-only;
  - the 5 June/July entries keep their historical tags (no draw, no change; counsel item).

## Phone bonus writer (reconciled; no separate period model)
- The OTP transaction (Rev 3 §3.3) follows **L1**: shared month lock → `t` after the lock → `INSERT EntryCredit{kind:'phone_verification', amount:25, sourceKey:'phone_verification:<userId>', entryMonth:m, occurredAt:t} ON CONFLICT DO NOTHING`. `bonusGranted` means a row was inserted.
- **During dual-write** (L4), the same transaction also increments legacy `phoneBonusEntries`.
- Unchanged from Rev 3:
  - account-bound challenge;
  - partial unique index on the verified number;
  - consent separation;
  - 0-amount legacy markers for the 4 (L4 backfill);
  - nothing for the 152.

---

# Part 3 — Dependencies and separate authorization gates
```
WS-1  Emergency safeguards (Part 1)          ── by Oct 29 ──► Nov 1 manual draw (with §1.7 sign-off)
        gates: WS-1a brief approval → WS-1b PR + review → deploy approval → run-book sign-off
COUNSEL  (start now, parallel)  — Jun/Jul (5 AMOE never drawn), Aug/Sep early draws,
        Oct residuals, undisclosed bonus sources, Method-B/email-verification, receipt-time policy
        → G7 rules update (separate)
WS-2a AMOE store cutover   gates: plan → backfill (write) → reconcile 10/10 → DB-authoritative switch
WS-2b Ledger + history tables + close job + outbox
        gates: design approval → PR + review → schema (EntryCredit, EntryMonthState, trigger,
        EntryPeriodSnapshot, GiveawayDrawSelection, GiveawayNotification, EntitlementHistory,
        AccountFlagHistory, emailVerifiedAt) → one-time marker backfill (write)
        → dual-write deploy before M0 → shadow month report → cutover approval
        → ≥1 month dual-write → legacy retirement approval
        depends on: WS-2a (AMOE in DB) for AMOE credits; D11 (CI Postgres) for L1 tests
WS-3  Phone bonus (Rev 3 + this writer)      depends on WS-2b schema + L1 protocol
        gates: G1 design → G2 PR → G3 schema (phone fields + partial unique index)
        → G4a classify → G5 deploy → G4b reconcile
WS-5  STOP/DND sync (D10)        independent; separate design
Queued: refuel lookup userId scoping — independent
Part B  after WS-1, WS-2b cutover, WS-3 (Don's call)
```

**Stop: READY FOR REVIEW.**
