// Whose turn it is. Shared by the server, which enforces it, and the screens.

export type DraftOrder = 'SNAKE' | 'ALTERNATE';

/** Which team (0 or 1) makes overall pick number `pick` (1-based). */
export function teamOnTheClock(pick: number, settings: { first: number; order: DraftOrder }): number {
  const k = pick - 1;
  if (settings.order === 'ALTERNATE') return (settings.first + k) % 2;
  // Snake: 1-2, 2-1, 1-2...
  const firstOfRound = Math.floor(k / 2) % 2 === 0 ? settings.first : 1 - settings.first;
  return k % 2 === 0 ? firstOfRound : 1 - firstOfRound;
}
