// DTOs for the live draft: the presentation screen, captains' devices and the
// control room.

import type { DraftOrder } from '@/lib/draftOrder';

export type DraftMode = 'REAL' | 'TEST';
export type DraftStatus = 'LOBBY' | 'LIVE' | 'PAUSED' | 'COMPLETE';

export interface DraftGolferDTO {
  id: string;
  fullName: string;
  handicapIndex: string;
  club: string | null;
  /** Rounds on record here, and the lowest 18-hole score among them. */
  rounds: number;
  lowRound: number | null;
}

export interface DraftTeamDTO {
  id: string;
  name: string;
  color: string;
  /** The team's device has checked in within the last few seconds. */
  connected: boolean;
  /** Already on the team before the draft: the captains, normally. */
  starters: (DraftGolferDTO & { isCaptain: boolean })[];
}

export interface DraftPickDTO {
  pickNo: number;
  teamId: string;
  golfer: DraftGolferDTO;
  /** ISO time; tells a pick from a re-pick of the same number after an undo. */
  pickedAt: string;
}

export interface DraftDTO {
  id: string;
  version: number;
  seasonName: string;
  mode: DraftMode;
  status: DraftStatus;
  order: DraftOrder;
  firstTeamId: string;
  secondsPerPick: number | null;
  /** Epoch ms the current pick is due, while the clock is running. */
  turnEndsAt: number | null;
  /** What is left on a stopped clock: the draft is paused, or only its clock is. */
  stoppedRemainingMs: number | null;
  teams: DraftTeamDTO[];
  /** In pick order. */
  picks: DraftPickDTO[];
  /** Still available, lowest index first. */
  pool: DraftGolferDTO[];
  /** The next pick and every one after it; empty once the draft is over. */
  upcoming: { pickNo: number; teamId: string }[];
}

export interface DraftResponse {
  draft: DraftDTO | null;
  /** Epoch ms on the server, so clocks agree whatever the device's own says. */
  serverNow: number;
}

export interface CaptainDraftResponse extends DraftResponse {
  teamId: string;
  /** Which device holds the team's seat: this one, another one, or none yet. */
  seat: 'THIS' | 'OTHER' | 'NONE';
}

export interface AdminDraftResponse extends DraftResponse {
  seats: { teamId: string; token: string; claimed: boolean }[];
}
