'use client';

import Link from 'next/link';
import useSWR from 'swr';
import type { DraftResponse } from '@/types/draft';
import { requestJson } from './useDraft';

/** Points the Ryder Cup page at the real draft while there is one to watch. */
export function DraftBanner() {
  const { data } = useSWR('/api/draft', (url: string) => requestJson<DraftResponse>(url), {
    refreshInterval: 20_000,
  });
  const draft = data?.draft;
  if (!draft || draft.mode !== 'REAL') return null;
  return (
    <Link
      href="/draft"
      className="flex items-center justify-between gap-4 rounded-md bg-bdt-red text-white px-5 py-4 hover:bg-bdt-redDeep transition-colors"
    >
      <span className="font-display tracking-[0.06em] text-2xl leading-none">
        {draft.status === 'LOBBY'
          ? 'The draft starts soon'
          : draft.status === 'COMPLETE'
            ? 'The teams are set'
            : 'The draft is live'}
      </span>
      <span className="font-semibold underline underline-offset-4 whitespace-nowrap">Watch the board</span>
    </Link>
  );
}
