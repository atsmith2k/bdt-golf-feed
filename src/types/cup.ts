// DTOs for the Ryder Cup pages and APIs.

export type GolferRole = 'PLAYER' | 'COMMITTEE' | 'ADMIN';

/** Who is looking at the page and what they may do. */
export interface ViewerDTO {
  signedIn: boolean;
  name: string | null;
  golferId: string | null;
  /** May add any match and report or correct any result. */
  canReport: boolean;
  /** May post the results of matches they played in (true for every reporter). */
  canPost: boolean;
  /** Plays this season but cannot post until an admin approves their sign-in email. */
  awaitingApproval: boolean;
  /** May set up the season, teams, emails and roles. */
  canManage: boolean;
  /** The team this golfer captains in the current season, if any. */
  captainOfTeamId: string | null;
}

/** Who is posting or changing a match. */
export interface MatchActor {
  golferId: string | null;
  /** Captains, committee and admins: any match. Otherwise only ones they played in. */
  anyMatch: boolean;
}

export interface CupRecordDTO {
  played: number;
  won: number;
  lost: number;
  halved: number;
  /** Points won. What a team is ranked on. */
  points: number;
  /** Points won less points lost. What a player is ranked on. */
  net: number;
}

export interface CupMemberDTO {
  golferId: string;
  ghinNumber: string | null;
  fullName: string;
  handicapIndex: string;
  isCaptain: boolean;
  /** Overall draft pick number, when the golfer was drafted. */
  draftPick: number | null;
  /** Playing only one session of the final day. */
  oneSession: boolean;
  record: CupRecordDTO;
}

export interface CupTeamDTO {
  id: string;
  /** What to call the team. A stand-in ("Team Smith / Jones") while `nameTbd`. */
  name: string;
  /** True while the team has not been given a name. */
  nameTbd: boolean;
  color: string;
  /** Up to two captains. */
  captainIds: string[];
  /** The score to show: the regular season's, then the final day's with its head start. */
  points: number;
  record: CupRecordDTO;
  members: CupMemberDTO[];
}

/** A regular-season match, or one on the final day. */
export type MatchStage = 'SEASON' | 'FINAL';

/** Every pair is in the order of `teams`. */
export interface CupScoreDTO {
  season: [number, number];
  /** What the season's lead is worth on the final day. */
  headStart: [number, number];
  /** Points won on the final day itself. */
  final: [number, number];
  /** Regular-season points until the final day starts, then head start plus final. */
  total: [number, number];
  /** Points in final-day matches still to be played. */
  remaining: number;
  /** Index of the team that has won the cup, as soon as it cannot be caught. */
  winner: 0 | 1 | null;
  /** Level on everything: a playoff decides it. */
  playoff: boolean;
}

export interface CupMatchSideDTO {
  teamId: string;
  players: { golferId: string; fullName: string; handicapIndexAtTime: string | null }[];
}

export interface CupMatchDTO {
  id: string;
  format: string;
  points: number;
  keyMatch: boolean;
  stage: MatchStage;
  /** HH:MM, on the final day. */
  teeTime: string | null;
  status: 'SCHEDULED' | 'FINAL';
  /** Null on a FINAL match means it was tied. */
  winnerTeamId: string | null;
  margin: string | null;
  playDate: string | null;
  course: string | null;
  sessionName: string | null;
  notes: string | null;
  /** One entry per team, in scoreboard order. */
  sides: CupMatchSideDTO[];
  reportedById: string | null;
  reportedByName: string | null;
  reportedAt: string | null;
}

export interface CupStateDTO {
  season: {
    id: string;
    name: string;
    status: 'ACTIVE' | 'COMPLETE';
    /** YYYY-MM-DD: the last day for regular-season matches. */
    seasonEndsOn: string | null;
    finalDate: string | null;
    /** The regular season is closed and the final day decides the cup. */
    finalStarted: boolean;
  } | null;
  /** Null until there are two teams. */
  score: CupScoreDTO | null;
  /** Two teams in scoreboard order, or empty before set-up. */
  teams: CupTeamDTO[];
  matches: CupMatchDTO[];
}

export type PollAnswer = 'YES' | 'MAYBE' | 'NO';

export interface PollDateDTO {
  id: string;
  date: string;
  /** By golfer id; missing when they have not answered. */
  answers: Record<string, PollAnswer>;
}

/** Admins only. Amounts are in cents. */
export interface DuesDTO {
  duesCents: number | null;
  /** Paid in, less what has been paid out. */
  potCents: number;
  /** Still to be paid back; part of the pot until then. */
  owedCents: number;
  players: { golferId: string; fullName: string; teamId: string; paidCents: number }[];
  entries: {
    id: string;
    golferName: string;
    direction: 'IN' | 'OUT';
    amountCents: number;
    method: 'CASH' | 'VENMO' | 'OTHER' | null;
    settled: boolean;
    note: string | null;
    createdAt: string;
  }[];
}

/** A row of the access table in the control room. */
export interface CupAdminGolferDTO {
  id: string;
  ghinNumber: string | null;
  fullName: string;
  handicapIndex: string;
  active: boolean;
  email: string | null;
  /** False while the address is only the golfer's own claim. */
  emailApproved: boolean;
  pendingEmail: string | null;
  role: GolferRole;
  teamId: string | null;
  draftPick: number | null;
}

/** The games the league plays; any other text is allowed. `perSide` is the usual number. */
export const CUP_FORMATS: readonly { label: string; perSide: number }[] = [
  { label: 'Singles', perSide: 1 },
  { label: 'Best Ball', perSide: 2 },
  { label: 'Low Ball / Total', perSide: 2 },
  { label: 'Scramble', perSide: 2 },
  { label: 'Shamble', perSide: 2 },
  { label: 'Alternate Shot', perSide: 2 },
  { label: '20 Ball', perSide: 2 },
  { label: '30 Ball', perSide: 3 },
  { label: '40 Ball', perSide: 4 },
  { label: 'Vegas', perSide: 2 },
  { label: 'Stableford', perSide: 2 },
  { label: 'Skins', perSide: 2 },
  { label: 'Modified Four-Ball', perSide: 2 },
  { label: 'Worst Ball Shamble', perSide: 2 },
  { label: 'Bingo Bango Bongo', perSide: 2 },
  { label: 'Chase the Rabbit', perSide: 2 },
  { label: 'Red, White, Blue', perSide: 2 },
];

export const MATCH_POINTS = 1;
export const KEY_MATCH_POINTS = 3;

interface ScoredMatch {
  status: string;
  winnerTeamId: string | null;
  points: number;
}

/** What a match adds to a team's score: all or nothing, and nothing for a tie. */
export function pointsWon(match: ScoredMatch, teamId: string): number {
  return match.status === 'FINAL' && match.winnerTeamId === teamId ? match.points : 0;
}

/** What a match does to a player's own total: a loss costs what a win pays. */
export function netPoints(match: ScoredMatch, teamId: string): number {
  if (match.status !== 'FINAL' || match.winnerTeamId === null) return 0;
  return match.winnerTeamId === teamId ? match.points : -match.points;
}

/** 3 -> "+3", -1 -> "−1", 0 -> "0" */
export function formatNet(value: number): string {
  return value === 0 ? '0' : `${value > 0 ? '+' : '−'}${formatCupPoints(Math.abs(value))}`;
}

/** A Key Match between nobody but captains is the Captains' Match. */
export function isCaptainsMatch(match: CupMatchDTO, teams: CupTeamDTO[]): boolean {
  const captains = new Set(teams.flatMap((t) => t.captainIds));
  return (
    match.keyMatch &&
    match.sides.every((s) => s.players.length > 0 && s.players.every((p) => captains.has(p.golferId)))
  );
}

/** A day and course some of the players have a GHIN round for. */
export interface RecentRoundDTO {
  date: string;
  courseName: string;
  golferIds: string[];
}

/** 5.5 -> "5½", 0.5 -> "½", 3 -> "3". Other fractions keep their decimals. */
export function formatCupPoints(value: number): string {
  const whole = Math.floor(value);
  const frac = value - whole;
  if (Math.abs(frac - 0.5) < 1e-9) return whole === 0 ? '½' : `${whole}½`;
  if (Math.abs(frac) < 1e-9) return String(whole);
  return String(Math.round(value * 100) / 100);
}

/** Starting colours for the two teams; admins can change them. */
export const DEFAULT_TEAM_COLORS = ['#D41F2F', '#2F7FD4'] as const;

/** "2026-06-14" -> "Sun, Jun 14", read as a calendar date, not a UTC instant. */
export function formatCupDate(iso: string | null): string | null {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/** Who is on each side, by full name: "Al Archer / Dan Diaz". */
export function sideNames(match: CupMatchDTO, teamId: string): string {
  const side = match.sides.find((s) => s.teamId === teamId);
  return side && side.players.length ? side.players.map((p) => p.fullName).join(' / ') : 'TBD';
}
