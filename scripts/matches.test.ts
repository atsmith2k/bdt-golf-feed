// Ryder Cup scoring and who may post what, on an in-memory Postgres.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { drizzle } from 'drizzle-orm/pglite';
import { db, golfers, schema, scores } from '../src/lib/db';
import {
  createMatch,
  createMatchSchema,
  deleteMatch,
  getCupState,
  getRecentRounds,
  saveSeasonSetup,
  setTeamMember,
  updateMatch,
} from '../src/lib/services/cup';
import { buildWeeklyRecap, tourDate } from '../src/lib/services/cupRecap';
import { cupStandings } from '../src/lib/cupStandings';
import { formatNet, isCaptainsMatch } from '../src/types/cup';

test('results, points and permissions', async (t) => {
  delete process.env.DATABASE_URL;
  const pg = new PGlite({ extensions: { pgcrypto } });
  t.after(async () => { global.__db = undefined; await pg.close(); });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    await pg.exec(readFileSync('drizzle/' + f, 'utf8'));
  }
  global.__db = drizzle(pg, { schema }) as unknown as typeof db;
  const ids = (
    await db.insert(golfers).values(
      ['Ann', 'Bob', 'Cal', 'Dee', 'Eve', 'Fay'].map((n, i) => ({
        firstName: n, lastName: n, fullName: n, handicapIndex: `${i}.0`, handicapIndexValue: i,
      })),
    ).returning({ id: golfers.id })
  ).map((r) => r.id);
  const [ann, bob, cal, dee, eve, fay] = ids;
  await saveSeasonSetup({
    name: 'Cup',
    teams: [
      { name: 'Reds', color: '#D41F2F', captainIds: [ann] },
      { name: 'Blues', color: '#2F7FD4', captainIds: [dee] },
    ],
  });
  const [red, blue] = (await getCupState()).teams.map((x) => x.id);
  for (const id of [bob, cal]) await setTeamMember(id, red);
  for (const id of [eve, fay]) await setTeamMember(id, blue);

  const captain = { golferId: ann, anyMatch: true };
  const player = (golferId: string) => ({ golferId, anyMatch: false });
  const match = (reds: string[], blues: string[], result: string | null, more: object = {}) =>
    createMatchSchema.parse({
      format: 'Best Ball',
      playDate: '2027-04-10',
      players: [...reds.map((golferId) => ({ golferId, teamId: red })), ...blues.map((golferId) => ({ golferId, teamId: blue }))],
      result,
      ...more,
    });
  const teamPoints = async () => (await getCupState()).teams.map((x) => x.points);
  const net = async (id: string) =>
    (await getCupState()).teams.flatMap((x) => x.members).find((m) => m.golferId === id)!.record.net;

  // A player posts their own match; each partner gets the full point, the losers lose it.
  const first = await createMatch(match([bob, cal], [eve, fay], red), player(bob));
  assert.deepEqual(await teamPoints(), [1, 0]);
  assert.deepEqual([await net(bob), await net(cal), await net(eve)], [1, 1, -1]);

  // A tie pays nobody.
  await createMatch(match([bob], [eve], 'HALVED', { format: 'Singles' }), player(eve));
  assert.deepEqual(await teamPoints(), [1, 0]);
  assert.equal(await net(eve), -1);

  // A Key Match is 3 each way, and a player cannot name their own price.
  await createMatch(match([cal], [fay], blue, { keyMatch: true, points: 50 }), player(fay));
  assert.deepEqual(await teamPoints(), [1, 3]);
  assert.deepEqual([await net(cal), await net(fay)], [-2, 2]);
  await createMatch(match([ann], [dee], red, { keyMatch: true }), captain);
  await createMatch(match([ann], [eve], red, { points: 2 }), captain);
  assert.deepEqual(await teamPoints(), [6, 3]);
  const state = await getCupState();
  const keys = state.matches.filter((m) => m.keyMatch);
  assert.deepEqual(keys.map((m) => isCaptainsMatch(m, state.teams)).sort(), [false, true]);

  // Ann +5; Fay +2; Bob +1; Cal -2; Dee and Eve -3: level on points and wins, so they share a rank.
  const table = cupStandings(state);
  assert.deepEqual(table.map((r) => [r.rank, r.member.fullName, r.member.record.net]), [
    [1, 'Ann', 5], [2, 'Fay', 2], [3, 'Bob', 1], [4, 'Cal', -2], [5, 'Dee', -3], [5, 'Eve', -3],
  ]);
  assert.deepEqual(table.filter((r) => !r.keyResults.length).map((r) => r.member.fullName), ['Bob', 'Eve']);

  // Players: only matches they were in, always with a result.
  await assert.rejects(createMatch(match([cal], [fay], red), player(bob)), /matches you played in/);
  await assert.rejects(createMatch(match([bob], [fay], null), player(bob)), /Pick who won/);

  // Both players posting the same match is caught, whoever is listed first; a rematch is allowed.
  await assert.rejects(createMatch(match([cal, bob], [fay, eve], red), player(eve)), { code: 'ALREADY_POSTED' });
  const second = await createMatch(match([cal, bob], [fay, eve], blue, { allowRepeat: true }), player(eve));
  await createMatch(match([cal, bob], [fay, eve], null), captain);

  // Corrections: the one who posted it, or a captain. Worth stays as arranged. Only captains delete.
  await assert.rejects(updateMatch(second, { result: red }, player(bob)), /Someone else posted/);
  await updateMatch(second, { result: 'HALVED', points: 9, keyMatch: true }, player(eve));
  const fixed = (await getCupState()).matches.find((m) => m.id === second)!;
  assert.deepEqual([fixed.points, fixed.keyMatch, fixed.winnerTeamId], [1, false, null]);
  await assert.rejects(updateMatch(second, { result: null }, player(eve)), /Pick who won/);
  await assert.rejects(updateMatch(second, { players: match([cal], [fay], red).players }, player(eve)), /matches you played in/);
  await assert.rejects(deleteMatch(second, player(eve)), /Ask a captain/);
  await updateMatch(first, { result: blue }, captain);
  assert.deepEqual(await teamPoints(), [5, 4]);
  await updateMatch(first, { result: red }, captain);

  // A player can post the result of a match a captain arranged, at the captain's price.
  const arranged = await createMatch(match([bob], [fay], null, { points: 2, playDate: '2027-04-11' }), captain);
  await updateMatch(arranged, { result: red, points: 1 }, player(fay));
  assert.deepEqual(await teamPoints(), [8, 3]);
  await deleteMatch(arranged, captain);

  const stories = (await pg.query<{ headline: string; details: string }>(
    `select headline, details from "FeedEvent" where type='CUP_RESULT'`)).rows;
  assert.ok(stories.some((s) => s.headline === 'Ryder Cup: Bob and Eve tie in Singles' && s.details.startsWith('No points')));
  assert.ok(stories.some((s) => s.headline.endsWith('in Best Ball Key Match') && s.details.startsWith('3 points to')));

  const recap = buildWeeklyRecap(await getCupState(), tourDate());
  assert.match(recap!.details, /Player of the week: Ann \(\+5\)/);
  assert.match(recap!.text, /tied/);
  assert.deepEqual([3, -1, 0].map(formatNet), ['+3', '−1', '0']);

  // Date and course suggestions come from recent GHIN rounds of the season's players.
  const day = (ago: number) => new Date(Date.now() - ago * 864e5).toISOString().slice(0, 10);
  await db.insert(scores).values(
    ([[bob, day(1), 'Elk Run'], [eve, day(1), 'Elk Run'], [cal, day(40), 'Old'], [fay, day(2), 'Unknown Course']] as const).map(
      ([golferId, datePlayed, courseName], i) => ({ id: `s${i}`, golferId, datePlayed, courseName, score: 80, adjustedGrossScore: 80, netScore: 80 }),
    ),
  );
  const rounds = await getRecentRounds();
  assert.equal(rounds.length, 1);
  assert.deepEqual([rounds[0].courseName, rounds[0].golferIds.length], ['Elk Run', 2]);
});
