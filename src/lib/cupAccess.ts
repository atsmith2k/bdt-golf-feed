import type { CupMatchDTO, CupStateDTO, ViewerDTO } from '@/types/cup';

/**
 * Whether to offer the match form, and so a mirror of the server's rules:
 * captains, committee and admins for any match that is still open, players for
 * one they are in that is waiting for a result or that they posted.
 */
export function canEditMatch(match: CupMatchDTO, viewer: ViewerDTO, state: CupStateDTO): boolean {
  if (!state.season || state.season.status === 'COMPLETE') return false;
  const { finalStarted } = state.season;
  if (match.stage === 'SEASON' && finalStarted) return false;
  if (viewer.canReport) return true;
  return (
    viewer.canPost &&
    (match.stage === 'SEASON' || finalStarted) &&
    match.sides.some((s) => s.players.some((p) => p.golferId === viewer.golferId)) &&
    (match.status === 'SCHEDULED' || match.reportedById === viewer.golferId)
  );
}
