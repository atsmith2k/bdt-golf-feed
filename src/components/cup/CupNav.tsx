'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import clsx from 'clsx';

const PAGES = [
  { href: '/ryder-cup', label: 'Scoreboard' },
  { href: '/ryder-cup/standings', label: 'Standings' },
  { href: '/ryder-cup/final-day', label: 'Final day' },
  { href: '/ryder-cup/dates', label: 'Dates' },
] as const;

/** Moves between the Ryder Cup's own pages. */
export function CupNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Ryder Cup" className="mb-5">
      <ul className="flex flex-wrap gap-1.5 sm:gap-2">
        {PAGES.map((page) => {
          const on = pathname === page.href;
          return (
            <li key={page.href}>
              <Link
                href={page.href}
                aria-current={on ? 'page' : undefined}
                className={clsx(
                  'block px-2.5 sm:px-4 py-2 rounded-sm border text-sm font-semibold whitespace-nowrap',
                  on
                    ? 'bg-bdt-cream text-bdt-bg border-bdt-cream'
                    : 'border-bdt-border text-bdt-cream hover:border-bdt-borderStrong',
                )}
              >
                {page.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
