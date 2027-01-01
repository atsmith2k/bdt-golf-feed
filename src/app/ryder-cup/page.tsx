import { CupBoard } from '@/components/cup/CupBoard';
import { CupPage } from '@/components/cup/CupPage';
import { getCupState } from '@/lib/services/cup';
import { getViewer, toViewerDTO } from '@/lib/services/session';
import type { CupStateDTO, ViewerDTO } from '@/types/cup';

export const metadata = {
  title: 'Ryder Cup',
  description: 'BDT Ryder Cup: the score, the schedule, results and team records.',
};

// Rendered per request so the page arrives with the current score in it.
export const dynamic = 'force-dynamic';

const SIGNED_OUT: ViewerDTO = {
  signedIn: false,
  name: null,
  golferId: null,
  canReport: false,
  canPost: false,
  awaitingApproval: false,
  canManage: false,
  captainOfTeamId: null,
};

async function load(): Promise<{ state: CupStateDTO | null; viewer: ViewerDTO }> {
  try {
    const [state, viewer] = await Promise.all([getCupState(), getViewer()]);
    return { state, viewer: toViewerDTO(viewer) };
  } catch (err) {
    // Still serve the page; the client fetch reports the failure and retries.
    console.error('[ryder-cup] load failed:', err instanceof Error ? err.message : err);
    return { state: null, viewer: SIGNED_OUT };
  }
}

export default async function RyderCupPage() {
  const { state, viewer } = await load();

  return (
    <CupPage>
      <CupBoard initialState={state} initialViewer={viewer} />
    </CupPage>
  );
}
