'use client';

import useSWR from 'swr';
import type { CupStateDTO, ViewerDTO } from '@/types/cup';

export async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  return json;
}

export async function sendJson<T = unknown>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  return json;
}

/** The cup and who is looking at it, kept fresh. */
export function useCup(refreshMs = 60_000) {
  const cup = useSWR<CupStateDTO>('/api/cup', getJson, { refreshInterval: refreshMs });
  const session = useSWR<{ viewer: ViewerDTO }>('/api/session', getJson, { revalidateOnFocus: false });
  return {
    state: cup.data,
    error: cup.error as Error | undefined,
    reload: cup.mutate,
    viewer: session.data?.viewer ?? null,
  };
}
