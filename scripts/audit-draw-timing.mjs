/**
 * scripts/audit-draw-timing.mjs — READS ONLY. Never writes.
 *
 * Monthly drawing timing audit (2026-10-05, authorized by Don). Inside
 * BEGIN TRANSACTION READ ONLY … ROLLBACK. Aggregates only — no names,
 * emails, ids or winner identity are selected or printed.
 *
 * Usage (repo root, DATABASE_URL in .env.local):
 *   node --input-type=module < scripts/audit-draw-timing.mjs
 * AMOE counts come from the Postgres MIRROR (best-effort dual-write); the
 * authoritative AMOE store is data/amoe-entries.json on the Railway volume,
 * which this script cannot read.
 */
import fs from 'fs'; import pg from 'pg';
for (const l of fs.readFileSync(process.cwd() + '/.env.local','utf8').split('\n')) { const m=/^([A-Z_]+)=(.+)$/.exec(l.trim()); if (m && !process.env[m[1]]) process.env[m[1]]=m[2].replace(/^["']|["']$/g,''); }
const c=new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
await c.query('BEGIN TRANSACTION READ ONLY');
const q = async (s, p=[]) => (await c.query(s, p)).rows;
const out = { readOnly: (await q('SHOW transaction_read_only'))[0].transaction_read_only };
out.draws = await q(`SELECT month, "drawnAt", "entryCount" AS winner_entries, "totalEntries" AS total_entries FROM "GiveawayDraw" ORDER BY "drawnAt"`);
// Published cutoff: 11:59:59 PM ET on the last day. Aug/Sep are EDT (UTC-4) → 03:59:59Z next day.
const W = [
  { month: '2026-08', drawnAt: '2026-08-31T01:39:41.172Z', etCutoffUtc: '2026-09-01T03:59:59.999Z', next: '2026-09' },
  { month: '2026-09', drawnAt: '2026-09-30T02:26:57.227Z', etCutoffUtc: '2026-10-01T03:59:59.999Z', next: '2026-10' },
];
out.amoeMirror = { totalsByMonth: await q(`SELECT month, COUNT(*)::int AS n FROM "AmoeEntry" GROUP BY 1 ORDER BY 1`), windows: [] };
for (const w of W) {
  const excluded = (await q(`SELECT COUNT(*)::int AS n FROM "AmoeEntry" WHERE month = $1 AND "submittedAt" > $2`, [w.month, w.drawnAt]))[0].n;
  const misattributed = (await q(`SELECT COUNT(*)::int AS n FROM "AmoeEntry" WHERE month = $1 AND "submittedAt" <= $2`, [w.next, w.etCutoffUtc]))[0].n;
  out.amoeMirror.windows.push({ month: w.month, drawnAt: w.drawnAt, publishedCutoffUtc: w.etCutoffUtc,
    taggedThisMonth_submittedAfterDraw_neverDrawn: excluded,
    submittedBeforeEtCutoff_butTaggedNextMonth: misattributed });
}
// Activity dates in the late window (date keys are UTC by default, or a client-local date when supplied).
const pool = `NOT "isTestAccount" AND plan IN ('pro','fleet') AND "emailVerified"`;
out.activity = [];
for (const [month, lastDay, nextFirst] of [['2026-08','2026-08-31','2026-09-01'], ['2026-09','2026-09-30','2026-10-01']]) {
  out.activity.push({ month,
    poolNow_withLastDayKey: (await q(`SELECT COUNT(*)::int AS n FROM "User" WHERE ${pool} AND $1 = ANY("activeDays")`, [lastDay]))[0].n,
    poolNow_withNextFirstDayKey: (await q(`SELECT COUNT(*)::int AS n FROM "User" WHERE ${pool} AND $1 = ANY("activeDays")`, [nextFirst]))[0].n,
    poolNow_activeInMonth: (await q(`SELECT COUNT(*)::int AS n FROM "User" WHERE ${pool} AND EXISTS (SELECT 1 FROM unnest("activeDays") d WHERE d LIKE $1)`, [month + '-%']))[0].n,
  });
}
out.poolNowSize = (await q(`SELECT COUNT(*)::int AS n FROM "User" WHERE ${pool}`))[0].n;
await c.query('ROLLBACK'); await c.end();
console.log(JSON.stringify(out, null, 1));
