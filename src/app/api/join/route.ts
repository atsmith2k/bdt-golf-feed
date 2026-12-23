import { submission, submitRequest } from '@/lib/services/roster';
import { isAppError } from '@/lib/utils/error';

export async function POST(req: Request) {
  const parsed = submission.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: parsed.error.issues[0]?.message ?? 'Check your details.' }, { status: 400 });
  }
  try {
    await submitRequest(parsed.data);
    return Response.json({ ok: true });
  } catch (err) {
    if (isAppError(err) && err.status === 400) return Response.json({ error: err.message }, { status: 400 });
    return Response.json({ error: 'Unable to submit right now. Please try again.' }, { status: 500 });
  }
}
