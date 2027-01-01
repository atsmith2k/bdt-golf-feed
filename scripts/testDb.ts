// An in-memory Postgres with every migration applied, standing in for the app's database.
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { drizzle } from 'drizzle-orm/pglite';
import { db, golfers, schema } from '../src/lib/db';
import { getCupState, saveSeasonSetup, setTeamMember } from '../src/lib/services/cup';

export async function openTestDb() {
  delete process.env.DATABASE_URL;
  const pg = new PGlite({ extensions: { pgcrypto } });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    await pg.exec(readFileSync('drizzle/' + f, 'utf8'));
  }
  global.__db = drizzle(pg, { schema }) as unknown as typeof db;
  return {
    pg,
    close: async () => {
      global.__db = undefined;
      await pg.close();
    },
  };
}

/** A season with the first and last golfer as captains, and everyone split down the middle. */
export async function seedSeason(names: string[]) {
  const rows = await db
    .insert(golfers)
    .values(
      names.map((n, i) => ({
        firstName: n, lastName: n, fullName: n, handicapIndex: `${i}.0`, handicapIndexValue: i,
      })),
    )
    .returning({ id: golfers.id });
  const ids = rows.map((r) => r.id);
  const half = ids.length / 2;
  await saveSeasonSetup({
    name: 'Cup',
    teams: [
      { name: 'Reds', color: '#D41F2F', captainIds: [ids[0]] },
      { name: 'Blues', color: '#2F7FD4', captainIds: [ids[ids.length - 1]] },
    ],
  });
  const [red, blue] = (await getCupState()).teams.map((t) => t.id);
  for (const [i, id] of ids.entries()) {
    if (i > 0 && i < ids.length - 1) await setTeamMember(id, i < half ? red : blue);
  }
  return { ids, red, blue };
}
