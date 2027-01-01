// src/instrumentation-node.ts
//
// Server start-up work, loaded by src/instrumentation.ts on the Node runtime
// only (it pulls in the Postgres driver, which cannot be bundled for edge).
// In order:
//   1. Apply any database migrations this database has not seen.
//   2. One-time import from SOURCE_DATABASE_URL while this database is empty.
//   3. Acquire the initial GHIN bearer token so live data works immediately.
//   4. Reconcile any cached handicap values that drifted from the canonical
//      string (fixes plus-handicap rows inserted before the parser was sign-aware).
//   5. Correct feed stories that took a partial round for 18 holes.
//   6. Start the scheduled roster syncs and the weekly Ryder Cup recap.
//
// Failures are logged but non-fatal — a misconfig surfaces in the server log,
// /healthz and the Admin CMS rather than crashing the process.

function logFailure(step: string, err: unknown) {
  console.error(`[instrumentation] ${step} failed:`, err instanceof Error ? err.message : err);
}

export async function startServer() {
  try {
    const { runMigrations } = await import('@/lib/db/migrate');
    await runMigrations();
    console.log('[instrumentation] database migrations are up to date.');
  } catch (err) {
    logFailure('database migration', err);
  }

  try {
    const { importFromSourceIfEmpty } = await import('@/lib/db/import');
    const report = await importFromSourceIfEmpty();
    if (report.ran) {
      console.log('[import] copied from SOURCE_DATABASE_URL:', JSON.stringify(report.tables));
    } else if (process.env.SOURCE_DATABASE_URL) {
      console.log(`[import] skipped: ${report.reason}.`);
    }
  } catch (err) {
    logFailure('import from SOURCE_DATABASE_URL', err);
  }

  const { bootstrapGhinAuth } = await import('@/lib/api/auth');
  await bootstrapGhinAuth();

  try {
    const { reconcileHandicapIndexValues } = await import('@/lib/db/reconcile');
    await reconcileHandicapIndexValues();
  } catch (err) {
    logFailure('handicap reconcile', err);
  }

  try {
    const { repairRosterRoundLengthEvents } = await import('@/lib/services/syncEngine');
    await repairRosterRoundLengthEvents();
  } catch (err) {
    logFailure('round-length feed repair', err);
  }

  scheduleDailySync();
  scheduleWeeklyRecap();
}

// A start later than this after the last sync runs one straight away, so a
// restart or outage that spans the scheduled times does not skip a day.
const CATCH_UP_AFTER_MS = 25 * 60 * 60 * 1000;

declare global {
  var __dailySyncScheduled: boolean | undefined;
  var __weeklyRecapScheduled: boolean | undefined;
}

async function runRosterSync(reason: string) {
  try {
    const { refreshGhinAuthToken } = await import('@/lib/api/auth');
    const { syncAllGolfers } = await import('@/lib/services/syncEngine');
    await refreshGhinAuthToken();
    const results = await syncAllGolfers(3);
    const events = results.reduce((acc, r) => acc + r.feedEventsCreated, 0);
    console.log(
      `[daily-sync] ${reason}: synced ${results.length} golfers, ${events} new feed events.`,
    );
  } catch (err) {
    console.error(`[daily-sync] ${reason} failed:`, err instanceof Error ? err.message : err);
  }
}

/**
 * The scheduled job, run in-process at the hours in src/lib/syncSchedule.ts:
 * log in to GHIN again, then sync the roster. Production only, so `next dev` never syncs on its own.
 */
function scheduleDailySync() {
  if (process.env.NODE_ENV !== 'production') return;
  if (global.__dailySyncScheduled) return;
  global.__dailySyncScheduled = true;

  const arm = async () => {
    const { nextSyncTime } = await import('@/lib/syncSchedule');
    const now = new Date();
    const next = nextSyncTime(now);
    const timer = setTimeout(() => {
      void runRosterSync('scheduled').finally(() => void arm());
    }, next.getTime() - now.getTime());
    timer.unref?.();
    console.log(`[daily-sync] next run at ${next.toISOString()}.`);
  };
  void arm();

  void (async () => {
    try {
      const { getPool } = await import('@/lib/db');
      const { rows } = await getPool().query<{ last: Date | null; n: number }>(
        'select max("lastSyncedAt") as last, count(*)::int as n from "Golfer" where "ghinNumber" is not null',
      );
      const { last, n } = rows[0];
      // Rounds stored before we kept the holes played: until a sync asks GHIN,
      // a partial round among them still counts as 18.
      const unconfirmed = await getPool().query(
        `select 1 from "Score" s join "Golfer" g on g.id = s."golferId"
         where s."holesPlayed" is null and g.active and g."ghinNumber" is not null limit 1`,
      );
      if (n > 0 && (!last || Date.now() - last.getTime() > CATCH_UP_AFTER_MS || unconfirmed.rowCount)) {
        await runRosterSync('catch-up after start');
      }
    } catch (err) {
      logFailure('catch-up check', err);
    }
  })();
}

// The hour (tour time) the Ryder Cup recap is checked each morning.
const RECAP_HOUR = 8;

/**
 * The weekly Ryder Cup recap. Checked every morning and once at start: the
 * recap for the week that ended on Sunday goes out the first time it is
 * checked (normally Monday morning) and is a no-op after that, so a server
 * that was down on Monday still sends it. Production only.
 */
function scheduleWeeklyRecap() {
  if (process.env.NODE_ENV !== 'production') return;
  if (global.__weeklyRecapScheduled) return;
  global.__weeklyRecapScheduled = true;

  const run = async (reason: string) => {
    try {
      const { runWeeklyRecap } = await import('@/lib/services/cupRecap');
      const outcome = await runWeeklyRecap();
      if (outcome === 'sent') console.log(`[cup-recap] ${reason}: weekly recap sent.`);
    } catch (err) {
      logFailure('weekly recap', err);
    }
  };

  const arm = async () => {
    const { nextSyncTime } = await import('@/lib/syncSchedule');
    const now = new Date();
    const next = nextSyncTime(now, [RECAP_HOUR]);
    const timer = setTimeout(() => {
      void run('scheduled').finally(() => void arm());
    }, next.getTime() - now.getTime());
    timer.unref?.();
  };
  void arm();
  void run('check after start');
}
