import clsx from 'clsx';
import { formatCupPoints, type CupStateDTO } from '@/types/cup';

/** The score, large. Before the final day it is the regular season's. */
export function CupScoreboard({ state }: { state: CupStateDTO }) {
  const { score, season, teams } = state;
  if (!score || !season) return null;
  const [a, b] = score.total;
  const leader = a === b ? null : a > b ? 0 : 1;
  const bonusTeam = score.headStart[0] ? 0 : score.headStart[1] ? 1 : null;
  const bonus = bonusTeam === null ? 0 : score.headStart[bonusTeam];

  let status: string;
  if (score.winner !== null) status = `${teams[score.winner].name} win the cup`;
  else if (score.playoff) status = 'Level on everything: a playoff decides the cup';
  else if (!season.finalStarted && teams[0].record.played === 0) status = 'No matches played yet';
  else if (leader === null) status = 'All square';
  else status = `${teams[leader].name} lead by ${formatCupPoints(Math.abs(a - b))}`;

  const notes = season.finalStarted
    ? [
        bonusTeam === null
          ? 'No head start'
          : `Includes a ${formatCupPoints(bonus)}-point head start for ${teams[bonusTeam].name}`,
        `Regular season ${formatCupPoints(score.season[0])}–${formatCupPoints(score.season[1])}`,
        ...(score.remaining > 0 ? [`${formatCupPoints(score.remaining)} points still to play for`] : []),
      ]
    : bonusTeam === null
      ? []
      : [`${teams[bonusTeam].name} would start the final day ${formatCupPoints(bonus)} up`];

  return (
    <section className="bdt-card overflow-hidden" aria-label="Ryder Cup score">
      <h2 className="px-4 md:px-6 pt-4 text-center text-sm text-bdt-muted">
        {season.finalStarted ? 'Final day' : 'Regular season'}
      </h2>
      <div className="grid grid-cols-2 items-end gap-4 px-4 md:px-6 pb-4">
        {teams.map((team, i) => (
          <div
            key={team.id}
            className={clsx('flex flex-col gap-2 min-w-0', i === 0 ? 'items-start' : 'items-end text-right')}
          >
            <span className="font-display tracking-[0.08em] text-xl md:text-3xl text-white leading-tight break-words">
              {team.name}
            </span>
            <span
              className="font-display text-6xl md:text-8xl leading-none text-white px-4 py-1 rounded-sm"
              style={{ backgroundColor: team.color }}
            >
              {formatCupPoints(score.total[i])}
            </span>
          </div>
        ))}
      </div>
      <div className="h-2 flex" aria-hidden="true">
        <div style={{ width: `${a + b > 0 ? (a / (a + b)) * 100 : 50}%`, backgroundColor: teams[0].color }} />
        <div className="flex-1" style={{ backgroundColor: teams[1].color }} />
      </div>
      <div className="px-4 md:px-6 py-3">
        <p className={clsx('text-lg font-semibold', score.winner !== null ? 'text-bdt-gold' : 'text-white')}>
          {status}
        </p>
        {notes.length > 0 && <p className="text-sm text-bdt-cream/80">{notes.join('. ')}.</p>}
      </div>
    </section>
  );
}
