import { NextResponse } from 'next/server';
import { z } from 'zod';
import { setOneSession } from '@/lib/services/cupFinal';
import { requireReporter } from '@/lib/services/session';
import { errorResponse, invalidResponse } from '@/lib/api/respond';

export const dynamic = 'force-dynamic';

const schema = z.object({ golferId: z.string().min(1), oneSession: z.boolean() });

/** Mark a player as playing 18 only. Captains, committee and admins. */
export async function PUT(req: Request) {
  try {
    await requireReporter();
    const parsed = schema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return invalidResponse(parsed.error);
    await setOneSession(parsed.data.golferId, parsed.data.oneSession);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
