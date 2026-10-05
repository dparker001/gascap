/**
 * scripts/audit-phone-bonus-cohorts.mjs — READS ONLY. Never writes.
 *
 * Phone-verification bonus cohort audit (2026-10-05, authorized by Don).
 * Runs inside BEGIN TRANSACTION READ ONLY … ROLLBACK and selects NO ids,
 * emails, names or phone numbers — only a has-phone boolean and
 * non-identifying state; every output is an aggregate.
 *
 * Usage (from the repo root, with DATABASE_URL in .env.local):
 *   node --input-type=module < scripts/audit-phone-bonus-cohorts.mjs
 * See docs/reviews/2026-10-05-phone-verification-bonus-audit.md.
 */
import fs from 'fs'; import pg from 'pg';
for (const l of fs.readFileSync(process.cwd() + '/.env.local','utf8').split('\n')) { const m=/^([A-Z_]+)=(.+)$/.exec(l.trim()); if (m && !process.env[m[1]]) process.env[m[1]]=m[2].replace(/^["']|["']$/g,''); }
const c=new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
await c.query('BEGIN TRANSACTION READ ONLY');
const ro=(await c.query('SHOW transaction_read_only')).rows[0].transaction_read_only;
const draws=(await c.query(`SELECT month, "drawnAt" FROM "GiveawayDraw" ORDER BY "drawnAt"`)).rows;
const users=(await c.query(`SELECT (phone IS NOT NULL) AS has_phone, "smsOptIn" AS sms, "smsOptInDate" AS sms_date,
  "phoneVerifiedAt" AS pva, "phoneBonusEntries" AS pbe, "isTestAccount" AS test, plan, "emailVerified" AS ev, "createdAt" AS created
  FROM "User"`)).rows;
await c.query('ROLLBACK'); await c.end();

const stampCounts = {}; for (const u of users) if (u.pva) stampCounts[u.pva] = (stampCounts[u.pva]||0)+1;
const shared = Object.entries(stampCounts).filter(([,n])=>n>3).sort((a,b)=>b[1]-a[1]);
const backfill = shared[0]?.[0] ?? null;
const lastReset = draws.length ? draws[draws.length-1].drawnAt : null;
const pool = (u) => !u.test && ['pro','fleet'].includes(u.plan) && u.ev;
const agg = (f) => { const r = users.filter(f); return { n: r.length, test: r.filter(u=>u.test).length, drawEligiblePool: r.filter(pool).length }; };
const otp = (u) => u.pva && u.pva !== backfill;
const flagged = (u) => u.pva && u.pbe === 0 && !u.test;
const dist = {}; for (const u of users) dist[u.pbe] = (dist[u.pbe]||0)+1;
const otpStamps = users.filter(otp).map(u=>u.pva).sort();
const out = {
  readOnly: ro, draws, lastResetAfterDraw: lastReset, backfillStamp: backfill, sharedStamps: shared,
  totals: { users: users.length, phoneOnFile: users.filter(u=>u.has_phone).length, phoneVerifiedAtSet: users.filter(u=>u.pva).length,
            smsOptIn: users.filter(u=>u.sms).length, testAccounts: users.filter(u=>u.test).length },
  phoneBonusEntriesValues: dist,
  otpStampRange: { earliest: otpStamps[0] ?? null, latest: otpStamps[otpStamps.length-1] ?? null },
  cohorts: {
    '1_verified_before_last_reset':  agg(u => u.pva && lastReset && u.pva < lastReset),
    '2_verified_after_last_reset':   agg(u => u.pva && lastReset && u.pva >= lastReset),
    '3_bonus_25':                    agg(u => u.pbe === 25),
    '4_bonus_0':                     agg(u => u.pbe === 0),
    '5_phone_on_file_never_verified':agg(u => u.has_phone && !u.pva),
    '6a_verified_via_backfill_stamp':agg(u => u.pva && u.pva === backfill),
    '6b_verified_via_real_otp_stamp':agg(otp),
    '7_bonus_without_verification':  agg(u => u.pbe > 0 && !u.pva),
    '8_test_accounts_verified':      agg(u => u.test && u.pva),
    FLAGGED_total:                   agg(flagged),
    FLAGGED_backfill_stamp:          agg(u => flagged(u) && u.pva === backfill),
    FLAGGED_otp_before_last_reset:   agg(u => flagged(u) && otp(u) && lastReset && u.pva < lastReset),
    STRONG_otp_after_last_reset_bonus0: agg(u => flagged(u) && otp(u) && lastReset && u.pva >= lastReset),
    otp_after_last_reset_bonus25:    agg(u => otp(u) && lastReset && u.pva >= lastReset && u.pbe === 25),
    otp_between_aug17_fix_and_last_reset: agg(u => otp(u) && u.pva >= '2026-08-17T18:23:42' && lastReset && u.pva < lastReset),
  },
};
console.log(JSON.stringify(out, null, 1));
