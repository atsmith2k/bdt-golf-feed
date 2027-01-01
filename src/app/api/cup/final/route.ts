import { NextResponse } from 'next/server';
import { finalActionSchema, runFinalAction } from '@/lib/services/cupFinal';
import { requireManager } from '@/lib/services/session';
import { errorResponse, invalidResponse } from '@/lib/api/respond';

export const dynamic = 'force-dynamic';

/** Set the season's dates, start or reopen the final day, record a playoff. Admins only. */
export async function POST(req: Request) {
  try {
    await requireManager();
    const parsed = finalActionSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return invalidResponse(parsed.error);
    await runFinalAction(parsed.data);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
