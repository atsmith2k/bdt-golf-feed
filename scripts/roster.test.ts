// Requires @electric-sql/pglite (see DEPLOYMENT.md). No external database or mail.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { drizzle } from 'drizzle-orm/pglite';
import { db, feedEvents, golfers, schema, scores as scoresTbl } from '../src/lib/db';
import { listRequests, manageRoster } from '../src/lib/services/roster';
import { syncAllGolfers, syncGolfer, backfillRosterFeed } from '../src/lib/services/syncEngine';
import { POST } from '../src/app/api/join/route';
import { GET as profile } from '../src/app/api/roster/[ghin]/route';
import { GET as roster } from '../src/app/api/roster/route';

test('manual profiles and one-use invitations with admin approval', async t => {
  delete process.env.DATABASE_URL;
  process.env.EMAIL_API_URL = 'https://mail.invalid/send';
  process.env.GHIN_USERNAME = 'fixture';
  process.env.GHIN_PASSWORD = 'fixture';
  process.env.EMAIL_API_KEY = 'fixture';
  process.env.EMAIL_FROM = 'test@example.org';
  process.env.NEXT_PUBLIC_SITE_URL = 'https://tour.invalid';
  const pg = new PGlite({ extensions: { pgcrypto } });
  t.after(async () => { global.__db = undefined; await pg.close(); });
  for (const file of readdirSync('drizzle').filter(f => f.endsWith('.sql')).sort()) {
    await pg.exec(readFileSync('drizzle/' + file, 'utf8'));
  }
  global.__db = drizzle(pg, { schema }) as unknown as typeof db;
  const req = new Request('https://tour.invalid/api/golfers/requests');
  const fields = { firstName: 'Casey', lastName: 'Green', club: 'North', handicapIndex: '+2.1' };
  const email = 'casey@example.org';
  let token = '';
  let mailDown = false;
  let mailCount = 0;
  let scoresPayload: object[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/golfer_login.json')) return Response.json({ golfer_user_token: 'fixture' });
    if (url.includes('/golfers.json?')) {
      const ghin = new URL(url).searchParams.get('golfer_id');
      if (ghin === '99999999') return Response.json({ golfers: [] });
      assert.equal(ghin, '12345');
      return Response.json({ golfers: [{ ghin: '12345', first_name: 'Casey', last_name: 'Green', hi_display: '4.2' }] });
    }
    if (url.includes('/scores.json?')) return Response.json({ scores: scoresPayload });
    if (url.includes('/golfers/12345/')) return Response.json({ handicap_revisions: [] });
    assert.equal(url, 'https://mail.invalid/send');
    if (mailDown) return new Response(null, { status: 502 });
    const message = JSON.parse(String(init.body));
    token = message.text.split('https://tour.invalid/join#')[1].split('\n')[0];
    mailCount++;
    return Response.json({ ok: true });
  });
  const manage = (body: Parameters<typeof manageRoster>[1]) => manageRoster(req, body);
  const submit = (code: string, ghinNumber = '') => POST(new Request('https://tour.invalid/api/join', {
    method: 'POST', body: JSON.stringify({ ...fields, token: code, ghinNumber, email: 'other@example.org', role: 'ADMIN' }),
  }));
  const invite = () => manage({ action: 'invite', email });
  const first = async () => (await listRequests()).requests[0];
  const count = async () => (await db.select().from(golfers)).length;

  await invite();
  const expired = token;
  await pg.exec('update "RosterRequest" set "expiresAt" = now() - interval \'1 hour\'');
  assert.equal((await submit(expired)).status, 400);
  const id = (await first()).id;
  await manage({ action: 'resend', id });
  const cancelled = token;
  await manage({ action: 'cancel', id });
  assert.equal((await submit(cancelled)).status, 400);
  await invite();
  await assert.rejects(invite(), /already in use/);
  const old = token;
  await manage({ action: 'resend', id: (await first()).id });
  assert.equal((await submit(old)).status, 400);
  mailDown = true;
  await assert.rejects(manage({ action: 'resend', id: (await first()).id }), /mail service/);
  mailDown = false;
  assert.equal((await submit(token)).status, 200);
  assert.equal((await submit(token)).status, 400);
  assert.equal((await first()).state, 'pending');
  await manage({ action: 'decline', id: (await first()).id });
  assert.equal(await count(), 0);

  await invite();
  assert.equal((await submit(token)).status, 200);
  assert.equal(await count(), 0);
  const pending = await first();
  const approve = () => manage({ action: 'approve', id: pending.id });
  const results = await Promise.allSettled([approve(), approve()]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(await count(), 1);
  const [member] = await db.select().from(golfers);
  assert.equal(member.email, email);
  assert.equal(member.role, 'PLAYER');
  assert.equal(member.handicapIndexValue, -2.1);
  assert.equal(member.ghinNumber, null);
  assert.equal((await first()), undefined);
  await assert.rejects(invite(), /already in use/);
  await manage({ action: 'create', ...fields, firstName: 'Second', email: '', handicapIndex: '' });
  assert.equal(await count(), 2);
  assert.deepEqual(await syncAllGolfers(), []);
  assert.deepEqual(await backfillRosterFeed(), []);
  assert.equal(mailCount, 5);
  await manage({ action: 'edit', ...fields, id: member.id, club: 'South' });
  const publicResponse = await profile(req, { params: Promise.resolve({ ghin: 'manual-' + member.id }) });
  assert.equal(publicResponse.status, 200);
  const player = (await publicResponse.json()).profile;
  assert.equal(player.club, 'South');
  assert.equal(player.email, undefined);
  const list = (await (await roster()).json()).roster;
  assert.equal(list.length, 2);
  assert.equal(list[1].handicapIndex, 'NH');
  await manage({ action: 'remove', id: member.id });
  assert.equal(await count(), 1);

  await invite();
  assert.equal((await submit(token, 'oops')).status, 400);
  assert.equal((await submit(token, '00 123-45')).status, 200);
  assert.equal((await first()).ghinNumber, '12345');
  await manage({ action: 'approve', id: (await first()).id });
  const linked = (await db.select().from(golfers)).find(g => g.ghinNumber === '12345');
  assert.equal(linked?.email, email);
  assert.equal(linked?.handicapIndex, '4.2');
  assert.equal((await syncAllGolfers()).length, 1);
  assert.equal((await backfillRosterFeed()).length, 1);

  // Invalid/unmatched GHIN on a pending request is ignored and added as a manual golfer.
  await manage({ action: 'invite', email: 'fallback@example.org' });
  assert.equal((await submit(token, '99999999')).status, 200);
  assert.equal((await first()).ghinNumber, '99999999');
  const fallbackMsg = await manage({ action: 'approve', id: (await first()).id });
  assert.match(fallbackMsg, /manual golfer/i);
  assert.match(fallbackMsg, /99999999/);
  const fallbackGolfer = (await db.select().from(golfers)).find(g => g.email === 'fallback@example.org');
  assert.equal(fallbackGolfer?.ghinNumber, null);
  assert.equal(fallbackGolfer?.fullName, 'Casey Green');
  assert.equal(fallbackGolfer?.club, 'North');
  assert.equal(fallbackGolfer?.handicapIndexValue, -2.1);
  assert.equal((await syncAllGolfers()).length, 1);

  // Syncing enriches existing "Unknown Course" score rows and repairs their feed events.
  await db.insert(scoresTbl).values({
    id: '9001',
    golferId: linked!.id,
    datePlayed: '2026-11',
    courseName: 'Unknown Course',
    score: 79,
    adjustedGrossScore: 79,
    netScore: 75,
    courseRating: '70.7',
    courseSlope: '132',
    numberOfHoles: 18,
  });
  await db.insert(feedEvents).values({
    golferId: linked!.id,
    type: 'SCORE_POSTED',
    headline: 'Casey Green shot a 79 (+8) at Unknown Course',
    details: 'Played Nov 2026',
    importance: 'MEDIUM',
    payload: JSON.stringify({ scoreId: '9001', courseName: 'Unknown Course' }),
  });
  scoresPayload = [{
    id: 9001,
    played_at: '2026-11-08',
    course_display_value: 'COVERED BRIDGE GC',
    adjusted_gross_score: 79,
    score: 79,
    net_score: 75,
    course_rating: 70.7,
    slope_rating: 132,
    tee_name: 'GOLD',
    number_of_holes: 18,
    to_par_display_value: '+7',
  }];
  await syncGolfer('12345');
  const [enriched] = await db.select().from(scoresTbl);
  assert.equal(enriched.courseName, 'COVERED BRIDGE GC');
  assert.equal(enriched.datePlayed, '2026-11-08');
  assert.equal(enriched.teeColor, 'GOLD');
  assert.equal(enriched.toParDisplay, '+7');
  const repairedEvents = (await db.select().from(feedEvents)).filter(e => e.type === 'SCORE_POSTED');
  assert.equal(repairedEvents.length, 1);
  assert.match(repairedEvents[0].headline, /COVERED BRIDGE GC/);
  assert.doesNotMatch(repairedEvents[0].headline, /Unknown Course/);

  // Privacy-restricted score with no GHIN course name is inferred from unambiguous (holes, rating, slope).
  scoresPayload = [{
    id: 9002,
    played_at: '2026-10',
    adjusted_gross_score: 76,
    score: 76,
    net_score: 72,
    course_rating: 70.7,
    slope_rating: 132,
    number_of_holes: 18,
  }];
  await syncGolfer('12345');
  const inferredRow = (await db.select().from(scoresTbl)).find(s => s.id === '9002');
  assert.equal(inferredRow?.courseName, 'COVERED BRIDGE GC');

  // Deactivating a golfer excludes them from the public roster and bulk GHIN sync; activating restores them.
  const activeBefore = (await (await roster()).json()).roster.length;
  const deactivateMsg = await manage({ action: 'deactivate', id: linked!.id });
  assert.match(deactivateMsg, /deactivated/i);
  assert.equal((await (await roster()).json()).roster.length, activeBefore - 1);
  assert.equal((await syncAllGolfers()).length, 0);
  const activateMsg = await manage({ action: 'activate', id: linked!.id });
  assert.match(activateMsg, /reactivated/i);
  assert.equal((await (await roster()).json()).roster.length, activeBefore);
  assert.equal((await syncAllGolfers()).length, 1);
});
