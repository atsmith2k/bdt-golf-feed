// The regular season's cutoff, the head start and who wins the cup.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cupScore, headStart } from '../src/lib/cupScore';
import { formatTeeTime, nextTeeTime, plannedSessions, planWarnings } from '../src/lib/finalDay';
import { createMatch, createMatchSchema, deleteMatch, getCupState, updateMatch } from '../src/lib/services/cup';
import { runFinalAction, setOneSession } from '../src/lib/services/cupFinal';
import { buildWeeklyRecap, tourDate } from '../src/lib/services/cupRecap';
import { openTestDb, seedSeason } from './testDb';

test('head start and winner', () => {
  assert.deepEqual([[36, 24], [35, 24], [10, 12], [5, 5]].map((s) => headStart(s as [number, number])), [[4, 0], [3, 0], [0, 0], [0, 0]]);
  // [stage, points, winner]; winner undefined = still to play, null = tied
  type Row = ['SEASON' | 'FINAL', number, ('a' | 'b' | null)?];
  const score = (rows: Row[], playoffWinnerTeamId: string | null = null) => {
    const s = cupScore({
      teamIds: ['a', 'b'], finalStarted: true, playoffWinnerTeamId,
      matches: rows.map((r) => ({ stage: r[0], points: r[1], status: r.length === 3 ? 'FINAL' : 'SCHEDULED', winnerTeamId: r[2] ?? null })),
    });
    return [s.total.join('-'), s.winner, s.playoff];
  };
  const lead6: Row = ['SEASON', 6, 'a'];
  assert.deepEqual(score([lead6, ['FINAL', 1]]), ['2-0', null, false], 'nothing is won before a ball is hit');
  assert.deepEqual(score([lead6, ['FINAL', 3, 'b'], ['FINAL', 1]]), ['2-3', null, false]);
  assert.deepEqual(score([lead6, ['FINAL', 3, 'b'], ['FINAL', 1, 'a']]), ['3-3', 0, false], 'level goes to the season leader');
  assert.deepEqual(score([lead6, ['FINAL', 3, 'b'], ['FINAL', 1, 'b']]), ['2-4', 1, false]);
  assert.deepEqual(score([lead6, ['FINAL', 1, 'a'], ['FINAL', 3]]), ['3-0', 0, false], 'they can only be caught level');
  assert.deepEqual(score([['SEASON', 1, 'a'], ['FINAL', 1, 'b'], ['FINAL', 1]]), ['0-1', null, false], 'a small lead still breaks a tie');
  const level: Row[] = [['FINAL', 1, 'a'], ['FINAL', 1, 'b']];
  assert.deepEqual(score(level), ['1-1', null, true]);
  assert.deepEqual(score(level, 'b'), ['1-1', 1, true]);
  assert.deepEqual(score([['FINAL', 1, 'a'], ['FINAL', 1]], 'b'), ['1-0', null, false], 'a playoff result only counts when one was needed');
});

test('closing the season and playing the final day', async (t) => {
  const { pg, close } = await openTestDb();
  t.after(close);
  const { ids, red, blue } = await seedSeason(['Ann', 'Bob', 'Cal', 'Dee', 'Eve', 'Fay']);
  const [ann, bob, cal, dee, eve, fay] = ids;
  const captain = { golferId: ann, anyMatch: true };
  const player = (golferId: string) => ({ golferId, anyMatch: false });
  const match = (reds: string[], blues: string[], result: string | null, more: object = {}) =>
    createMatchSchema.parse({
      format: 'Shamble', playDate: '2027-09-01', result,
      players: [...reds.map((golferId) => ({ golferId, teamId: red })), ...blues.map((golferId) => ({ golferId, teamId: blue }))],
      ...more,
    });
  const state = () => getCupState();
  const points = async () => (await state()).teams.map((x) => x.points);

  const regular = await createMatch(match([ann], [fay], red, { keyMatch: true }), captain);
  await createMatch(match([bob], [eve], red, { keyMatch: true }), captain);
  await createMatch(match([cal], [dee], red), player(cal));
  assert.deepEqual(await points(), [7, 0]);
  assert.match(buildWeeklyRecap(await state(), tourDate())!.text, /Reds would start the final day 2 up/);

  await assert.rejects(runFinalAction({ action: 'dates', seasonEndsOn: '2027-10-03', finalDate: '2027-10-01' }), /after the regular season/);
  await runFinalAction({ action: 'dates', seasonEndsOn: '2027-10-01', finalDate: '2027-10-09' });
  await assert.rejects(createMatch(match([cal], [dee], blue, { playDate: '2027-10-02' }), captain), /ended on 2027-10-01/);
  // Posted late, but played in time.
  await createMatch(match([cal], [dee], blue, { playDate: '2027-10-01' }), player(dee));

  // Plan it: captains only, and no results until it starts.
  await assert.rejects(runFinalAction({ action: 'start' }), /Plan the final day/);
  const plan = (reds: string[], blues: string[], teeTime: string, more: object = {}) =>
    match(reds, blues, null, { stage: 'FINAL', sessionName: 'Morning', teeTime, playDate: '2027-10-09', ...more });
  await assert.rejects(createMatch({ ...plan([bob], [eve], '08:50'), result: red }, player(bob)), /not started/);
  await assert.rejects(createMatch({ ...plan([bob], [eve], '08:50'), result: red }, captain), /not started/);
  const second = await createMatch(plan([bob, cal], [eve], '09:00', { keyMatch: true }), captain);
  const first = await createMatch(plan([ann], [fay], '08:50'), captain);
  const third = await createMatch(plan([bob], [dee], '13:20', { sessionName: 'Afternoon' }), captain);
  await setOneSession(bob, true);
  const sheet = plannedSessions(await state());
  assert.deepEqual(sheet.map((s) => [s.name, s.points, s.matches.map((m) => m.id)]), [['Morning', 4, [first, second]], ['Afternoon', 1, [third]]]);
  const warnings = planWarnings(await state(), new Set([fay]));
  assert.equal(warnings.length, 3);
  assert.match(warnings.join(), /uneven sides, 2 against 1/);
  assert.match(warnings.join(), /Bob is playing 18 only but is in 2 sessions/);
  assert.match(warnings.join(), /Fay said they can't make that day/);
  assert.deepEqual([nextTeeTime('08:50'), nextTeeTime('12:55'), formatTeeTime('13:20'), formatTeeTime('08:50')], ['09:00', '13:05', '1:20 PM', '8:50 AM']);
  assert.deepEqual(await points(), [7, 1], 'the plan changes nothing yet');

  // Start: 7-1 is a 6-point lead, so 2 up. The regular season is then shut, for everyone.
  await runFinalAction({ action: 'start' });
  assert.deepEqual(await points(), [2, 0]);
  await assert.rejects(createMatch(match([cal], [dee], red), captain), /regular season is closed/);
  await assert.rejects(updateMatch(regular, { result: blue }, captain), /regular season is closed/);
  await assert.rejects(deleteMatch(regular, captain), /regular season is closed/);
  await assert.rejects(createMatch({ ...plan([bob], [eve], '14:00'), result: red }, player(bob)), /Captains plan/);

  await updateMatch(second, { result: blue }, player(eve));
  assert.deepEqual(await points(), [2, 3]);
  assert.equal((await state()).score!.winner, null);
  await updateMatch(first, { result: red }, player(ann));
  await updateMatch(third, { result: 'HALVED' }, player(dee));
  // 3-3, and the Reds led the season.
  const end = await state();
  assert.deepEqual([end.score!.total, end.score!.winner, end.score!.playoff], [[3, 3], 0, false]);
  const stories = (await pg.query<{ headline: string; details: string; importance: string }>(
    `select headline, details, importance from "FeedEvent" where type='CUP_RESULT' order by "createdAt"`)).rows;
  const clinch = stories.filter((s) => s.importance === 'CRITICAL');
  assert.equal(clinch.length, 1);
  assert.match(clinch[0].headline, /Bob and Dee tie in Shamble/);
  assert.match(clinch[0].details, /Reds win the cup! • No points • Reds 3 – 3 Blues/);
  assert.match(stories[0].details, /Reds 3 – 0 Blues/, 'season stories keep the season score');
  assert.match(buildWeeklyRecap(end, tourDate())!.text, /Reds have won the cup/);

  await runFinalAction({ action: 'reopen' });
  assert.deepEqual(await points(), [7, 1]);
});
