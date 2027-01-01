// The availability poll, and the record of dues.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eq } from 'drizzle-orm';
import { db, golfers } from '../src/lib/db';
import { BACKUP_TABLES, TABLES_ADDED_LATER } from '../src/lib/db/backup';
import { getCupState } from '../src/lib/services/cup';
import { datesActionSchema, getPollDates, runDatesAction } from '../src/lib/services/cupDates';
import { duesActionSchema, getDues, runDuesAction } from '../src/lib/services/cupDues';
import { openTestDb, seedSeason } from './testDb';

test('dates and dues', async (t) => {
  const { close } = await openTestDb();
  t.after(close);
  const { ids } = await seedSeason(['Ann', 'Bob', 'Cal', 'Dee']);
  const [ann, bob, cal] = ids;
  const captain = { golferId: ann, anyMatch: true };
  const player = { golferId: bob, anyMatch: false };

  await assert.rejects(runDatesAction({ action: 'add', date: '2027-10-09' }, player), /Only captains/);
  for (const date of ['2027-10-10', '2027-10-09', '2027-10-09']) await runDatesAction({ action: 'add', date }, captain);
  assert.equal(datesActionSchema.safeParse({ action: 'add', date: '2027-02-30' }).success, false);
  const dates = await getPollDates();
  assert.deepEqual(dates.map((d) => d.date), ['2027-10-09', '2027-10-10']);
  const answer = (golferId: string, value: 'YES' | 'NO' | null) => ({ action: 'answer' as const, dateId: dates[0].id, golferId, answer: value });
  await runDatesAction(answer(bob, 'YES'), player);
  await runDatesAction(answer(bob, 'NO'), player);
  await assert.rejects(runDatesAction(answer(cal, 'YES'), player), /answer for yourself/);
  await runDatesAction(answer(cal, 'YES'), captain);
  assert.deepEqual((await getPollDates())[0].answers, { [bob]: 'NO', [cal]: 'YES' });
  await runDatesAction(answer(bob, null), player);
  assert.deepEqual((await getPollDates())[0].answers, { [cal]: 'YES' });
  await assert.rejects(runDatesAction({ action: 'remove', dateId: dates[0].id }, player), /Only captains/);
  await runDatesAction({ action: 'remove', dateId: dates[0].id }, captain);
  await assert.rejects(runDatesAction(answer(bob, 'YES'), player), /no longer in the poll/);

  const totals = async () => { const d = await getDues(); return [d.potCents, d.owedCents, d.players.filter((p) => p.paidCents >= (d.duesCents ?? 0)).length]; };
  await runDuesAction({ action: 'setDues', amountCents: 10000 });
  await runDuesAction({ action: 'paid', golferId: ann, amountCents: 10000, method: 'VENMO' });
  await runDuesAction({ action: 'paid', golferId: bob, amountCents: 4050, method: 'CASH' });
  assert.deepEqual(await totals(), [14050, 0, 1]);
  await runDuesAction({ action: 'paid', golferId: bob, amountCents: 5950, method: 'CASH' });
  await runDuesAction({ action: 'owe', golferId: bob, amountCents: 2500, note: 'Cart fee' });
  assert.deepEqual(await totals(), [20000, 2500, 2], 'money owed is in the pot until it is repaid');
  const owed = (await getDues()).entries.find((e) => !e.settled)!;
  await runDuesAction({ action: 'settle', entryId: owed.id, method: 'VENMO' });
  await assert.rejects(runDuesAction({ action: 'settle', entryId: owed.id, method: 'VENMO' }), /already changed/);
  assert.deepEqual(await totals(), [17500, 0, 2]);
  for (const amountCents of [0, -5, 1.5]) {
    assert.equal(duesActionSchema.safeParse({ action: 'paid', golferId: bob, amountCents, method: 'CASH' }).success, false);
  }
  await db.delete(golfers).where(eq(golfers.id, bob));
  assert.equal((await totals())[0], 17500, 'removing a golfer does not change the pot');
  assert.ok(!/dues/i.test(JSON.stringify(await getCupState())), 'the public page says nothing about money');

  for (const table of ['CupPollDate', 'CupPollAnswer', 'CupDuesEntry']) {
    assert.ok(BACKUP_TABLES.some(([name]) => name === table) && TABLES_ADDED_LATER.has(table));
  }
});
