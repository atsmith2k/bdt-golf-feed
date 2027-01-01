import { NextResponse } from 'next/server';
import { getDraft } from '@/lib/services/draft';
import { errorResponse } from '@/lib/api/respond';

export const dynamic = 'force-dynamic';

/** The open draft, for the presentation screen. Public. */
export async function GET() {
  try {
    return NextResponse.json(await getDraft(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return errorResponse(err);
  }
}
