import { isAdminAuthenticated } from '@/lib/utils/auth';
import { invalidResponse } from '@/lib/api/respond';
import { isAppError } from '@/lib/utils/error';
import { adminAction, listRequests, manageRoster } from '@/lib/services/roster';

const unauthorized = () => Response.json({ error: 'Sign in to the control room.' }, { status: 401 });

export async function GET() {
  if (!(await isAdminAuthenticated())) return unauthorized();
  return Response.json(await listRequests(), { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: Request) {
  if (!(await isAdminAuthenticated())) return unauthorized();
  const parsed = adminAction.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return invalidResponse(parsed.error);
  try {
    return Response.json({ message: await manageRoster(req, parsed.data) });
  } catch (err) {
    if (isAppError(err) && err.status) return Response.json({ error: err.message }, { status: err.status });
    return Response.json({ error: 'Could not complete the roster change. Reload and try again.' }, { status: 500 });
  }
}
