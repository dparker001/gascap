# ChatGPT Review Packet — Campaign/UTM Attribution (Proposal, Revision 2)

**This packet reviews a PROPOSAL, not a diff.** No code has been written.
Sections are adapted from `CHATGPT_REVIEW_PACKET_TEMPLATE.md` to describe
what is proposed, not what changed.

**Status:** `PROPOSED — REVISION 2`. Revision 1 was conditionally accepted
by ChatGPT (2026-10-12) subject to the 11 concerns in §4-§14 below, each
addressed explicitly, point by point, before any implementation.
**Date:** 2026-10-12
**Author:** Claude Code

---

## 1. Objective

Unchanged from Revision 1: GasCap cannot responsibly restart Meta
advertising or evaluate TRNDY-driven traffic without being able to answer
"where did this signup/trial/purchase come from?" This revision closes the
gaps Revision 1 left open rather than changing the core approach.

## 2. Repository State

- **Base branch:** `main`, SHA `26f6cfa` (unchanged from Revision 1 — no
  attribution code exists yet).

## 3. What I Found (unchanged from Revision 1, restated briefly)

No `User` campaign/UTM column exists. The only working attribution
mechanism is the QR-pilot flow (`/q/[code]` → `gc_src` cookie →
`CampaignPlacement` → GHL tags via `buildCampaignTags()`). `gc_src` is read
at password signup only. No install-level attribution exists. Revenue data
(`purchase_completed`) already carries amount/provider/billing — only the
campaign join key is missing.

---

## 4. Atomic first-touch write-once capture

**Revision 1 said "write-once" without specifying the mechanism.** Concrete
proposal: a single conditional `UPDATE`, not a read-then-write:

```sql
UPDATE "User"
SET "acqCampaign" = $1, "acqSource" = $2, "acqCapturedAt" = $3
WHERE id = $4 AND "acqCapturedAt" IS NULL
```

This is atomic at the database level — two concurrent requests for the same
new user (realistic: a double-submitted signup form, or a race between the
OTP verify-and-create path and a retry) can only ever have one of them
actually set the columns; the loser's `UPDATE` matches zero rows and is a
no-op, not an overwrite. No application-level locking needed. This is the
same idempotent-write shape already used elsewhere in this schema (e.g.
`getawayFulfillmentAttemptedAt`'s claim pattern) — not a new technique.

## 5. Deterministic QR vs. UTM attribution precedence

**Resolved: `/q/[code]` always wins, and the two cookies are kept
separate rather than merged into one.** Concrete rule: on signup, check for
a `gc_src` cookie (QR/placard) first; if present, write `acqSource='qr'`,
`acqCampaign=<placement code>` and ignore any UTM cookie that might also be
present. Only if `gc_src` is absent do we read the new UTM cookie. Rationale:
`gc_src` already carries placard-specific semantics tied to a real
`CampaignPlacement` row (station, ambassador, physical placement) that a
generic `utm_campaign` string can't express — QR is the more specific,
higher-fidelity signal when both exist (e.g., someone scans a placard, then
later also clicks a Meta ad before actually signing up — the placard
engagement is the one worth crediting). Both cookies are still set and read
independently in code — this is a precedence rule applied at the moment of
capture, not a data-model merge.

## 6. Registered campaign codes and input validation

**A real gap in Revision 1 — fixed.** `/go/[code]` will **not** accept an
arbitrary free-text `utm_campaign` value for the `code` segment itself.
The `code` path param must match an allowlisted, pre-registered row in a
new, small `UtmCampaignCode` table (`code`, `source`, `label`, `active
Boolean`) — the same pattern `CampaignPlacement` already uses for QR codes,
just for UTM links instead of physical placards. An unregistered code
404s (or redirects home) rather than being written to the cookie/`User`
row verbatim. This closes the injection/garbage-data risk a raw
`?utm_campaign=` would otherwise allow, and it directly resolves §9's
concern about Stripe-metadata/GHL-tag value limits: **only a short,
pre-approved, already-validated code string can ever reach those systems**,
never raw user-supplied text.

## 7. Strict limits for Stripe metadata and GHL tag values

Follows directly from §6: since `acqCampaign` can only ever hold one of a
small, pre-registered set of codes (not arbitrary text), the existing
Stripe metadata size/content limits and GHL's tag-value conventions are
satisfied by construction. No separate sanitization layer is needed beyond
"reject anything not in the `UtmCampaignCode` allowlist," which happens
before the value is ever persisted anywhere.

## 8. Correct handling of redirects and authentication callbacks

**Not addressed in Revision 1 — now specified.** `/go/[code]` sets the
cookie and redirects to `/` (or to the original requested path, if GasCap
ever puts campaign links deep into the app) with a standard 302, **before**
any auth flow runs. The cookie is `SameSite=Lax` (matching `gc_src`'s
existing convention) so it survives Google's OAuth redirect round-trip
(`accounts.google.com` → GasCap callback), which `SameSite=Strict` would
break. For the OTP flow, the cookie is read at the point the account row is
actually created (`lib/auth.ts`'s `isNew` branch), not at the point the
code-entry form is submitted, so a user who requests an OTP, closes the
tab, and returns later (cookie still valid) is still attributed correctly.

## 9. Unknown-source and expired-cookie behavior

**Explicit, not left implicit.** No cookie present at signup → `acqCampaign`
and `acqSource` stay `NULL`, which is the correct, honest "organic/unknown"
state — never defaulted to a placeholder string like `"direct"` or
`"unknown"` that would be indistinguishable from a real campaign code in a
future query. Cookie expiry: 90 days, matching `gc_src`'s existing
convention exactly (no new expiry policy to reason about). An expired
cookie is simply absent by the time of signup — same as "no cookie," no
special-cased behavior needed.

## 10. Separation of campaign attribution from discount/promotion codes

**A real, distinct concept Revision 1 conflated — now split.** `acqCampaign`
answers "how did this person find us" (marketing attribution). A redeemed
Stripe `allow_promotion_codes` code answers "what discount did they use"
(pricing/promo). These can co-occur (someone clicks a Meta ad with a promo
code in the landing copy) or occur independently (organic signup redeems a
promo code found elsewhere). Proposal: store the redeemed promo code in its
**own** column, `redeemedPromoCode String?` on `User` (or directly in
`AnalyticsEvent.metadata` on `purchase_completed`, which is simpler and
avoids a `User` schema change for a value that's only ever relevant at the
moment of purchase — **recommend the `AnalyticsEvent.metadata` placement**
as the lighter-weight option). Never written into `acqCampaign`.

## 11. Supported RevenueCat subscriber attribute and webhook behavior — VERIFICATION REQUIRED, NOT ASSUMED

**[VERIFIED FACT]** Grepped the entire codebase: **zero existing usage** of
any RevenueCat subscriber-attribute API (`setAttributes`, `$campaign`, or
any `Purchases.*` attribute call) — this is genuinely unbuilt, not a gap in
already-working code.

**[UNVERIFIED — must be confirmed against RevenueCat's current docs before
implementation, not assumed from Revision 1's casual mention of `$campaign`]:**
whether RevenueCat (a) supports a reserved `$campaign` subscriber attribute
at all in its current API version, (b) echoes that attribute back on the
webhook payload GasCap's `app/api/native/revenuecat/route.ts` already
parses, and (c) has any size/format constraint on attribute values beyond
the registered-code strings this proposal would send anyway (§6). **Revision
1 stated this as a plan without checking; Revision 2 flags it explicitly as
an open verification step — implementation should not proceed on this point
until RevenueCat's current API reference is checked directly.**

## 12. Native app-install attribution limitations — and the explicit comparison requested

**[VERIFIED FACT, restated from Revision 1, now foregrounded rather than
buried]:** A cookie, however well-designed, **cannot** attribute an app-store
install. The browser and the native app shell do not share storage; a Meta
ad click in mobile Safari that leads to an App Store/Play Store install and
then a native signup has **zero** continuity with the cookie set during the
ad click. This proposal's cookie mechanism only covers: (a) web-to-web
conversions, and (b) in-app signups that happen inside an *already-installed*
app where some other link got the user to open the app with the cookie
already present in that device's browser (rare, and not the Meta-ad-to-
install path specifically).

**Comparison of practical options, as requested:**

| Option | Cost | What it actually gives GasCap | Verified or assumed |
|---|---|---|---|
| **Do nothing beyond this proposal's cookie mechanism** | $0 | Web funnel attribution only. Native installs from ads remain unattributed. | This proposal's actual current scope |
| **RevenueCat's built-in ad-network integrations** (RevenueCat has documented integrations that can receive attribution data from Meta/Apple Search Ads/Google and expose it on subscriber records, since GasCap is *already* a RevenueCat customer) | Likely $0 extra (may already be included in the existing RevenueCat plan) — **[UNVERIFIED — needs a direct check of RevenueCat's current dashboard/plan tier, not assumed]** | If available on GasCap's plan, this could give campaign-level attribution for *purchases* (not necessarily raw installs) without adding a new SDK, since the RevenueCat SDK is already embedded | **[UNVERIFIED]** — the single most promising "low-cost, existing-platform" option, and the first thing to check before considering anything below |
| **Apple's SKAdNetwork / Apple Search Ads attribution** (built into iOS, no SDK needed for the basic postback mechanism) | $0 | Install- and some conversion-level attribution for Apple Search Ads and SKAdNetwork-registered ad networks (Meta supports SKAdNetwork) — privacy-safe, but coarse (aggregated, delayed, limited campaign granularity by Apple's design) | General platform capability — **[UNVERIFIED]** whether GasCap's app is currently registered for SKAdNetwork postbacks; this is an App Store Connect / native-build configuration question, not a code question |
| **Meta's own Conversions API / App Events, server-side** | $0 (Meta's own tooling) | Meta's ads platform already attributes *its own* campaigns reasonably well when the app is registered with Meta's SDK or App Events — would tell Meta-specific campaign performance without GasCap building its own pipeline, but doesn't feed GasCap's *own* database | Meta's documented capability — **[UNVERIFIED]** against GasCap's current native app registration state |
| **A dedicated MMP (AppsFlyer, Adjust, Branch)** | Real, recurring cost + a new native SDK | The most complete, GasCap-controlled, cross-network install attribution | Explicitly the "expensive SDK" option the brief asked to weigh against — **not recommended as a first step** given the current ~1 confirmed organic paid conversion (Phase 1/2 reconciliation) doesn't yet justify the cost |

**Recommendation:** check RevenueCat's existing ad-network integration
availability first (zero marginal cost, no new SDK, uses infrastructure
already embedded) before considering SKAdNetwork registration or an MMP.
Do not purchase or integrate a dedicated MMP at this stage — the paid-user
volume doesn't yet support the cost, and the web-funnel attribution this
proposal already covers will surface whether traffic-quality is even the
right lever to invest further in (per the Phase 1/2 reconciliation's
finding that real conversions are currently far too few to draw a
campaign-ROI conclusion either way).

## 13. Security and privacy implications

- Cookie carries only a pre-registered campaign code (§6) — never raw
  user-supplied text, never PII.
- `acqCampaign`/`acqSource`/`acqCapturedAt` are write-once (§4), nullable,
  and never read by any entitlement/auth decision — same security posture
  as Revision 1.
- The new `UtmCampaignCode` table (§6) is an **admin-managed allowlist**,
  not user-writable — codes are created by Don/admin, the same trust model
  `CampaignPlacement` already uses.
- `SameSite=Lax` (§8) is a deliberate, stated choice, not a default left
  unexamined — it's the minimum laxness needed for the OAuth redirect to
  survive, not broader than that.

## 14. Explicitly defined attribution cohort metrics

A campaign is only as useful as what it's compared against. Proposed,
concrete metric definitions for the eventual `--by-campaign` diagnostic
flag (not built in this phase, but defined now so the schema supports it):

- **Attributed signups**: `COUNT(*) FROM "User" WHERE "acqCampaign" = :code`
- **Attributed trials**: same population — every non-test signup already
  gets a trial, so this is the same count, restated for clarity rather
  than double-counted.
- **Attributed activation rate**: attributed signups meeting the existing
  `classifyActivation()` predicate (`conversionFunnelLib.ts`) — reuses the
  already-validated definition, no new one invented for campaigns.
- **Attributed trial→paid rate**: attributed signups with a
  `purchase_completed` event, same matured-cohort denominator rule as the
  Phase 1/2 reconciliation (exclude in-flight trials).
- **Cost-per-attributed-paid-user**: ad spend for that code ÷ attributed
  trial→paid count — the number that actually answers "did this placement
  pay for itself," which is the whole point of this proposal.

---

## 15. Proposed Files to Change (updated from Revision 1)

```
prisma/schema.prisma                       (+3 nullable User columns: acqCampaign, acqSource, acqCapturedAt;
                                             +1 new table: UtmCampaignCode {code, source, label, active})
scripts/ (additive ALTER TABLE + seed script for UtmCampaignCode rows)
app/go/[code]/route.ts                     (new — validates code against UtmCampaignCode, sets cookie, 302 redirect)
app/api/auth/register/route.ts             (password path — atomic write-once UPDATE, QR-precedence check)
lib/auth.ts                                (OTP + Google paths — same)
app/api/stripe/checkout/route.ts           (acqCampaign/acqSource in metadata; redeemed promo code in
                                             AnalyticsEvent.metadata on purchase_completed, NOT acqCampaign)
lib/analyticsEvents.ts or call sites        (acqCampaign in relevant event metadata)
__tests__/ (atomicity test, precedence test, allowlist-rejection test, redirect/SameSite test)
```

**Explicitly deferred, not in this phase:** `scripts/diagnostics/
conversion_funnel.ts`'s `--by-campaign` flag (§14 defines the metrics now
so the schema is ready, but building the flag is a follow-on); RevenueCat
`$campaign` attribute wiring (blocked on §11's verification step); any MMP
integration (§12).

## 16. Known Risks / Remaining Questions

- §11 (RevenueCat attribute support) and §12's RevenueCat-integration row
  are both genuinely unverified and gate part of this proposal's value for
  native purchases specifically — the web-funnel half of this proposal does
  not depend on either answer.
- The `UtmCampaignCode` table is a new admin-managed surface — small, but
  it's one more thing to keep in sync when a new campaign launches (same
  operational overhead `CampaignPlacement` already has today, so not a new
  category of overhead, just more of the existing one).

## 17. Claude's Assessment

**READY FOR ARCHITECTURE/SECURITY RE-REVIEW.** Every concern from the
Revision 1 disposition is addressed with a concrete mechanism in §4-§14.
The two genuinely open items (§11, §12's RevenueCat row) are flagged as
verification steps, not implementation blockers for the web-funnel portion.

## 18. Questions for ChatGPT

1. Is the QR-wins-over-UTM precedence rule (§5) the right default, or
   should the *most recent* touch win regardless of channel, given GHL
   campaign tags (§7, existing mechanism) are additive and could in
   principle carry multiple attribution signals without the `User`-level
   column needing a single winner?
2. Does storing the redeemed promo code in `AnalyticsEvent.metadata` (§10)
   rather than a dedicated `User` column create any reporting friction
   worth avoiding by making it a first-class column after all?
3. Given §12's finding that a dedicated MMP isn't justified yet, is there
   a middle-ground trigger (e.g., "revisit once attributed trial volume
   exceeds N") worth stating explicitly now rather than leaving "later" open-ended?

## 19. Requested Review Scope

Heaviest scrutiny: §4 (atomicity), §6 (the registered-code allowlist — this
is the mechanism everything else's safety depends on), and §12's comparison
table (since a wrong call here either wastes money on an MMP too early or
under-invests in attribution GasCap actually needs before any Meta
relaunch).
