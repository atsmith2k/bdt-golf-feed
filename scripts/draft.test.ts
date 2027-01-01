// The live draft against an in-memory Postgres (PGlite): order, seats, rehearsals, undo.
import assert from 'node:assert/strict';
import { beforeEach, afterEach, test } from 'node:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { drizzle } from 'drizzle-orm/pglite';
import { cupTeamMembers, db, golfers, schema } from '../src/lib/db';
import { teamOnTheClock } from '../src/lib/draftOrder';
import { DRAFT_SOUNDS, soundForPick } from '../src/lib/draftSounds';
import { getCupState, saveSeasonSetup, setGolferAccess, setTeamMember, updateTeamIdentity } from '../src/lib/services/cup';
import {
  getAdminDraft,
  getCaptainDraft,
  getDraft,
  runCaptainAction,
  runDraftAction,
} from '../src/lib/services/draft';

const PHONE = 'phone-one-0123456789';
const OTHER_PHONE = 'phone-two-0123456789';
let pg: PGlite;
let ids: string[];
let teams: string[];

const setup = (captains: [string[], string[]]) => ({
  name: '2027 Cup',
  teams: [
    { name: 'Reds', color: '#D41F2F', captainIds: captains[0] },
    { name: 'Blues', color: '#2F7FD4', captainIds: captains[1] },
  ] as [{ name: string; color: string; captainIds: string[] }, { name: string; color: string; captainIds: string[] }],
});

beforeEach(async () => {
  delete process.env.DATABASE_URL;
  pg = new PGlite({ extensions: { pgcrypto } });
  for (const file of readdirSync('drizzle').filter((f) => f.endsWith('.sql')).sort()) {
    await pg.exec(readFileSync('drizzle/' + file, 'utf8'));
  }
  global.__db = drizzle(pg, { schema }) as unknown as typeof db;
  global.__draftRuntime = undefined;
  // Four captains, six to draft (one without a handicap), one deactivated.
  const rows = await db
    .insert(golfers)
    .values(
      Array.from({ length: 11 }, (_, i) => ({
        firstName: 'G',
        lastName: String(i),
        fullName: `G ${i}`,
        handicapIndex: i === 4 ? 'NH' : `${i}.0`,
        handicapIndexValue: i === 4 ? 0 : i,
        active: i !== 10,
      })),
    )
    .returning({ id: golfers.id });
  ids = rows.map((r) => r.id);
  await saveSeasonSetup(setup([[ids[0], ids[1]], [ids[2], ids[3]]]));
  teams = (await getCupState()).teams.map((t) => t.id);
});
afterEach(async () => {
  global.__db = undefined;
  await pg.close();
});

async function open(mode: 'REAL' | 'TEST', order: 'SNAKE' | 'ALTERNATE' = 'SNAKE', secondsPerPick: number | null = 60) {
  await runDraftAction({ action: 'create', mode, firstTeamId: teams[1], order, secondsPerPick });
  const { draft, seats } = await getAdminDraft();
  const token = (team: number) => seats.find((s) => s.teamId === teams[team])!.token;
  return { id: draft!.id, token };
}
const state = async () => (await getDraft()).draft!;
const drafted = async () => (await db.select().from(cupTeamMembers)).filter((m) => m.draftPick !== null);

test('order of picks', () => {
  const run = (order: 'SNAKE' | 'ALTERNATE', first: number) =>
    [1, 2, 3, 4, 5, 6].map((n) => teamOnTheClock(n, { first, order })).join('');
  assert.equal(run('SNAKE', 0), '011001');
  assert.equal(run('SNAKE', 1), '100110');
  assert.equal(run('ALTERNATE', 1), '101010');
});

test('a sound for every pick', () => {
  const all = Array.from({ length: 22 }, (_, i) => soundForPick(i + 1, 21 - i));
  assert.deepEqual([all[0], all[1], all[20], all[21]], ['holy-shit', 'fah', 'snoring', 'damn']);
  assert.equal(new Set(all).size, 22, 'no repeats in a 22-pick draft');
  // A bigger or smaller draft still ends the same way.
  for (const n of [1, 2, 3, 30]) {
    const picks = Array.from({ length: n }, (_, i) => soundForPick(i + 1, n - 1 - i));
    assert.ok(picks.every((s) => DRAFT_SOUNDS.includes(s)));
    assert.equal(picks.at(-1), 'damn');
  }
  for (const name of DRAFT_SOUNDS) assert.ok(existsSync(`public/draft-sounds/${name}.mp3`), name);
});

test('a real draft from two phones, start to finish', async () => {
  const { id: draftId, token } = await open('REAL');
  const red = { token: token(0), device: OTHER_PHONE };
  const blue = { token: token(1), device: PHONE };
  const pick = (key: typeof red, pickNo: number, golferId: string) =>
    runCaptainAction(key, { action: 'pick', pickNo, golferId });

  assert.ok(!JSON.stringify(await getDraft()).includes(token(0)), 'links stay private');
  assert.deepEqual((await state()).pool.map((g) => g.fullName), ['G 5', 'G 6', 'G 7', 'G 8', 'G 9', 'G 4']);

  await assert.rejects(getCaptainDraft({ token: 'nope', device: PHONE }), /no longer works/);
  assert.equal((await getCaptainDraft(blue)).seat, 'NONE');
  await assert.rejects(pick(blue, 1, ids[5]), /Another device/);
  await runCaptainAction(blue, { action: 'join', takeOver: false });
  await runCaptainAction(red, { action: 'join', takeOver: false });
  assert.equal((await getCaptainDraft(blue)).seat, 'THIS');
  assert.deepEqual((await state()).teams.map((t) => t.connected), [true, true]);

  await assert.rejects(pick(blue, 1, ids[5]), /not started/);
  await runDraftAction({ action: 'start', draftId });
  await assert.rejects(pick(red, 1, ids[5]), /not your pick/);
  await assert.rejects(pick(blue, 1, ids[0]), /not available/, 'captains are not in the pool');
  await assert.rejects(pick(blue, 1, ids[10]), /not available/, 'nor the deactivated');

  // Two taps at once: one pick.
  const both = await Promise.allSettled([pick(blue, 1, ids[5]), pick(blue, 1, ids[6])]);
  assert.deepEqual(both.map((r) => r.status), ['fulfilled', 'rejected']);
  await pick(blue, 1, ids[5]); // a retry of the same pick is fine
  assert.equal((await state()).picks.length, 1);

  await assert.rejects(pick(blue, 2, ids[6]), /not your pick/);
  await assert.rejects(pick(red, 2, ids[5]), /not available/);
  await pick(red, 2, ids[6]);
  await pick(red, 3, ids[7]); // snake: two in a row

  // Nothing else may move players while it runs; names may change.
  await assert.rejects(setTeamMember(ids[8], teams[0]), /live draft is running/);
  await assert.rejects(saveSeasonSetup(setup([[ids[0]], [ids[2], ids[3]]])), /live draft is running/);
  await updateTeamIdentity(teams[0], { name: 'Crimson' });

  await runDraftAction({ action: 'pause', draftId });
  await assert.rejects(pick(blue, 4, ids[8]), /paused/);
  assert.ok((await state()).stoppedRemainingMs! > 50_000);
  await runDraftAction({ action: 'resume', draftId });

  await runDraftAction({ action: 'undo', draftId, pickNo: 3 });
  await assert.rejects(runDraftAction({ action: 'undo', draftId, pickNo: 3 }), /latest pick/);
  assert.equal((await drafted()).length, 2);
  await runDraftAction({ action: 'pick', draftId, pickNo: 3, golferId: ids[4] }); // admin, for red

  // The co-captain takes over from a dead phone, and the old one is out.
  const spare = { token: token(1), device: 'phone-three-0123456789' };
  await assert.rejects(runCaptainAction(spare, { action: 'join', takeOver: false }), /already picking/);
  await runCaptainAction(spare, { action: 'join', takeOver: true });
  assert.equal((await getCaptainDraft(blue)).seat, 'OTHER');
  await assert.rejects(pick(blue, 4, ids[7]), /Another device/);
  await pick(spare, 4, ids[7]);
  await pick(spare, 5, ids[8]);
  await assert.rejects(runDraftAction({ action: 'randomPick', draftId, pickNo: 6 }), /rehearsals/);
  await pick(red, 6, ids[9]);

  const done = await state();
  assert.equal(done.status, 'COMPLETE');
  assert.equal(done.upcoming.length, 0);
  const cup = await getCupState();
  assert.deepEqual(cup.teams.map((t) => t.members.length), [5, 5]);
  assert.deepEqual(
    (await drafted()).map((m) => [m.draftPick, teams.indexOf(m.teamId)]).sort(),
    [[1, 1], [2, 0], [3, 0], [4, 1], [5, 1], [6, 0]],
  );

  await runDraftAction({ action: 'undo', draftId, pickNo: 6 });
  assert.equal((await state()).status, 'LIVE');
  await pick(red, 6, ids[9]);
  await runDraftAction({ action: 'close', draftId });
  assert.equal((await getDraft()).draft, null);
  assert.equal((await drafted()).length, 6);
  await assert.rejects(getCaptainDraft(red), /no longer works/);
  await assert.rejects(open('REAL'), /already been drafted/);
});

test('a rehearsal never touches the teams', async () => {
  const { id: draftId, token } = await open('TEST', 'ALTERNATE', null);
  await assert.rejects(open('REAL'), /already open/);
  await runDraftAction({ action: 'start', draftId });
  await setTeamMember(ids[5], teams[0]);
  for (let pickNo = 1; pickNo <= 6; pickNo++) {
    await runDraftAction({ action: 'randomPick', draftId, pickNo });
  }
  const full = await state();
  assert.equal(full.status, 'COMPLETE');
  assert.deepEqual(full.picks.map((p) => teams.indexOf(p.teamId)), [1, 0, 1, 0, 1, 0]);
  assert.equal((await drafted()).length, 0);
  assert.equal((await db.select().from(cupTeamMembers)).length, 5);

  await runDraftAction({ action: 'reset', draftId });
  assert.equal((await state()).status, 'LOBBY');
  const old = token(0);
  await runDraftAction({ action: 'newLink', draftId, teamId: teams[0] });
  await assert.rejects(getCaptainDraft({ token: old, device: PHONE }), /no longer works/);
  await runDraftAction({ action: 'close', draftId });
  await setTeamMember(ids[5], null);
  await open('REAL');
  assert.equal((await state()).picks.length, 0);
});

test('resetting a real draft empties the teams back to the captains', async () => {
  const { id: draftId } = await open('REAL');
  await runDraftAction({ action: 'start', draftId });
  await runDraftAction({ action: 'pick', draftId, pickNo: 1, golferId: ids[5] });
  await runDraftAction({ action: 'pick', draftId, pickNo: 2, golferId: ids[6] });
  await runDraftAction({ action: 'reset', draftId });
  assert.equal((await db.select().from(cupTeamMembers)).length, 4);
  assert.equal((await state()).pool.length, 6);
});

test('the captain role sets and ends a captaincy', async () => {
  const captains = async () => (await getCupState()).teams.map((t) => t.captainIds.map((id) => ids.indexOf(id)));
  await assert.rejects(setGolferAccess(ids[5], { role: 'CAPTAIN' }), /on a team first/);
  await setTeamMember(ids[5], teams[0]);
  await assert.rejects(setGolferAccess(ids[5], { role: 'CAPTAIN' }), /already has two captains/);
  await setGolferAccess(ids[0], { role: 'PLAYER' });
  await setGolferAccess(ids[5], { role: 'CAPTAIN' });
  assert.deepEqual(await captains(), [[5, 1], [2, 3]]);
  assert.equal((await getCupState()).teams[0].members.length, 3); // the old captain still plays

  await setGolferAccess(ids[5], { role: 'ADMIN' }); // admins may captain too
  assert.deepEqual(await captains(), [[5, 1], [2, 3]]);

  const { id: draftId } = await open('REAL');
  await runDraftAction({ action: 'start', draftId });
  await assert.rejects(setGolferAccess(ids[5], { role: 'PLAYER' }), /live draft is running/);
  assert.deepEqual(await captains(), [[5, 1], [2, 3]]);
});

test('running the clock by hand', async () => {
  const { id: draftId } = await open('REAL', 'SNAKE', 120);
  const clock = (change: 'stop' | 'start') => runDraftAction({ action: 'runClock', draftId, running: change === 'start' });
  const time = (change: 'add' | 'set', seconds: number, pickNo = 1) =>
    runDraftAction({ action: 'setClock', draftId, pickNo, change, seconds });
  /** Seconds left, and whether it is running. */
  const reads = async () => {
    const { draft, serverNow } = await getDraft();
    const running = draft!.turnEndsAt !== null;
    return [Math.round((running ? draft!.turnEndsAt! - serverNow : draft!.stoppedRemainingMs!) / 1000), running];
  };
  await assert.rejects(clock('stop'), /not running/);
  await runDraftAction({ action: 'start', draftId });
  await time('set', 45);
  assert.deepEqual(await reads(), [45, true]);
  await time('add', 30);
  await time('add', -10);
  assert.deepEqual(await reads(), [65, true]);
  await time('set', 300); // more than the usual time is fine
  await clock('stop');
  await clock('stop');
  assert.deepEqual(await reads(), [300, false]);
  await time('add', -30);
  await time('add', -3600);
  assert.deepEqual(await reads(), [0, false]);
  await time('add', 30); // from nothing, not from below it
  assert.deepEqual(await reads(), [30, false]);

  // Picks go on with the clock stopped; the next turn is full, and still stopped.
  await runDraftAction({ action: 'pick', draftId, pickNo: 1, golferId: ids[5] });
  assert.deepEqual(await reads(), [120, false]);
  await assert.rejects(time('add', 30, 1), /moved on/);
  await time('set', 90, 2);
  await clock('start');
  assert.deepEqual(await reads(), [90, true]);
  await runDraftAction({ action: 'pick', draftId, pickNo: 2, golferId: ids[6] });
  assert.deepEqual(await reads(), [120, true]);

  // Pausing the draft stops its clock too, which can be changed meanwhile.
  await runDraftAction({ action: 'pause', draftId });
  await assert.rejects(clock('start'), /Resume the draft/);
  await time('set', 20, 3);
  assert.deepEqual(await reads(), [20, false]);
  await runDraftAction({ action: 'resume', draftId });
  assert.deepEqual(await reads(), [20, true]);

  // Turning a clock off and on again gives the turn its full time.
  const settings = { action: 'settings' as const, draftId, firstTeamId: teams[1], order: 'SNAKE' as const };
  await runDraftAction({ ...settings, secondsPerPick: null });
  await assert.rejects(time('set', 20, 3), /no clock/);
  await pg.exec(`update "CupDraft" set "turnStartedAt" = now() - interval '1 hour'`);
  await runDraftAction({ ...settings, secondsPerPick: 60 });
  assert.deepEqual(await reads(), [60, true]);
});
