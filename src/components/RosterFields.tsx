export const fieldClass = 'mt-1.5 w-full min-w-0 rounded border border-bdt-border bg-bdt-bg px-3 py-2.5 text-base text-white placeholder:text-bdt-muted focus:border-bdt-gold focus:outline-none';
export const primary = 'rounded bg-bdt-red px-4 py-2.5 text-sm font-semibold text-white hover:bg-bdt-redDeep disabled:opacity-50';
export const secondary = 'rounded border border-bdt-muted/60 px-3 py-2 text-xs font-semibold text-bdt-cream hover:bg-bdt-panelAlt disabled:opacity-50';

interface Fields {
  firstName: string;
  lastName: string;
  club: string | null;
  handicapIndex: string;
}

export function RosterFields({ golfer, join = false }: { golfer?: Fields; join?: boolean }) {
  return (
    <div className="grid gap-3 text-sm font-medium sm:grid-cols-2">
      <label>First name
        <input name="firstName" autoComplete="given-name" required maxLength={64} defaultValue={golfer?.firstName} className={fieldClass} />
      </label>
      <label>Last name
        <input name="lastName" autoComplete="family-name" required maxLength={64} defaultValue={golfer?.lastName} className={fieldClass} />
      </label>
      <label>Home club <span className="text-bdt-muted">(optional)</span>
        <input name="club" maxLength={100} defaultValue={golfer?.club ?? ''} className={fieldClass} />
      </label>
      <label>Handicap index <span className="text-bdt-muted">(optional)</span>
        <input name="handicapIndex" maxLength={6} placeholder="14.2 or +1.0" defaultValue={golfer?.handicapIndex === 'NH' ? '' : golfer?.handicapIndex} className={fieldClass} />
      </label>
      {join ? (
        <label className="sm:col-span-2">GHIN number <span className="text-bdt-muted">(optional)</span>
          <input name="ghinNumber" inputMode="numeric" maxLength={64} className={fieldClass} />
          <span className="mt-2 block text-xs leading-relaxed text-bdt-muted">If provided, GHIN supplies your public name, club, index and scoring history.</span>
        </label>
      ) : !golfer && (
        <label className="sm:col-span-2">Sign-in email <span className="text-bdt-muted">(optional)</span>
          <input name="email" type="email" maxLength={254} autoComplete="off" className={fieldClass} />
        </label>
      )}
    </div>
  );
}
