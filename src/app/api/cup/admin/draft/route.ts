import { NextResponse } from 'next/server';
import { draftActionSchema, getAdminDraft, runDraftAction } from '@/lib/services/draft';
import { requireManager } from '@/lib/services/session';
import { errorResponse, invalidResponse } from '@/lib/api/respond';

export const dynamic = 'force-dynamic';

async function respond() {
  return NextResponse.json(await getAdminDraft(), { headers: { 'Cache-Control': 'no-store' } });
}

/** The open draft with the teams' private join links. Admins only. */
export async function GET() {
  try {
    await requireManager();
    return await respond();
  } catch (err) {
    return errorResponse(err);
  }
}

/** Open, start, pause, undo and so on. Answers with the new state. */
export async function POST(req: Request) {
  try {
    await requireManager();
    const parsed = draftActionSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return invalidResponse(parsed.error);
    await runDraftAction(parsed.data);
    return await respond();
  } catch (err) {
    return errorResponse(err);
  }
}
