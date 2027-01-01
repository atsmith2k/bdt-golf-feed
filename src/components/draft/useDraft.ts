'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { DraftResponse } from '@/types/draft';

const POLL_MS = 1000;
const TIMEOUT_MS = 6000;

export class RequestError extends Error {
  constructor(
    message: string,
    /** HTTP status, or 0 when the server was not reached. */
    public status: number,
  ) {
    super(message);
  }
}

export async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  let json: unknown;
  try {
    res = await fetch(url, {
      ...init,
      cache: 'no-store',
      // Missing on iOS 15 and older, which then waits for the browser's own limit.
      signal: AbortSignal.timeout?.(TIMEOUT_MS),
    });
    json = await res.json();
  } catch {
    throw new RequestError('No answer from the server. Check your connection and try again.', 0);
  }
  if (!res.ok) {
    throw new RequestError((json as { error?: string }).error ?? 'Something went wrong.', res.status);
  }
  return json as T;
}

export interface DraftFeed<T> {
  data: T | null;
  /** Server clock minus this device's, in ms. */
  offset: number;
  /** The last few requests failed; what is shown may be out of date. */
  offline: boolean;
  /** The server refused (a dead link, signed out), as opposed to not answering. */
  refused: string | null;
  /** Send a change and show the state it answers with. Rejects on failure. */
  send: (request: () => Promise<T>) => Promise<void>;
}

/**
 * Keep a screen in step with the draft by asking every second. Polling instead
 * of a held-open connection: a phone that locks or changes network, or a server
 * restart, is put right by the next request with nothing to re-establish.
 *
 * `load` must be stable. `onChange` sees each new state with the one before.
 */
export function useDraft<T extends DraftResponse>(
  load: () => Promise<T>,
  onChange?: (next: T, previous: T | null) => void,
): DraftFeed<T> {
  const [view, setView] = useState<{ data: T; offset: number } | null>(null);
  const [failures, setFailures] = useState(0);
  const [refused, setRefused] = useState<string | null>(null);

  const started = useRef(0);
  const shown = useRef(0);
  const latest = useRef<T | null>(null);
  const changed = useRef(onChange);
  useEffect(() => {
    changed.current = onChange;
  }, [onChange]);

  const run = useCallback(async (request: () => Promise<T>) => {
    const turn = ++started.current;
    const data = await request();
    // An answer to an older question than the one on screen: a poll that was
    // already on its way when a pick was sent, say.
    if (turn < shown.current) return;
    shown.current = turn;
    const previous = latest.current;
    latest.current = data;
    setView({ data, offset: data.serverNow - Date.now() });
    setFailures(0);
    setRefused(null);
    changed.current?.(data, previous);
  }, []);

  useEffect(() => {
    let stopped = false;
    let busy = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      if (busy || stopped) return;
      busy = true;
      clearTimeout(timer);
      try {
        await run(load);
      } catch (err) {
        if (!stopped) {
          const status = err instanceof RequestError ? err.status : 0;
          if (status >= 400 && status < 500) setRefused((err as Error).message);
          else setFailures((n) => n + 1);
        }
      }
      busy = false;
      if (!stopped) timer = setTimeout(poll, POLL_MS);
    };
    const wake = () => {
      if (document.visibilityState === 'visible') void poll();
    };
    void poll();
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    };
  }, [load, run]);

  return { data: view?.data ?? null, offset: view?.offset ?? 0, offline: failures >= 2, refused, send: run };
}

/** Stop the screen going to sleep while the page is open, where supported. */
export function useWakeLock() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let stopped = false;
    const acquire = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        lock = await navigator.wakeLock.request('screen');
        if (stopped) void lock.release();
      } catch {
        // Unsupported, or low battery: the device's own timeout applies.
      }
    };
    void acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release().catch(() => {});
    };
  }, []);
}
