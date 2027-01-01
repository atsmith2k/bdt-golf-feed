import { NextResponse } from 'next/server';
import {
  captainActionSchema,
  getCaptainDraft,
  runCaptainAction,
  type CaptainKey,
} from '@/lib/services/draft';
import { errorResponse, invalidResponse } from '@/lib/api/respond';

export const dynamic = 'force-dynamic';

// Headers rather than cookies or the URL: nothing for another site to send
// along, and nothing for an access log to keep.
function keyOf(req: Request): CaptainKey {
  return {
    token: req.headers.get('x-draft-token') ?? '',
    device: req.headers.get('x-draft-device') ?? '',
  };
}

async function respond(key: CaptainKey) {
  return NextResponse.json(await getCaptainDraft(key), { headers: { 'Cache-Control': 'no-store' } });
}

/** The draft as a captain's device sees it. Also keeps the team "connected". */
export async function GET(req: Request) {
  try {
    return await respond(keyOf(req));
  } catch (err) {
    return errorResponse(err);
  }
}

/** Claim the team's seat, or make its pick. Answers with the new state. */
export async function POST(req: Request) {
  try {
    const parsed = captainActionSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return invalidResponse(parsed.error);
    const key = keyOf(req);
    await runCaptainAction(key, parsed.data);
    return await respond(key);
  } catch (err) {
    return errorResponse(err);
  }
}
