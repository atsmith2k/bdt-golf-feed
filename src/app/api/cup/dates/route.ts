import { NextResponse } from 'next/server';
import { datesActionSchema, getPollDates, runDatesAction } from '@/lib/services/cupDates';
import { actorOf, requirePoster } from '@/lib/services/session';
import { errorResponse, invalidResponse } from '@/lib/api/respond';

export const dynamic = 'force-dynamic';

async function respond() {
  return NextResponse.json({ dates: await getPollDates() }, { headers: { 'Cache-Control': 'no-store' } });
}

/** Who can make which dates. For this season's players, not the public. */
export async function GET() {
  try {
    await requirePoster();
    return await respond();
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    const viewer = await requirePoster();
    const parsed = datesActionSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return invalidResponse(parsed.error);
    await runDatesAction(parsed.data, actorOf(viewer));
    return await respond();
  } catch (err) {
    return errorResponse(err);
  }
}
