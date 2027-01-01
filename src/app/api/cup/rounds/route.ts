import { NextResponse } from 'next/server';
import { getRecentRounds } from '@/lib/services/cup';
import { requirePoster } from '@/lib/services/session';
import { errorResponse } from '@/lib/api/respond';

export const dynamic = 'force-dynamic';

/** Rounds the teams' players posted to GHIN lately, to fill in a match's date and course. */
export async function GET() {
  try {
    await requirePoster();
    return NextResponse.json({ rounds: await getRecentRounds() });
  } catch (err) {
    return errorResponse(err);
  }
}
