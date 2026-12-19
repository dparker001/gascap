# Workstream 01 — Phase 5: Conversion Resumption + Smart Fuel Automation Discovery + Former-User Survey Pilot

**Status:** `CURRENT`. Entirely read-only / design-only this phase. **Zero
code was written or changed.** No production mutation, no schema
migration, no customer communication, no survey sent, no reward issued, no
external partnership contact, no advertising change.

**Date:** 2026-10-20 (8 days after Phase 4)
**Author:** Claude Code

---

## PART A — Workstream 01 resumption

### A1. Repository truth, re-established before touching anything

**Nothing has changed in 8 days.** `main` is unchanged (`26f6cfa`, same SHA
as Phase 4). Both worktrees (`gascap-argparser-fix`,
`gascap-attribution`) are intact at their last commits. Both PRs:

| | PR #85 (parser fix) | PR #86 (attribution) |
|---|---|---|
| State | OPEN | OPEN |
| Head SHA | `1c645d45daf64b423c8349ac8cc2dffdcb1445b7` | `a43274dda7191d4bec97d5cc6b612a4f77c759ce` |
| CI | 2/2 `pass` | 2/2 `pass` |
| Mergeable | `MERGEABLE` / `CLEAN` | `MERGEABLE` / `CLEAN` |
| Comments/reviews | 0 / 0 | 0 / 0 |

**No duplicate work risk, no conflicting work, nothing to reconcile.**

### A2. Attribution implementation readiness

Unchanged and complete from Phase 4 — every item A2 asks about (Google
OAuth cookie handling, OTP trust boundaries, chronological first-touch,
tampering/timestamp protection, campaign-identifier validation, QR
preservation, atomic write-once, migration/rollback prep, full regression)
was already addressed and tested in PR #86. **Not re-audited from
scratch, per the instruction not to repeat completed work.** The one
still-open item is unchanged: a live Google OAuth smoke test is
recommended before merge, not yet performed (no real OAuth credentials
available in this environment — see Phase 4 §4 for exactly what was and
wasn't verified).

**Still not merged.** Awaiting Don's authorization on both PRs.

### A3. Conversion instrumentation — confirmed unchanged, not re-audited

Phase 3 §8 already established: the activation path (registration →
onboarding → calculator → first fill-up) and the purchase path
(registration → Pro offer → plan selected → checkout → verified purchase)
are **both already well-instrumented end to end** — the constraint is
purchase volume, not missing events. Since `main` hasn't moved, that
finding stands unchanged. **No new instrumentation gap was found and
none is proposed here** — this section exists only to confirm the prior
conclusion still holds, per the explicit instruction to verify before
proposing new work, not to re-derive it.

---

## PART B — Smart Fuel Automation Discovery

### B1. Manual Entry Reduction Matrix

Read directly from current code (three parallel audits). Reproduced as
delivered, condensed where two audits touched the same ground.

#### Fuel Cost Calculator (`TargetFillForm.tsx` / `BudgetForm.tsx` / `EvCalculatorForm.tsx`)

| Field | Req/Opt | Manual today | GasCap data that could answer it | Verdict |
|---|---|---|---|---|
| Tank capacity | Required | Drag/type, or pick saved vehicle | `Vehicle.gallons` (EPA/VIN) | **Already auto-fills** once a vehicle exists |
| Current fuel level | Required | Drag gauge / type % / gallons / miles-remaining | None — no sensor data in schema | **Genuinely needs new data** (telematics, or the shelved gauge-photo scan) |
| Target fill % | Required | Tap preset or type custom | `localStorage: gascap_fill_pref` remembers last choice | Auto-fill-needs-confirm (pre-select last used) |
| Gas price/gallon | Required | Type, or tap Find Gas / native geo auto-fill | `PriceReport` + `FavoriteStation` + nearby-price lookup | **Already auto-fills** for native/Pro; web/free still types |
| Vehicle selection | Optional | Pick from list | `Vehicle.isDefault` auto-applies | **Already auto-fills** when a default exists |
| EV battery kWh / rate | Required (EV tab) | Typed/dragged; rate has a state-average auto-lookup | No EV battery-size field exists (NHTSA doesn't carry it reliably) | Rate: already auto-fills (confirm-only); battery size: needs new EV-specs data source |

#### Fill-Up Logging (`FillupLogger.tsx`, `lib/fillups.ts`)

| Field | Req/Opt | Manual today | Verdict |
|---|---|---|---|
| Gallons, price/gal, date, fuel grade | Required/Opt | Typed, or receipt-scan OCR | **Already auto-fills** (Pro) via Claude-vision OCR, free tier still manual |
| Amount actually paid | Optional | Typed | OCR already returns `totalCost` but the UI never applies it — **one-line wiring gap, not a missing capability** |
| Odometer | Optional | Typed, or smart estimate from avg miles/day | **Already auto-fills-with-confirm** |
| Station name | Optional | Typed/datalist/"Detect Station"/OCR | **Already auto-fills**, three separate paths |

#### Vehicle Garage (`VehiclePicker.tsx`, `SavedVehicles.tsx`, `/api/vin`)

| Field | Req/Opt | Manual today | Verdict |
|---|---|---|---|
| Year/Make/Model/Trim | Required | Cascading dropdowns, or VIN | VIN photo scan already active, all plans |
| Tank size | Required | Auto-populated from EPA lookup once Y/M/M known, editable | **Already auto-fills-with-confirm** |
| Fuel type | Optional | EPA estimate shown but **deliberately not pre-selected** until user confirms | By design — explicit safety/legal reasoning in code, not a gap |
| Detailed specs | Display only | Nothing to enter | **Already fully automatic** (NHTSA vPIC + EPA) |

#### Rental Car Mode (`RentalSetupFlow.tsx`, 7-step wizard)

| Field | Req/Opt | Manual today | Verdict |
|---|---|---|---|
| Rental company, agreement # | Required/Opt | Pick/type | **Agreement-photo scan already auto-fills the whole wizard** (Claude vision) — this is the existing automation mechanism |
| Vehicle Y/M/M/tank | Required | Lookup or manual | EPA tank lookup already works once Y/M/M known |
| Pickup/current/return fuel level | Required | Gauge/%/gallons, renter's own observation | **Genuinely needs new data** — `FUEL_DATA_SOURCES` already reserves `RENTAL_COMPANY_API`/`VEHICLE_TELEMATICS` slots, unimplemented |
| Return location | Required | Typed address | Google Places/Maps autocomplete exists elsewhere in the app but isn't confirmed wired into this specific field — **small reuse gap** |

#### Trip Planner (`TripCostEstimator.tsx`)

| Field | Req/Opt | Manual today | Verdict |
|---|---|---|---|
| Vehicle (garage mode) | — | Tap saved vehicle | **Already solved** |
| Vehicle (rental mode) | Required | Generic class preset | **Auto-fillable today, not done**: an active `RentalSession`'s real Y/M/M/tank/MPG is ignored in favor of a generic preset |
| Route origin/destination | Required | Typed, autocomplete | **Already mostly automatic** via Google Maps; origin could pull from device GPS |
| Gas price | Required | — | **Already auto-fills** via `GasPriceLookup` |

#### Saved Stations + Price Retrieval

Provider: Google Places (New) via `places:searchNearby`, 30-min cache,
`updateTime` is Google's own observation time, never GasCap's fetch time.
Explicit `live`/`last_known`/`unavailable` three-state model already
governs whether a stale price can be one-tap-applied. **Crowdsourced
price reporting is already built and production-tested**, including a
proven haversine + 0.5-mile proximity-verification gate
(`app/gas/report-price/route.ts`) — this is exactly the "is the user
physically at this station" primitive a visit-detection feature would
need, already shipped and battle-tested for a different purpose.

#### Receipt scanning / OCR — current state, all three pipelines

| Pipeline | Status | Reads |
|---|---|---|
| Receipt scan (`/api/fillups/scan`) | **Active, Pro-only** | gallons, price/gal, total cost, date, station, grade, address |
| VIN scan (`/api/vin/scan`) | **Active, all plans** | VIN string only (then NHTSA/EPA lookup is separate and automatic) |
| Gauge scan (`/api/gauge/scan`) | **Shelved, not deleted** — returns 503, flag `GAUGE_SCAN_ENABLED=false`, disabled 2026-07-09 ("not accurate enough to trust") | Would read current fuel level % — the one calculator field that genuinely has no other data source |

### B2. Assisted Fill-Up — MVP technical design

**Scope correction up front, grounded in B1's findings:** the originally
imagined flow (GasCap silently detects a station visit while the app is
closed, in the background) **is not buildable with GasCap's current
native setup** — see B2's geofencing finding below. The MVP below is
redesigned around what's actually true today: **foreground-triggered
assistance, not background detection.**

**Revised flow:**

1. User opens GasCap (already-existing trigger — no new background
   capability required).
2. If the user has a default/single vehicle and is within a Find-Gas-
   confirmed proximity of a known station (reusing the existing haversine
   + 0.5mi check from `report-price/route.ts`), GasCap offers *"Log a
   fill-up here?"* as a prompt, not an automatic save.
3. Vehicle: auto-selected from `Vehicle.isDefault`, or the single saved
   vehicle if only one exists (closes the "no default yet" gap B1 found).
4. Station + price: pulled from the existing live/last-known Google
   Places price, with GasCap's own `PriceReport` crowdsourced data as a
   corroborating/fallback source — both already built.
5. Gallons/total cost: **never guessed.** The user either takes a receipt
   photo (existing OCR, now also wiring in the currently-unused
   `totalCost` field — a one-line fix already identified) or enters it
   manually. **No gallons, price, odometer, or fuel level is ever
   fabricated** — a direct restatement of the standing "never invent a
   reading" rule, applied to this new surface explicitly because it's the
   exact failure mode a half-automated feature could introduce if built
   carelessly.
6. Fuel level before/after: reuses the existing gauge/percent/gallons
   entry — the one field with no better data source available today
   (re-enabling the shelved gauge-photo scan, Pro-gated and confirm-only,
   is the only plausible near-term improvement here, not a new provider).
7. User confirms → `Fillup` created exactly as today, through the
   existing `lib/fillups.ts` path — **no new persistence model needed.**
8. Vehicle history/MPG/insights update automatically, as they already do.

**A geofence is never proof of a purchase** — this design never auto-
saves anything; proximity only ever triggers a prompt the user must
confirm, and every financial/quantity field still requires either OCR-
read-and-reviewed or manually-entered data, never an inference.

**Evaluated dimensions, with current-infrastructure findings:**

| Dimension | Finding |
|---|---|
| Location permissions | Only foreground, one-shot (`getCurrentPosition`) permission is ever requested today; no "Always"/background authorization flow exists anywhere in the app |
| **Geofencing feasibility (iOS/Android)** | **Not plausible with zero new native work.** Confirmed by direct code audit: zero `watchPosition` calls anywhere, zero geofencing/region-monitoring code or docs in the entire repo, `capacitor.config.ts` configures no location/background plugin, `@capacitor/geolocation` v6.1.1 is foreground-only. Building real background visit detection would require a new native plugin (e.g. `@capacitor/background-geolocation`-class) plus an iOS "Always" / Android background-location permission UX — **new infrastructure, not a reuse-and-extend job.** There is no shelved geofencing design to revive either — it was never designed, confirmed by a full-repo + docs grep returning zero hits. (Memory's "Geofencing removed, revisit this week" note refers to a different, already-removed saved-station feature, not this.) |
| Background execution/notifications | Not evaluated further — moot given the geofencing finding above; the MVP is foreground-only by design, not by fallback |
| Battery consumption | Not a concern for the foreground-only design |
| Station-location accuracy | Already handled — Google Places + GasCap's own crowdsourced reports, both production-proven |
| Repeated-visit detection | Not needed for a foreground-prompt design — no "is this a new visit vs. the same one" state to track |
| Multi-vehicle selection | Reuses existing `Vehicle.isDefault` logic |
| Fuel type / price freshness / gallons / odometer / fuel level | All covered field-by-field in B1 above |
| Receipt scanning | Already built, Pro-only, one unused field (`totalCost`) to wire in |
| Transaction verification | None exists or is proposed — by design, this is a logging tool, not a payment system |
| Offline handling | Not newly evaluated — existing fill-up logging's offline behavior (if any) is unchanged by this design |
| Data privacy/consent | No new location capability requested beyond what's already asked for Find Gas — this redesign specifically avoids needing new consent UX |

### B3. Pilot design using existing capabilities first

**The smallest useful pilot needs zero new infrastructure, zero new
provider, zero external cost.** Four concrete, small, isolated changes —
in descending order of size:

1. **Wire receipt-scan's already-extracted `totalCost` into the fill-up's
   "amount paid" field.** One field, already returned by the existing
   OCR call, simply not applied today.
2. **Auto-default a lone saved vehicle** when `isDefault` was never
   explicitly set (closes the "first few sessions still require manual
   re-selection" gap for a brand-new user with exactly one car).
3. **Feed an active `RentalSession`'s real vehicle (Y/M/M/tank/MPG) into
   Trip Planner's rental-mode vehicle selector**, instead of a generic
   class preset — the exact data already sits in the database.
4. **Reuse the existing Google Places/Maps autocomplete** already wired
   into `TripCostEstimator` for the rental flow's `ReturnLocationInput`
   field, instead of (apparently) a separate plain-text implementation.

**None of these require a schema migration, a new provider, or any
external cost** — all four are pure application-code changes reusing
data/APIs already integrated. **Per the phase's conditional
authorization** ("prepare... a limited proof of concept only if it can be
done safely in an isolated branch without migrations, production access,
or external service costs"), **all four qualify.** None was built in this
pass — this packet stops at the implementation-ready design, per the
instruction's fallback clause, given the size of everything else in this
packet. **Flagging explicitly: any one of these four could be built in an
isolated branch on request, with tests, in a single focused follow-up —
they do not need to wait for ChatGPT architecture review the way the
attribution/payment work did, since none touches auth, payments, or
entitlements.**

### B4. Connected vehicle integration assessment

#### Smartcar history — what actually happened (not a guess)

GasCap built Smartcar **twice** and removed it twice, each attempt
lasting about a day:

| Date (ET) | Event |
|---|---|
| 2026-05-12 | Built as a GasCap-absorbed-cost feature ($1.99/vehicle/mo), then same-day converted to a $2.99/mo user-paid add-on, then **removed ~80 minutes later** |
| 2026-06-28 | Revived as "GasCap Connect™" (OAuth, 14-day trial), then rewritten same day for Smartcar V3 |
| 2026-06-29 | **Removed again**, in the same commit that shipped the AI gauge-scan pipeline |

**Why it failed, per the actual commit record (not speculation):**
1. **May removal: cost, not a sync/reliability problem.** The commit
   states directly: *"the $2.99/mo per-vehicle cost is too high to pass
   on to users. Free alternatives were researched — no viable multi-brand
   connected vehicle API exists without a subscription fee."*
2. **June: a credential/configuration problem, plus a strategic hold.** A
   temporary debug endpoint was added "to resolve a Smartcar credential
   issue"; the final commit on that line says *"Feature complete but held
   pending manufacturer partnership strategy."*
3. **The June removal commit gives no stated reason.**

**No live Smartcar code remains anywhere** — confirmed via a full
tracked-file search (`package.json`, `prisma/schema.prisma`, env vars: all
zero matches). The two leftover SQL migration files
(`migrate-smartcar.sql`, `migrate-smartcar-v3.sql`) are historical
artifacts the schema itself no longer reflects. **Nothing in the record
shows Smartcar ever actually failing to sync a real vehicle, and nothing
shows a successful sync either** — if anyone recalls a specific sync
failure, it isn't written down anywhere this investigation could find.
One finding worth flagging if this is ever revived: the old sync code
silently kept a stale value on a failed read (`fuelData?.percentRemaining
?? v.fuelLevel`) — that pattern directly violates the standing "never
invent a reading" rule and should not be ported forward as-is.

#### Connected-vehicle API comparison (October 2026, sourced)

| | Smartcar | High Mobility | Direct manufacturer |
|---|---|---|---|
| Coverage | ~37-40 US/Canada/EU brands | ~31 brands, **live data only in EEA/UK — not available in the US today** | One brand per deal |
| Fuel/odometer | Returns `percentRemaining`/`amountRemaining`/`range`, nullable, varies by brand | Available, reportedly throttled | Varies |
| Freshness | Brand-dependent: Ford 15-30min, Toyota 30-60min, Tesla 1s-5min; **API v2 sunsets Dec 1, 2026** | Roughly hourly | Varies |
| Pricing | Free tier: 1 real car. **Build tier: from $1.99/vehicle/month** | **€99/month minimum**, aimed at fleets/insurers | Tesla: pay-per-use; GM/Ford: no clear small-developer path |
| User consent | User signs in with their **own carmaker account** — and many brands require a **separate paid connected-services plan** (Toyota $80/yr, OnStar $14.99/mo, Kia $149/yr) on top | Fleet-owner consent per VIN — not a consumer flow at all | Varies |
| Fit for GasCap today | Only realistic consumer-facing option of the three | **Not usable for US consumers at all right now** | Only Tesla is self-serve, and Tesla is mostly EVs — not the fuel problem GasCap solves |

**Recommendation: wait, don't commit to a paid build.** At $1.99/vehicle/
month, Smartcar would consume roughly two-thirds of a single Monthly
subscriber's $2.99 revenue — the same economics that killed the May
attempt — and that's before accounting for a user also needing a paid
carmaker connected-services plan. With confirmed paid volume at
essentially 1 customer today, this cost structure doesn't clear any bar.
**The one genuinely free option, if a technical answer is wanted purely
for internal learning:** Smartcar's free tier (1 real car) would let a
zero-cost, read-only smoke test run against Don's own vehicle using the
recoverable V3 code (SHA `17ee3a0`), settling the unresolved credential
question and measuring real data freshness — without any user-facing
work, billing, or commitment. **Not performed in this pass** (would touch
external service credentials/costs, outside this phase's authorization).

### B5. Rental-car automation opportunities

**The architecture for this already exists and is explicitly designed
for exactly this expansion** — `docs/RENTAL_INTEGRATION_LEVEL2.md` (read
in full) describes a provider-neutral `RentalDataProvider` interface,
already implemented for Level 1 (`ManualRentalDataProvider`), with Level 2
providers (`AvisRentalProvider`, `HertzRentalProvider`,
`ConnectedVehicleProvider`, etc.) **stubbed in the registry but not
implemented** — adding one is designed to require no route, component, or
calculation-function change, only a new class implementing the existing
interface.

**What Level 1 (no partner access needed) already covers, confirmed by
code:** the agreement-photo scan (Claude vision) already extracts
company, confirmation #, vehicle, pickup/return time, return location,
fuel rate, and policy from a photographed/uploaded document — this is a
real, shipped automation, not a future one. **What genuinely requires a
Level 2 partnership:** pickup/current/return *fuel-level* readings
(renter observation is the only source today — no telematics or
rental-company feed exists), and authoritative odometer at return.

**Fuel-level precision and trust — the specific evaluation requested:** a
renter's own gauge/percent/gallons entry is explicitly the *least*
trusted tier in the architecture's own documented precedence order
(rental-company data > vehicle telematics > a verified rental document >
manual exact gallons > manual percentage > manual gauge estimate) — this
hierarchy already exists in the design doc, not invented for this report.
`VEHICLE_TELEMATICS` and `RENTAL_COMPANY_API` are already first-class
`FuelDataSource` values with their own non-estimated display treatment
(`formatGallons()` renders them without the `~` prefix a manual gauge
reading gets) — **the display layer is Level-2-ready today; it simply has
nothing but manual sources feeding it yet.**

**Reservation import / Quick Save — does not exist, contrary to the
branch names suggesting otherwise.** A direct search for "QuickSave" /
"quick-save" across the entire codebase returned zero matches, and no
`RENTAL_IMPORT_SPEC` or calendar-import file exists anywhere. **The only
built import mechanism is the agreement-scan OCR** — a real, working
automation, just not an automatic email/calendar-polling one. **The
highest-leverage reuse opportunity found:** that same "Claude reads an
unstructured travel document into structured fields" pipeline could be
pointed at a forwarded confirmation email or an `.ics` calendar invite
with no new provider integration — the capability is already proven, only
the trigger (a photo upload today) would need to become "forward an
email" or "import a calendar event."

**Practical Level 1 pilot, buildable today, no partner needed:** wire the
existing agreement-scan OCR to also accept a forwarded confirmation email
(not just a photo/PDF upload) — same model, same extraction schema,
different input channel. **Level 2 requirements, for later, not now:** a
written spec + approved credentials per rental company (per the standing
CLAUDE.md rule already in force — "Do not implement Hertz/Avis/Enterprise
integrations without approved credentials and a written spec" — restated
here, not a new restriction), or a single connected-vehicle aggregator
deal (Smartcar-class) to cover many vehicles at once rather than
negotiating per rental company — which runs into the exact same B4 cost
problem for the renter's own account, not the rental company's.

---

## PART C — Automation-and-conversion experiment design

### C1. Controlled experiment

**Given current paid volume (1 confirmed organic purchase, per Phase 4's
corrected baseline), purchase-outcome metrics cannot be meaningfully
tested yet — stated plainly, not hedged.** What's testable now, with
adequate sample size, is engagement:

| Testable now (engagement-level) | Needs far greater volume first (purchase-level) |
|---|---|
| Fill-up completion rate | Verified paid conversion |
| Median time to complete a fill-up | — |
| Manual fields entered per fill-up | — |
| Abandoned fuel-entry sessions | — |
| Second fill-up within 30 days | — |
| 7-day and 30-day retention | — |
| Pro offer engagement (view/click rate) | — |
| Automation errors / false station detections / unwanted location alerts | — |

**Design:** control = existing manual fill-up flow; test = the B2 MVP
(foreground-prompted, OCR-assisted, never-fabricated-data flow). **Do not
claim a paid-conversion effect from this experiment** — it can only speak
to engagement and retention until the paid cohort is materially larger
than it is today; this mirrors exactly the lesson Phase 1's activation-
before-purchase correction already taught about drawing conclusions from
too few real conversions.

### C2. Existing customer feedback — folds into Part F below

Part F's survey (F2) **is** this deliverable, built out in full with the
added incentive mechanism — not duplicated here as a separate design.

---

## PART D — Prioritization and business case

| Opportunity | Customer benefit | Manual-effort reduction | Dev complexity | External dependency | Privacy/security risk | Recurring cost | Retention potential | Monetization angle |
|---|---|---|---|---|---|---|---|---|
| Wire `totalCost` into fill-up amount-paid | Small, real | Small | Trivial | None | None | $0 | Low | None directly |
| Auto-default lone saved vehicle | Small, real | Small | Trivial | None | None | $0 | Low-medium (smoother first sessions) | None directly |
| Feed active rental into Trip Planner vehicle selector | Medium | Medium | Small | None | None | $0 | Medium | None directly |
| Reuse existing autocomplete in rental return-location field | Small | Small | Small | None | None | $0 | Low | None directly |
| Re-enable gauge-photo scan (Pro, confirm-gated) | Medium-high (closes the one calculator field with no other data source) | Medium | Medium (pipeline already built, needs a trust/accuracy revisit) | None (existing Claude vision) | Low | Marginal Anthropic token cost | Medium | **Plausible Pro differentiator** |
| Agreement-scan-by-forwarded-email | Medium | Medium | Small-medium | None (existing Claude vision + new email-intake channel) | Low-medium (inbound email parsing surface) | Marginal | Medium | None directly |
| Assisted Fill-Up MVP (full B2 design) | High | High | Medium-high | None required for MVP | Low (no new location capability) | $0 | Potentially high | **Plausible Pro differentiator** |
| Smartcar/connected-vehicle (any form) | High, if it worked | High | High | Real, ongoing ($1.99+/vehicle/mo) | Medium (OAuth to a 3rd party, vehicle data) | **Real and recurring** | Unproven | Could justify a higher Pro tier **once paid volume supports the cost** |
| Rental Level 2 (company API/telematics) | High for rental users specifically | High for that segment | High | Real (per-partner credentials + spec) | Medium | Partner-dependent | High for that segment | Strong differentiator, requires partnership |

**Free vs. Pro recommendation:** the four B3 pilot items and the rental/
Trip-Planner data-reuse items are basic convenience fixes with zero
marginal cost — **make them available to Free users**, since they cost
nothing to extend and improve the product's baseline credibility.
Gauge-photo-scan re-enablement and any future connected-vehicle/telematics
capability carry real, recurring cost and should **stay Pro-gated** —
consistent with the existing pattern (receipt OCR is already Pro-only).
**No change to existing entitlements, pricing, or Lifetime promises is
proposed or implied anywhere in this packet.**

**Prioritized backlog (nearest-term first):**
1. The four B3 items (zero cost, zero dependency, ready to build today).
2. Gauge-photo-scan re-enablement — revisit the 2026-07-09 accuracy
   concern with the existing geometry+vision cross-check pipeline; it was
   shelved, not deleted, specifically for a future revisit.
3. Assisted Fill-Up MVP (B2), once #1-2 are in and the experiment design
   (C1) is ready to run.
4. Agreement-scan-by-email for rentals.
5. Smartcar free-tier technical smoke test (Don's own car only) — purely
   to settle the credential question, not a product commitment.
6. Everything requiring a paid connected-vehicle integration or a rental-
   company partnership — explicitly **wait**, per B4's cost analysis, until
   paid volume materially changes the economics.

---

## PART E — Security/privacy, files/tests, decisions

**Security/privacy considerations across Parts B-D:** no new location
capability is requested beyond what Find Gas already asks for (B2's
design is deliberately foreground-only); the gauge-scan and OCR features
already exist and already carry their own Pro-gating and no-invented-
reading discipline; any future connected-vehicle integration would need
its own OAuth/consent review (not performed here, correctly out of
scope); an email-forwarding intake channel for rental agreements would be
a new inbound-parsing attack surface worth a dedicated security pass
before building, not assumed safe by analogy to the existing photo-upload
OCR.

**Files changed this phase: none.** This entire phase was read-only
investigation (4 parallel research agents, all Explore/general-purpose,
zero write access used) plus this design document. **Tests run: none
newly required** — no code changed. Branch/commit details: unchanged from
Phase 4 (`fix/conversion-funnel-argparser-digits` @
`1c645d45daf64b423c8349ac8cc2dffdcb1445b7`,
`feat/campaign-attribution-web` @
`a43274dda7191d4bec97d5cc6b612a4f77c759ce`).

**Decisions requiring Don's authorization (Parts A-D):**
- **D-1/D-2.** Merge PR #85 / PR #86 — both still ready, unchanged.
- **D-9.** Whether to build any of the four B3 pilot items now — zero
  cost, zero dependency, ready whenever authorized.
- **D-10.** Whether to revisit gauge-photo-scan re-enablement.
- **D-11.** Whether to run the zero-cost Smartcar free-tier smoke test on
  Don's own vehicle, purely for internal technical learning.
- **D-12.** Whether to proceed with the Assisted Fill-Up MVP design (B2)
  toward actual implementation, and in what branch/review sequence.

---

## PART F — Former-User Survey & Incentivized Feedback Pilot

**Entirely design-only. No survey sent, no reward issued, no production
mutation.**

### F1. Segmentation (read-only production query)

Built on the exact account-classification work already established in
Phases 1-4 — **excludes the already-identified admin account, both comp
grants, and all 4 confirmed friends-and-family test-purchase accounts**,
and resolves one new finding this query surfaced:

**New finding:** the segmentation surfaced a 7th account
(`27cc20ec…`) with a lapsed `stripeInterval='monthly'` that hadn't been
individually identified before. Cross-checked against the RevenueCat
historical-reconciliation audit log from Phase 1/2 (the large
`revenuecat.historical_reconciliation_apply` candidate list) — this
account's ID matches `don.parker.vnetcard@gmail.com`, **Don's own
secondary account**, not a genuine lapsed organic customer. Excluded from
the segmentation below. **This confirms, rather than changes, the
existing finding that Thomas Miles remains the only confirmed organic
purchase — there is no previously-missed second organic lapsed
customer.**

| Segment | Count | Basis |
|---|---|---|
| Total eligible (excluding admin/comp/friends-family, this one now also excluded) | 347 | |
| Currently paying, non-trial (excluded — not a "former user") | 2 | Thomas Miles + the one probable/unconfirmed Lifetime (April-Lin-adjacent case from Phase 1/2, still unconfirmed) |
| Currently mid-trial (excluded — outcome not yet determined) | 6 | |
| **1. Never activated** | **184** | Zero calculations, vehicles, fill-ups, or rentals, ever |
| **2. Activated, never purchased Pro** | **144** | Used the product at least once, no purchase signal, not yet 60+ days inactive |
| **3. Previously paid, now canceled/lapsed** | **0** | (the one candidate found was Don's own account — see above) |
| **4. Inactive 60+ days after reaching "highly activated"** | **11** | `activeDays≥3` and meaningful depth (`calc≥3` or `fillups≥2` or `rentals≥1`), no activity in the last 60+ days |

**Do not assume every currently-free account is a former customer** —
reflected directly in the table: 184 of the 347 never engaged with the
product at all (segment 1), which is a different problem (activation,
already covered extensively in prior phases) from "tried it and left"
(segments 2 and 4, 155 people combined) — the survey below should be
worded to distinguish these, not lump them together.

### F2. Survey design

**Mobile-first, short (6 questions + 1 optional free-text), branches by
segment:**

1. *(All segments)* "What's the main reason you haven't kept using
   GasCap?" — single select: Too much manual typing / Wasn't clear what
   it does for me / Missing a feature I needed / Too expensive for what
   it offers / Ran into a technical problem / I just don't fill up often
   enough to need it / Something else.
2. *(Segments 2 & 4 only — they activated)* "How much manual typing did
   logging a fill-up feel like?" — 1-5 scale.
3. *(Segment 1 only — never activated)* "What stopped you from trying the
   calculator or logging your first fill-up?" — open-ended, short.
4. *(All)* "Is there an automation that would have made you more likely
   to keep using it (e.g., fewer taps to log a fill-up, auto-filled
   prices, auto-detecting your car)?" — open-ended, optional.
5. *(All)* "Would price be the reason you wouldn't come back, separate
   from anything above?" — yes/no.
6. *(All)* "If GasCap fixed what you told us above, how likely are you to
   try it again?" — 1-5 scale.
7. Optional free-text: "Anything else you want us to know?"

**No Pro upgrade or payment is required or implied anywhere in the
survey**, and the completion screen states the reward applies regardless
of whether the feedback was positive or negative — exactly as instructed.

### F3. $100 Hotel Savings Card incentive — verified against existing infrastructure, not a new vendor

**This is not new vendor research — it's already live, integrated
infrastructure.** `lib/marketingBoost.ts`'s `sendHotelSavingsCard()`
function already exists, already calls Marketing Boost's real
`/hotel_saving_api/send` endpoint, already supports exactly `$100` as one
of four tiers (`100 | 200 | 300 | 500`), and is **already used today** for
streak/referral-milestone rewards (`lib/users.ts:1501`) — the 120-day
streak tier on `/rewards` is literally a $100 Hotel Savings Card, same
product, same mechanism. **Distribution permission, API mechanism, and
fulfillment are therefore already established and already in production
use** — nothing new to build for the send itself.

**What genuinely still needs verification, and cannot be done from this
repository:** the *redemption* terms a recipient actually sees once they
open the card — blackout dates, resort-fee/tax obligations at booking,
expiration window, any requirement to attend a sales presentation (common
in this category of vacation-incentive product). GasCap's own
customer-facing copy (`/rewards`) already discloses *"fulfilled
automatically by Parker Select Rewards"* and *"rewards and reward amounts
are subject to change"* but states nothing about redemption restrictions
— meaning GasCap's current disclosure may itself already be incomplete
for existing streak-reward recipients, a finding worth Don's attention
independent of this survey pilot. **Per the instruction not to describe
the card as cash or an unrestricted gift card:** any new survey-completion
messaging must carry the same restriction language Marketing Boost
requires on existing sends (cannot be drafted precisely without Don
pulling the actual terms from Marketing Boost's member portal — flagged
as an open item, not guessed at).

### F4. GHL integration design

- **Consent-aware audience segmentation:** build the invite list from the
  347-person (now 346, excluding the vnetcard account) eligible pool,
  filtered further to exclude any contact with `emailOptOut=true` —
  reusing the exact filter pattern already used at every existing email
  send site in this codebase.
- **Unique survey invitations / one response per user:** a per-user,
  single-use survey token (same pattern as the existing
  `GiveawayDraw.claimToken` self-serve claim-link mechanism) embedded in
  the invite link — the survey endpoint rejects a second submission for
  an already-used token.
- **Completion tracking:** a new `isTestAccount`-independent flag (e.g.
  `feedbackSurveyCompletedAt`), written once, matching the write-once
  pattern already established for `firstFillupNudgedAt` and the
  acquisition-attribution work.
- **Idempotent reward fulfillment:** mirrors the exact pattern already
  live for streak-milestone Hotel Savings Cards —
  `surveyRewardSent: boolean` (or a timestamp) checked-and-set in the same
  transaction as the completion flag, so a retried request can never send
  two cards.
- **Duplicate/fraud prevention:** one reward per `User.id`, keyed off the
  same unique-token mechanism — a user cannot complete the survey twice
  under one account to claim twice; cross-account fraud (one person,
  multiple accounts) is not newly solvable here and isn't claimed to be.
- **Maximum reward budget:** hard-capped at the pilot's own audience size
  (see F5) — the fulfillment function should refuse to send once a
  pilot-scoped counter reaches the authorized cap, not rely on audience
  size alone as the only control.
- **Survey-response storage/privacy:** store responses keyed by internal
  `userId` only, never exported with email/name attached to answer text
  in any report — aggregate-only reporting, matching this entire
  program's established privacy discipline.
- **Aggregate reporting:** response rate, completion rate, and answer
  distribution per question, segmented by F1's four cohorts — never a
  per-respondent dump.
- **SMS:** explicitly **not used** — email-only via GHL, per the
  instruction to avoid unauthorized SMS sends; this also sidesteps Phase
  4's still-open GHL DND-verification gap entirely.

### F5. Controlled pilot proposal

**Proposed initial audience: 50-75 contacts**, drawn proportionally from
the four F1 segments (e.g., roughly 35 from segment 1, 25 from segment 2,
10-15 from segment 4 — segment 3 is empty, per the corrected finding
above) so the pilot can actually compare "never activated" feedback
against "activated then left" feedback rather than only hearing from one
group.

**Projected cost:** at $100/card and a pilot cap of 75, the **maximum
possible reward cost is $7,500** if every single invitee completed the
survey — realistically, actual fulfillment cost will be far lower (a
short, optional, no-purchase-required survey to a cold former-user list
typically sees well under 50% completion), but the hard cap should be
sized and approved at the maximum, not the optimistic estimate, so
fulfillment can never exceed what was authorized regardless of response
rate. **The per-card cost to GasCap specifically (vs. Marketing Boost's
own program fee structure) is not verifiable from this repository** —
flagged as the one open item in F3, not assumed.

**Tracking for the pilot:** response rate, completion rate, free-text
manual-entry complaints (coded by theme), missing-feature mentions (coded
by theme), explicit pricing objections (question 5's yes/no, cross-
referenced with any free-text elaboration), and willingness-to-return
score distribution (question 6) — all per F1 segment, so segment 1
("never activated") and segments 2/4 ("activated then left") can be
compared rather than blended into one undifferentiated result.

**Exact approval requirements before launch, stated explicitly per the
instruction:**
1. Don authorizes the specific 50-75-contact audience list (not just the
   segmentation method).
2. Don authorizes the final survey copy (F2, as drafted or revised).
3. Don authorizes the exact reward amount/tier and the maximum budget cap
   (F5).
4. Don (or Don via Marketing Boost's own portal) confirms the actual
   Hotel Savings Card redemption terms, so the completion-screen copy can
   state them honestly (F3's open item).
5. Don authorizes the fulfillment mechanism's implementation (F4) before
   any code is written for it — not authorized by this packet.

### F6. Reuse existing vacation-reward fulfillment — a necessary correction to F3

**F3's claim that the Hotel Savings Card "is already used today for
streak/referral milestone rewards" is accurate — but the owner's framing
that it's "the same existing fulfillment process used to provide vacation
getaways" is not quite right, and the distinction matters for the
architecture.** Read `lib/getawayFulfillment.ts` in full and every call
site of `sendHotelSavingsCard()`/`sendDiningVoucher()` to confirm
precisely, rather than assume.

#### 1-2. Reward provider + existing issuance functions — two siblings, not one path

Both flows use the same provider (Marketing Boost, business entity
"Parker Select Rewards") but call **two separate API endpoints via two
separate functions**, both in `lib/marketingBoost.ts`:

| | Getaway (Pro Lifetime perk) | Hotel Savings Card (streak/referral — what F3 proposes reusing) |
|---|---|---|
| Function | `sendVacationIncentive()` | `sendHotelSavingsCard()` |
| Endpoint | `POST /vacation-incentives/send` | `POST /hotel_saving_api/send` |
| Payload shape | `destinationId` (one of 6 hardcoded destinations) | flat `amount` (100/200/300/500) |
| Outcome contract | **3-state** `VacationIncentiveOutcome`: `sent` / `rejected` / `unknown` — `unknown` exists specifically so an ambiguous transport failure is never misread as a safe-to-retry failure | **2-state** `SendVacationResult`: `{ok, error}` only — no `unknown`/ambiguous state exists in this type |

**This is good news for the owner's "required separation" list, not a
problem** — because these are already two independent functions calling
two independent endpoints, using `sendHotelSavingsCard()` for the survey
reward **cannot** accidentally touch getaway state, trigger a vacation
certificate, or read/write anything Lifetime-related — there is no shared
code path between them to accidentally cross. `PRO_LIFETIME_GETAWAY` and
`SURVEY_HOTEL_SAVINGS_CARD` are, in effect, **already separated at the
function level**; no new abstraction is needed to keep them apart.

#### 3-4. Database records, redemption tracking, entitlement gates

- **Getaway**: a rich, dedicated state machine entirely on `User` columns
  — `getawayDestinationId`, `getawayFulfillmentStatus`
  (`pending`/`sent`/`manual_required`), `getawayHoldUntil` (72-hour fraud/
  refund-abuse hold), `getawayQualificationRevokedAt`,
  `getawayFulfillmentAttemptedAt` (the atomic pre-send claim field).
  Entitlement gate: `hasLifetimeEntitlement()` or `ambassadorProForLife`,
  **re-verified fresh against RevenueCat immediately before every send**
  for RevenueCat-provenance Lifetime members specifically (Stripe/gift/
  Ambassador provenance trusts its own webhook instead).
- **Hotel Savings Card (streak/referral)**: **no entitlement gate at
  all** — any plan can earn a streak or referral milestone. Idempotency is
  `streakMilestonesHit: number[]` / `ambassadorTierRewardsSent: string[]`
  — an array of already-rewarded milestone identifiers, **written to the
  database BEFORE the Marketing Boost call is attempted** (confirmed at
  `lib/users.ts:1476-1491`, comment: *"Reward send — only now that the
  'already rewarded' marker is durable"*). This favors never-double-send
  over guaranteed-eventual-delivery — if the send itself fails, nothing
  retries automatically; it's logged as needing manual issuance.

**Direct answer to the owner's question: yes, `sendHotelSavingsCard()`
already supports issuing a $100 card with zero dependency on a Pro
Lifetime purchase, confirmed by its existing streak/referral call sites,
which fire for any plan.**

#### 5. Email delivery / redemption instructions

The getaway path sends **two** emails per fulfillment: an internal admin
alert (`notifyAdmin()`, varies by outcome — auto-sent / needs-manual-issue
/ ambiguous-needs-verification) and a buyer-facing confirmation
(*"watch your inbox... for an email from Marketing Boost / RedeemVacations"*,
with `GETAWAY_DISCLOSURE` fine-print lines rendered inline). **The streak/
referral Hotel Savings Card path sends neither of these today** —
Marketing Boost's own `/hotel_saving_api/send` call presumably triggers
Marketing Boost's own delivery email directly to the recipient (same as
the getaway path), but GasCap itself sends no separate confirmation or
disclosure email for this reward type currently. **A survey-completion
reward should add a GasCap-side confirmation email with the honest
restriction language** (F3's still-open item) — the getaway path's
`GETAWAY_DISCLOSURE` constant is the precedent to follow structurally,
not to reuse verbatim, since the actual restriction terms likely differ
between a vacation destination certificate and a flat-dollar hotel
savings card.

#### 6-7. Duplicate-prevention, idempotency, failed-fulfillment handling

**This is the one place F3's original "just reuse `sendHotelSavingsCard`
as-is" plan needs a real correction, not just a confirmation.** The
getaway path has a durable, atomic, race-proof pre-send claim
(`getawayFulfillmentAttemptedAt`, conditional `updateMany` immediately
before the Marketing Boost call, so two concurrent callers — e.g. a cron
and a manual retry — can never both send) and a full 3-state outcome
contract that explicitly protects against double-sending on an ambiguous
network failure. **The streak/referral path has neither of these
specifically** — its array-based marker is written before the external
call (preventing *that* kind of duplicate), but there's no atomic claim
guarding against two concurrent requests for the *same* milestone
crossing at once, and `SendVacationResult`'s 2-state contract cannot
distinguish "Marketing Boost definitively rejected this" from "the
network failed and we have no idea if it sent" — a transport error is
just logged as a failure needing manual issuance, which risks a human
then double-issuing a card Marketing Boost actually already sent.

**Recommendation: reuse `sendHotelSavingsCard()` the function (correct —
it's the right product/endpoint), but adopt the getaway path's safer
*pattern*** for a new, budget-capped campaign specifically:
1. A durable, atomic pre-send claim on a new survey-specific marker
   (e.g. `feedbackSurveyRewardAttemptedAt`), conditional `updateMany`,
   exactly like `getawayFulfillmentAttemptedAt`.
2. Upgrade (or wrap) `sendHotelSavingsCard()`'s outcome handling to the
   same 3-state shape `sendVacationIncentive()` already uses, so an
   ambiguous transport failure during the survey campaign is flagged for
   manual portal verification rather than silently treated as a plain
   failure. This is a small, additive change to `lib/marketingBoost.ts`
   (a new return-type variant, not a rewrite) — **not built in this
   pass**, flagged as the one concrete code change this reuse plan
   actually needs.

#### 8. Available reward types/denominations

Confirmed, both already live: Hotel Savings Card `100 | 200 | 300 | 500`;
Dining Voucher `25 | 50 | 100 | 200`. The survey reward's $100 is already
a valid value for the existing function — no new denomination to add.

#### 9. Actual fulfillment cost / supplier restrictions

**Unchanged from F3 — still not verifiable from this repository.**
Neither function's code, nor any destination/pricing table analogous to
`getMBDestinations()`'s `nightlyFee`/`totalFee` fields, exists for the
Hotel Savings Card product — that catalog-with-pricing pattern is
getaway-specific. **This remains the one item requiring Don's own
Marketing Boost portal access**, not something this investigation can
resolve further by reading more code.

#### 10. Existing automated vs. manual fulfillment paths

Both existing reward flows are automated (no human clicks "send" for a
normal case) with a manual-fallback email alert when the automated path
can't complete cleanly — getaway's `manual_required` status and
admin-alert emails are the mature version of this pattern; the streak/
referral path's plain `console.error("...issue manually")` log is the
less mature version. A new survey-reward implementation should follow the
getaway path's version of this (an actual admin-facing alert, not just a
server log) given the explicit budget-cap/audit requirements in play.

#### Required/missing changes, summarized

| | Status |
|---|---|
| Separate reward purposes (`PRO_LIFETIME_GETAWAY` vs `SURVEY_HOTEL_SAVINGS_CARD`) | **Already true at the function/endpoint level** — no new abstraction needed |
| Independent of Pro/Lifetime entitlement | **Already true** — `sendHotelSavingsCard()` has no entitlement gate |
| Never touches the getaway workflow | **Already true, structurally** — no shared code path exists to touch |
| One reward per participant | Needs a new per-user write-once marker (same shape as `streakMilestonesHit`, simpler — a single timestamp, not an array) |
| Atomic duplicate-submission prevention | **Missing today for this specific reward type** — needs the getaway-style atomic claim field, adapted |
| Ambiguous-outcome safety | **Missing today for this specific reward type** — needs the 3-state outcome upgrade described above |
| Audit history | Needs a record of what was sent per user and when — reuse the same `User`-column timestamp pattern already used everywhere else in this schema, not a new table |
| Budget/participant cap | Needs a new counter check before each send, scoped to this campaign specifically — doesn't exist for either existing reward flow today (neither has ever needed a hard cap, since both are purely per-user-triggered) |

**Expected cost per completed survey reward:** $100 face value per
completion (the denomination itself); the actual cost-to-GasCap of that
denomination is the same open item as F3 — **unverified, needs Don's
Marketing Boost portal.**

**Maximum cost for a 50-75-person pilot:** unchanged from F5 — **$7,500
maximum** (75 × $100) if every invitee completed the survey; realistic
cost will be materially lower given typical cold-survey completion rates,
but the hard cap should be set and approved at the maximum.

**Customer-facing restrictions/disclosures:** unchanged open item from
F3 — cannot be drafted precisely without Don confirming the actual
Marketing Boost Hotel Savings Card redemption terms (this applies equally
to the *existing*, already-live streak/referral reward — worth Don's
attention independent of whether the survey pilot proceeds).

**Recommended implementation sequence, if authorized:**
1. Don confirms actual Hotel Savings Card redemption terms with Marketing
   Boost (resolves the one open item blocking honest customer-facing copy).
2. Build the small `lib/marketingBoost.ts` addition (3-state outcome
   wrapper for `sendHotelSavingsCard`) + the new per-user write-once
   marker + the atomic pre-send claim + the campaign-scoped budget
   counter — all additive, no change to the existing getaway or streak/
   referral code paths.
3. Build the survey itself (F2) and the GHL invitation/completion-tracking
   plumbing (F4).
4. Don authorizes the specific pilot audience, final survey copy, and
   budget cap (F5) before anything sends.

**Does not modify the existing Pro Lifetime getaway workflow anywhere —
confirmed by design, since no shared code path exists between the two
reward types to begin with. No reward issued, no customer contacted, no
code written. Returned for ChatGPT review before implementation, per
instruction.**

---

**Nothing in Part F was sent, launched, or built. Stopping here, per
instruction, for Don's authorization and (where applicable) ChatGPT
review before any of Parts B-F move to implementation.**
