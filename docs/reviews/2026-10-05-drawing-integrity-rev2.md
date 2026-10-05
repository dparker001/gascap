# Monthly Drawing Integrity — Revision 2 (corrected Oct 31 plan, durable period accounting, phone delta)

**Status: CURRENT findings + PLANNED design — READY FOR REVIEW.**
- **Supersedes:** §3–§4 of `2026-10-05-monthly-drawing-integrity-emergency-review.md` (§1–§2 findings stand, updated by §0 below).
- **Nothing executed:** no code, PR, configuration, cron change, schema, migration, historical correction, drawing, reward change, entrant contact or Part B.

Labels: **[VERIFIED]** observed · **[INFERRED]** reasoned · **[UNKNOWN]** missing evidence.

---

## 0. New evidence: the authoritative AMOE file (read-only, aggregates only)
Read inside the production container via `railway ssh`. The command was a one-off `node` read of `data/amoe-entries.json` printing aggregates only; it wrote only a temporary script to the container's `/tmp`, removed afterwards; the data file itself was only read.

| Measure | Result |
|---|---|
| Total AMOE entries | **10** — June **4**, July **1**, August **3**, September **2** |
| Tagged month ≠ ET month of `submittedAt` | **0** |
| Aug/Sep entries submitted after their draw in the drawn month | **0 / 0** |
| Entries whose ET month was Aug/Sep but tagged otherwise | **0 / 0** |
| October-tagged entries so far | 0 |

**[VERIFIED] consequences:**
1. **The Postgres mirror is incomplete:** it has 2 of 10 rows (all 8 from June–August are missing). It must not be used as evidence or as a draw source until a backfill and reconciliation.
2. **No AMOE entrant was excluded by the Aug/Sep early timing.** The late-window paid entries described in the emergency review (§2) remain.
3. **New compliance item:** there were **no June or July drawings** (draws exist for 2026-04, 05, 08 and 09 only). So **5 AMOE entries (June 4, July 1) were never in any drawing.** This is for counsel.

---

## 1. October 31: corrected operational plan
**This is a best-available procedure, not a fully compliant one.** Current storage can't produce an exact October-close snapshot. The known attribution limits are listed, and accepting them is Don's and counsel's decision.

### 1.1 Safeguards (code; separate authorization; deploy before Oct 30)
**O-1, fail-closed auto-draw switch.** In `/api/cron/giveaway-draw`, the **first statement** after authentication is: `if (process.env.GIVEAWAY_AUTO_DRAW !== 'on') return 200 { skipped: 'auto-draw disabled' }`.
- **Fails closed:** an unset, empty or other value means no draw.
- **`force=1` can't bypass it:** the check runs before the `force`/last-day logic, and `force` is also removed from the cron route. Forced draws are admin-only, with an explicit month.
- **`workflow_dispatch` "giveaway-draw"** hits the same route, so it's also blocked.
- **Only other entry point:** the admin route (`/api/admin/sweepstakes`), which is manual, authenticated and logged. It's preserved.
- **Other crons are unaffected:** each is a different endpoint in the same workflow; the GitHub workflow is **not** disabled.
- **Integrity:** the "draw missing" check keeps keying on `GIVEAWAY_PAUSED`, with no change in meaning.
- **Tests:** unset / `off` / `on`; `force=1` while off; the dispatch path; other cron endpoints unaffected.

**O-2, AMOE month in ET.** `month = ET calendar month of server now()`, and the one-per-month limit uses the same key. Tests cover Oct 31 23:59:59 EDT → `2026-10` and Nov 1 00:00:00 EDT → `2026-11` (as an EDT timestamp, 04:00:00Z).

**O-3, admin draw requires an explicit month.** The admin route **rejects** a record (non-dry-run) draw without `month`, so the UTC-month default (`2026-11` after ET midnight) can never be used by accident.

**O-4, optional (Don):** the server fallback activity date uses the ET date instead of UTC (only when the client sends no `localDate`). This reduces October final-evening loss, but shifts day keys for those paths: about a one-day streak-continuity risk at deploy for evening users. Recommended **only** with D7a-4 approval; otherwise leave it as a residual.

### 1.2 Run-book (Don, admin panel)
1. **By Oct 29:** O-1/O-2/O-3 deployed (not on a month's last day). `GIVEAWAY_AUTO_DRAW` stays unset. Confirm the next 23:50Z cron logs show `skipped`.
2. **Oct 31, anytime:** read-only AMOE reconciliation (file aggregates as in §0), with the October count recorded.
3. **Nov 1, 12:00:30–12:05 AM EDT (04:00:30–04:05Z):**
   - admin **dry run** with `month = "2026-10"`; record the pool size and total entries;
   - then the **recorded** draw with `month = "2026-10"`, **hold-and-verify** (emails held).
4. **Same night:** a read-only export of aggregates (pool size, total, winner entry count), archived for counsel.
5. **After verification:** release the winner email through the existing action.

### 1.3 Attribution analysis: what the Nov 1 draw counts versus the published October Entry Month
| Element | What the draw uses | Exact? | Residual / mitigation |
|---|---|---|---|
| **Final cutoff** | Close = **2026-11-01 03:59:59.999Z** (EDT; DST ends Nov 1 at 02:00, after close) | — | — |
| **Base activity entries** | `activeDays` keys starting `2026-10-` | **No** | (a) UTC-fallback paths record 8:00–11:59 PM ET Oct 31 as `2026-11-01`, so excluded (mitigation O-4). (b) Device-local keys for non-ET users: e.g. a PT user's 9:30 PM PT Oct 31 (00:30 ET Nov 1) counts in October although it's after the ET close. (c) Day keys have no time of day. |
| **Achievement counters** (daily gift, price reports, gig logs, first calc, streak milestone, email verify, phone) | Current counters | **No** | **Counters were last reset at the Sep draw (Sep 29, 10:26 PM ET),** so they contain **~26h of September credits**. They also include credits earned between Nov 1 00:00 ET and the draw (minutes), which the post-draw reset then **erases from November**. No timestamps exist, so this can't be separated. Mitigation: draw within ~5 minutes of close. |
| **Per-period bonuses** (streak tier, consistency, community, Lifetime/Annual, referral, early upgrade, garage) | Computed at draw time | Approx. | Streak tier is evaluated at the draw instead of "as of the last day" (minutes apart). Garage per-day, like activity. |
| **Subscription eligibility (Method A)** | Plan at **draw time** | Approx. | Rules don't specify the timing of "active Pro". A member who lapsed during October is excluded; someone who upgrades after close is included with all their October days. Draw-minutes drift is negligible; the *policy* question is counsel's. |
| **Referral multiplier** | `referralCount` at draw time, applied to all October days | Approx. | Applied retroactively across the month (pre-existing design). Counsel/Don. |
| **Email verified** | At draw time | Matches the rules' "eligible to win". | — |
| **AMOE** | File, `month = '2026-10'` (ET after O-2) | **Yes** (file is authoritative) | Mirror ignored. File writes aren't transactional with the draw; a submission at 11:59:59 is included if written before the draw reads (the draw runs after close, so yes). |
| **Test / excluded accounts** | Existing filters | Yes | — |

**Exact historical close snapshot: not reconstructible** from current storage. Counters have no timestamps or period keys; activity has no time of day or a single timezone basis; there's no plan history or per-entrant snapshot. **Requires Don and counsel to accept these residuals for October, or to choose another remedy.**

---

## 2. Durable D7/D8 design: explicit Entry Month period accounting

### 2.1 Why snapshot plus decrement is insufficient
- **Wrong-month attribution:** a credit earned after ET midnight but before the prior month's snapshot is captured gets attributed to the old month.
- **Contamination:** credits held by users not in the eligible snapshot (inactive, ineligible) are never decremented, and they contaminate a later month.
- **No idempotency:** there are no source-event keys, so retries can double-credit.

**Rejected.**

### 2.2 Options compared
| | Snapshot + decrement | Period-keyed counters `(userId, month, kind)` | **Immutable credit ledger** (recommended) |
|---|---|---|---|
| Exact month attribution | ✗ | ✓ (server ET month at write) | ✓ |
| No carry-over / contamination | ✗ | ✓ | ✓ |
| Idempotent per source event | ✗ | ✗ (needs per-writer guards) | ✓ (`sourceKey UNIQUE`) |
| Audit / dispute evidence | ✗ | partial | ✓ (every credit row) |
| Size | small | small | small (one insert-only table) |

**Recommendation: the ledger.** It's barely larger than period-keyed counters and is the smallest design that guarantees all the invariants (§2.6).

### 2.3 Data model (all new; additive; separate schema authorization)
**`EntryCredit`** (insert-only):
- `id`
- `entrantKey` (`user:<id>` or `amoe:<sha256(normalizedEmail)>`)
- `userId?`
- `entryMonth` (`YYYY-MM`, **ET**, assigned by the database: `to_char(now() AT TIME ZONE 'America/New_York','YYYY-MM')`)
- `occurredAt` (`timestamptz`, DB `now()`)
- `kind`
- `amount` (int, may be negative only for audited corrections)
- `sourceKey` (**UNIQUE**)
- `createdBy`

Indexes: `(entryMonth, entrantKey)`. **Corrections** are new rows with their own `sourceKey` and a reason. Rows are never updated or deleted.

**`EntryPeriodSnapshot`**, written **once** per closed month by the close job:
- `month`, `entrantKey`
- `eligible` (bool) + `ineligibleReason`
- `plan`, `isLifetime`, `perksActive`, `referralCountAtClose`, `multiplier`
- `activeDays`, `breakdown` (json), `weight` (int)
- `capturedAt`
- `UNIQUE(month, entrantKey)`

**`GiveawayDraw`** (existing) gains:
- `snapshotCapturedAt`, `rngSeedHash` (optional audit)
- `notificationsState`

A new **`GiveawayDrawSelection`** records each pick (original and alternates):
- `drawId`, `seq`, `entrantKey`, `weight`, `outcome` (`winner` / `ineligible` / `declined` / `alternate`)

**`GiveawayNotification`** (outbox):
- `id`, `drawId`, `kind`, `recipientKey`
- `status` (`pending` / `sending` / `sent` / `failed`), `leaseUntil`, `attempts`, `providerMessageId`
- `UNIQUE(drawId, kind, recipientKey)`

**`EntitlementHistory`** (for as-of-close eligibility):
- `userId`, `plan`, `isLifetime`, `perksUntil`, `effectiveAt`
- written on every plan change: Stripe/RevenueCat webhooks, trial start/expiry, admin changes

### 2.4 Writers (each a single idempotent insert)
| Credit | `kind` / `sourceKey` |
|---|---|
| Activity day | `active_day` / `active:<userId>:<etDate>` — **server ET date** (the client's `localDate` no longer defines entries; it may still drive streak UI) |
| Daily gift box | `daily_gift` / `daily:<userId>:<etDate>` (amount = the drawn 3–15) |
| Garage tap | `garage` / `garage:<userId>:<etDate>` |
| Price report | `price_report` / `price_report:<reportId>` |
| Gig log | `gig_log` / `gig:<fillupOrMileageId>` |
| First calculation | `first_calc` / `first_calc:<userId>` (once ever) |
| Email verify | `email_verify` / `email_verify:<userId>` (once ever) |
| **Phone verification** | `phone_verification` / `phone_verification:<userId>` (**once ever**; see §3) |
| Streak milestone | `streak_milestone` / `streak_ms:<userId>:<milestone>` |
| Paying referral | `referral_paid` / `referral_paid:<referredUserId>` (also drives the multiplier as of close) |
| AMOE | `amoe` / `amoe:<emailHash>:<entryMonth>` (**one per person per ET month, enforced by UNIQUE**) |

**Per-period computed bonuses** are **not** stored as running credits. The close job computes them from the closed month's credits plus the close-time state and records them in the snapshot `breakdown`:
- streak tier as of the last day;
- consistency (15+ ET active days);
- community;
- Lifetime/Annual/Perks;
- referral +15 each;
- early-upgrade.

### 2.5 Close job and draw
1. **Close job:** runs daily at 05:10Z, which is after the ET close in both EDT and EST, and can only run late.
   - It targets the **latest closed ET month without a snapshot**.
   - It runs in **one transaction** under an exclusive advisory lock (`SELECT 1 FROM pg_advisory_xact_lock(ns, key)`) and writes `EntryPeriodSnapshot` for **every** entrant with credits in that month: paid users **and** AMOE.
   - **Eligibility as of close** comes from `EntitlementHistory` (the latest row with `effectiveAt ≤ close`). `emailVerified` and test exclusions are evaluated at close.
   - Ineligible entrants are kept with a reason; they're never dropped silently and never carried into another month.
   - Idempotent by `UNIQUE(month, entrantKey)`, plus a "snapshot exists" check inside the lock.
2. **Draw** (cron after the snapshot, or admin):
   - in one transaction, insert the `GiveawayDraw` (`month @unique`, recheck inside the transaction) and the first `GiveawayDrawSelection` from the **frozen snapshot weights**;
   - **no reset of anything** (there are no counters);
   - commit, **then** the outbox delivers.
3. **Alternates (D8):** pick from the **same snapshot**, excluding previous selections; each pick is recorded. The original pool and weights are always reproducible.
4. **Notifications:**
   - a worker claims `pending` rows with a lease and sends with a provider **idempotency key = row id** (verify the provider's support before relying on it);
   - it marks `sent` with the provider message id; failures retry only their own row;
   - **residual:** if the provider accepts and the database update fails, a resend is suppressed only if the provider honours the idempotency key; otherwise at-least-once (documented).
5. **AMOE:** prerequisite **WS-2a**:
   - backfill the 8 missing rows into Postgres with the existing `amoe-backfill` path (read-first, reconciled 10/10);
   - make the database authoritative, with credits written transactionally;
   - the file is retired only after reconciliation, keeping a read-only archive.

   Until then, the close job reads the file and records its count and hash in the snapshot audit row.

### 2.6 Invariants and how they hold
- **Right month:** `entryMonth` is set by the database's ET clock at insert, independent of the close and draw times.
- **Never twice:** `sourceKey UNIQUE`; snapshot `UNIQUE(month, entrantKey)`; draw `month @unique`; selections are append-only.
- **Never erased before assessment:** nothing is reset or deleted; the snapshot reads immutable credits.
- **Never carried forward:** credits belong to exactly one month; ineligible entrants' credits stay in their month.
- **Eligibility as of close:** `EntitlementHistory` plus the referral credits before close.
- **AMOE parity:** one per ET month, in the same snapshot, at weight 1 (per the rules).

### 2.7 Transition from resettable counters
1. **Deploy the ledger and dual-write** (counters still drive the legacy draw) **before an ET month boundary**, so the first ledger month (e.g. Dec 2026) is complete from its first second. `EntitlementHistory` starts the same day, seeded with each user's current plan at deploy.
2. **Shadow month:** the close job builds the snapshot for the first ledger month while the legacy draw also runs. Compare per-entrant totals; differences should be explained only by the known legacy misattributions. The report goes to Don.
3. **Cutover:** the next month draws **from the ledger** (with Don's approval). The legacy reset stops. Counters stay as deprecated columns, read by nothing, and are dropped later under separate authorization.
4. **Legacy counter balances are never migrated** into the ledger; they belong to legacy-drawn months.
5. **One-time grants before the ledger** (email verify, first calc, phone) keep their existing permanent markers. The ledger writers check them, plus the `sourceKey`, so pre-ledger recipients aren't re-credited.

### 2.8 Tests
- ET/UTC boundaries in EDT and EST, including Nov 1 01:00–02:00 repeated and March spring-forward;
- credits at 23:59:59.999 and 00:00:00.000 ET;
- delayed close job, and duplicate close/draw retries;
- an ineligible entrant's credits never counting later;
- AMOE one-per-ET-month;
- eligibility as of close (plan change one second after close);
- alternates from the stored snapshot;
- outbox partial failure and retry with no duplicates;
- **real Postgres** (CI service, D11) for the lock, unique keys and the ET clock.

---

## 3. Phone bonus Rev 3: dependency and delta
- **Accepted in principle, unchanged:**
  - OTP security: the account-bound challenge, partial unique index on the verified number, normalized current-number verification, consent separation and rate limits;
  - the historical migration rules and uncertainty;
  - no bulk award.
- **Changed to adopt the §2 ledger, with no independent period model:**
  - **The grant is the ledger credit.** In the OTP transaction, insert `EntryCredit{kind:'phone_verification', amount:25, sourceKey:'phone_verification:<userId>'}`. The UNIQUE `sourceKey` **is** the once-per-account guarantee, and `entryMonth` (database ET clock) is the exact period.
  - `phoneVerificationBonusGrantedAt` / `GrantSource` become **optional, denormalized** fields; the credit row is authoritative. **Recommendation:** drop them from the schema plan.
  - The legacy-provenance fields (`phoneVerificationSource`, `phoneVerifiedNumber`) stay.
  - **`phoneBonusEntries` is not used by new code.** It's retired with the other counters (§2.7); during dual-write the OTP path also increments it, for the legacy draw only.
  - **Rev 3 §2.1 and §2.2** (decrement interplay, interim advisory lock for grants) are **withdrawn**. The grant needs no draw lock: its month is fixed at insert.
  - **Historical cohorts:** the 4 OTP users get a **marker credit** `phone_verification:<userId>` with `amount = 0` and kind `phone_verification_legacy` (reason "paid in a legacy period"), so they can never receive +25 again and no entries are added. The 152 legacy proxies get no credit.
  - The integrity checks re-key on the ledger (e.g. `source = 'otp'` with no `phone_verification:<userId>` credit is an error).
- **Ordering:** phone implementation (WS-3) **after** the ledger cutover (WS-2b). If Don needs phone sooner, it must ship with dual-write into the ledger tables (WS-2b schema first).

---

## 4. Prioritized implementation and authorization sequence
| # | Workstream | Content | Gates (each separate) | Timing |
|---|---|---|---|---|
| 1 | **WS-1 Oct-31 safeguards** | O-1 fail-closed switch (`force` removed from cron), O-2 ET AMOE month, O-3 explicit admin month; O-4 optional | D7a approval → impl PR → ChatGPT review → deploy | **Deploy by Oct 29** |
| 2 | **Oct 31 run-book** | §1.2, with counsel aware of the §1.3 residuals | Don executes the manual draw | Nov 1 00:00:30 ET |
| 3 | **Counsel review** | Jun/Jul AMOE never drawn; Aug/Sep early draws; Oct residuals; undisclosed bonuses; eligibility/multiplier timing; rules text | counsel → G7 rules change | Start now |
| 4 | **WS-2a AMOE to the DB** | backfill 8 missing rows, reconcile 10/10, DB authoritative, file archived | schema (if any) → backfill (write) → cutover | Before WS-2b |
| 5 | **WS-2b Ledger + close snapshot + outbox + EntitlementHistory** | §2 | design approval → impl PR → schema → dual-write deploy (before a month boundary) → shadow month → cutover approval | Next month boundary after approval |
| 6 | **WS-3 Phone bonus** | Rev 3 + §3 delta | G1 → G2 → G3 → G4a → G5 → G4b | After WS-2b schema |
| 7 | WS-5 STOP/DND sync (D10) | read-only GHL check → design → impl | separate | Any time |
| 8 | Queued: refuel lookup `userId` scoping | independent | separate | Any time |
| 9 | Part B | email import B1 PoC | Don | After 1–6 |

## 5. Risks remaining for Don and counsel
1. **Aug/Sep drawings were held ~26h before the published close.** Late-window paid entries were excluded or misattributed; AMOE was not affected (§0).
2. **June/July: no drawing held. 5 AMOE entries were never drawn.** Paid users' June/July activity also never had a drawing.
3. **October counters include ~26h of September credits** (reset at the early Sep draw), and the Nov 1 draw may include minutes of November credits, then erase them from November.
4. **October activity attribution:** UTC-fallback and device-local day keys don't match the ET month exactly (O-4 reduces part of this).
5. **Eligibility and multiplier at draw time** rather than at close (and a retroactive multiplier across the month); the rules don't specify this.
6. **The rules don't disclose 13 implemented bonus sources and the 3–6 day streak tier;** AMOE-versus-paid odds parity.
7. **Pre-reset draws (Apr/May)** counted one-time bonuses in several draws.
8. **The AMOE mirror is incomplete (2/10).** Any process trusting it would exclude free entrants.
9. **Notification duplicates** depend on provider idempotency support (verify).
10. **Until WS-2b**, any month's draw retains the counter-reset limitations even with O-1/O-2.

**Stop: READY FOR REVIEW.**
