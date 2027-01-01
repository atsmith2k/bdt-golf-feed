import { NextResponse } from 'next/server';
import { z } from 'zod';
import { asc } from 'drizzle-orm';
import { db, golfers } from '@/lib/db';
import { addGolferByGhin } from '@/lib/services/syncEngine';
import { normalizeGhinNumber } from '@/lib/api/ghin';
import { ghinAuthErrorToHttp } from '@/lib/api/auth';
import { isAppError } from '@/lib/utils/error';

export const dynamic = 'force-dynamic';

const createSchema = z.object({
  ghinNumber: z.string().max(64).transform(normalizeGhinNumber).pipe(z.string().min(3).max(20)),
});

export async function GET() {
  const rows = await db
    .select({
      id: golfers.id,
      ghinNumber: golfers.ghinNumber,
      fullName: golfers.fullName,
      firstName: golfers.firstName,
      lastName: golfers.lastName,
      email: golfers.email,
      handicapIndex: golfers.handicapIndex,
      club: golfers.club,
      active: golfers.active,
      lastSyncedAt: golfers.lastSyncedAt,
    })
    .from(golfers)
    .orderBy(asc(golfers.fullName));
  return NextResponse.json({
    golfers: rows.map((g) => ({
      ...g,
      lastSyncedAt: g.lastSyncedAt.toISOString(),
    })),
  });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Enter a valid GHIN number using digits, spaces or hyphens.' },
      { status: 400 },
    );
  }
  try {
    const result = await addGolferByGhin(parsed.data.ghinNumber);
    return NextResponse.json({ result }, { status: 201 });
  } catch (err) {
    const auth = ghinAuthErrorToHttp(err);
    if (auth) {
      return NextResponse.json({ error: auth.message, code: auth.code }, { status: auth.status });
    }
    if (isAppError(err) && err.status) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status },
      );
    }
    console.error('[api/golfers] Add failed', isAppError(err) ? err.code : 'unknown');
    return NextResponse.json(
      { error: 'Could not save the golfer. Check the roster before retrying.' },
      { status: 500 },
    );
  }
}
