// Partial rounds (10 to 17 holes), which GHIN sends as 18-hole scores. In-memory Postgres, no network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { drizzle } from 'drizzle-orm/pglite';
import { db, schema } from '../src/lib/db';
import { repairRosterRoundLengthEvents, syncGolfer } from '../src/lib/services/syncEngine';
import { GET as profileRoute } from '../src/app/api/roster/[ghin]/route';

/** Hole scores as GHIN sends them: unplayed holes are listed with a 0. */
const holes = (played: number, over: number) =>
  Array.from({ length: 18 }, (_, i) => ({
    hole_number: i + 1,
    par: 4,
    adjusted_gross_score: i < played ? 4 + (i < over ? 1 : 0) : 0,
    raw_score: i < played ? 4 + (i < over ? 1 : 0) : null,
    x_hole: i >= played,
  }));
const raw = (id: number, date: string, ags: number, played: number, extra: object = {}) => ({
  id, played_at: date, adjusted_gross_score: ags, net_score: ags - 9, number_of_holes: played === 9 ? 9 : 18,
  number_of_played_holes: played, course_rating: 71.8, slope_rating: 131, course_display_value: 'Elk Run',
  to_par_display_value: `${ags - 72}`, ...extra,
});

test('a partial round is never taken for 18 holes', async (t) => {
  process.env.GHIN_USERNAME = 'fixture';
  process.env.GHIN_PASSWORD = 'fixture';
  const pg = new PGlite({ extensions: { pgcrypto } });
  t.after(async () => { global.__db = undefined; await pg.close(); });
  const files = readdirSync('drizzle').filter((f) => f.endsWith('.sql')).sort();
  const at = files.findIndex((f) => f.startsWith('0012'));
  for (const f of files.slice(0, at)) await pg.exec(readFileSync('drizzle/' + f, 'utf8'));

  // As the live database stands: a 12-hole 56 with hole scores, a 14-hole 57 without, real 9s and 18s.
  await pg.exec(`insert into "Golfer"(id,"ghinNumber","firstName","lastName","fullName","handicapIndex","handicapIndexValue")
    values('g','123','Jim','Test','Jim Test','7.2',7.2)`);
  const stored = JSON.stringify(holes(12, 8).map((h) => ({ holeNumber: h.hole_number, par: 4, adjustedGrossScore: h.adjusted_gross_score, xHole: h.x_hole })));
  const old: [string, string, number, number, string | null][] = [
    ['1', '2026-04-01', 78, 18, null], ['2', '2026-04-02', 56, 18, stored], ['3', '2026-04-03', 57, 18, null], ['4', '2026-04-04', 40, 9, null],
  ];
  for (const [id, date, ags, n, detail] of old) {
    await pg.query(`insert into "Score"(id,"golferId","datePlayed","courseName",score,"adjustedGrossScore","netScore","courseRating","courseSlope","numberOfHoles","toParDisplay","holeDetails")
      values($1,'g',$2,'Elk Run',$3::int,$3::int,$3::int - 9,'71.8','131',$4,'-16',$5)`, [id, date, ags, n, detail]);
    for (const type of ['SCORE_POSTED', 'LOW_ROUND_ALERT']) {
      await pg.query(`insert into "FeedEvent"("golferId",type,headline,payload) values('g',$1,$2,$3)`,
        [type, type === 'SCORE_POSTED' ? `Jim Test shot a ${ags} (-16) at Elk Run` : `LOW ROUND ALERT: Jim Test fires a ${ags} at Elk Run`, JSON.stringify({ scoreId: id })]);
    }
  }
  await pg.exec(readFileSync('drizzle/' + files[at], 'utf8'));
  global.__db = drizzle(pg, { schema }) as unknown as typeof db;

  const rows = async (q: string) => (await pg.query<Record<string, unknown>>(q)).rows;
  const played = async () => Object.fromEntries((await rows('select id,"holesPlayed" h from "Score" order by id')).map((r) => [r.id, r.h]));
  const stories = async (type: string) => (await rows(`select headline from "FeedEvent" where type='${type}' order by headline`)).map((r) => r.headline);
  assert.deepEqual(await played(), { 1: null, 2: 12, 3: null, 4: 9 });

  await repairRosterRoundLengthEvents();
  assert.ok((await stories('SCORE_POSTED')).includes('Jim Test shot a 12-hole 56 (+8) at Elk Run'));
  assert.deepEqual(await stories('LOW_ROUND_ALERT'), [
    'LOW ROUND ALERT: Jim Test fires a 57 at Elk Run', // not known to be partial until GHIN says so
    'LOW ROUND ALERT: Jim Test fires a 78 at Elk Run',
    'LOW ROUND ALERT: Jim Test fires a 9-hole 40 at Elk Run',
  ]);

  let deepFetches = 0;
  const history = [raw(1, '2026-04-01', 78, 18), raw(2, '2026-04-02', 56, 12), raw(3, '2026-04-03', 57, 14), raw(4, '2026-04-04', 40, 9)];
  const recent = [
    raw(5, '2026-05-16', 45, 10, { hole_details: holes(10, 5) }),
    raw(6, '2026-05-17', 75, 18),
    // GHIN's fallback endpoint may omit the count: the hole scores still tell.
    raw(7, '2026-05-18', 70, 17, { number_of_played_holes: undefined, hole_details: holes(17, 2) }),
  ];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('/golfer_login.json')) return Response.json({ golfer_user_token: 'x' });
    if (url.includes('/golfers.json?')) return Response.json({ golfers: [{ ghin: '123', first_name: 'Jim', last_name: 'Test', hi_display: '7.2' }] });
    if (url.includes('limit=150')) { deepFetches++; return Response.json({ scores: [...recent, ...history] }); }
    if (url.includes('/scores.json?')) return Response.json({ scores: recent });
    return Response.json({ handicap_revisions: [] });
  });
  await syncGolfer('123');
  assert.deepEqual(await played(), { 1: 18, 2: 12, 3: 14, 4: 9, 5: 10, 6: 18, 7: 17 });

  const posted = await stories('SCORE_POSTED');
  assert.ok(posted.includes('Jim Test shot a 10-hole 45 (+5) at Elk Run'));
  assert.ok(posted.includes('Jim Test shot a 14-hole 57 at Elk Run'), 'no to-par without hole scores');
  assert.equal(posted.length, 7);
  // 75 beats the real best of 78; before, the 45 and 57 hid it.
  const alerts = ['LOW ROUND ALERT: Jim Test fires a 75 at Elk Run', 'LOW ROUND ALERT: Jim Test fires a 78 at Elk Run', 'LOW ROUND ALERT: Jim Test fires a 9-hole 40 at Elk Run'];
  assert.deepEqual(await stories('LOW_ROUND_ALERT'), alerts);

  await syncGolfer('123');
  assert.equal(deepFetches, 1, 'asks for the history once');
  assert.deepEqual(await stories('LOW_ROUND_ALERT'), alerts);
  assert.equal((await stories('SCORE_POSTED')).length, 7);

  const { profile } = await (await profileRoute(new Request('http://x'), { params: Promise.resolve({ ghin: '123' }) })).json();
  assert.deepEqual(profile.stats.rounds, { total: 7, eighteenHole: 2, nineHole: 1, partial: 4 });
  assert.deepEqual(profile.stats.lowest, { adjustedGross18: 75, adjustedGross9: 40, net18: 66 });
  assert.equal(profile.stats.averages.adjustedGross18, 76.5);
  assert.equal(profile.stats.bestVsRating.adjustedGross, 75);
  assert.equal(profile.courseBreakdown[0].bestAdjustedGross, 75);
  const partial = profile.recentScores.find((s: { id: string }) => s.id === '5');
  assert.deepEqual([partial.holesPlayed, partial.toParDisplay, partial.vsRating, partial.netScore], [10, '+5', null, null]);
});
