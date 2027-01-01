import { NextResponse } from 'next/server';
import { duesActionSchema, getDues, runDuesAction } from '@/lib/services/cupDues';
import { requireManager } from '@/lib/services/session';
import { errorResponse, invalidResponse } from '@/lib/api/respond';

export const dynamic = 'force-dynamic';

async function respond() {
  return NextResponse.json(await getDues(), { headers: { 'Cache-Control': 'no-store' } });
}

/** Dues and the pot. Admins only. */
export async function GET() {
  try {
    await requireManager();
    return await respond();
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    await requireManager();
    const parsed = duesActionSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return invalidResponse(parsed.error);
    await runDuesAction(parsed.data);
    return await respond();
  } catch (err) {
    return errorResponse(err);
  }
}
