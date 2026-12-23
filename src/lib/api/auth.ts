// src/lib/api/auth.ts
//
// GHIN authentication token manager.
//
// Lifecycle:
//   - bootstrapGhinAuth() is called once at server startup to acquire a token
//     using the GHIN_USERNAME / GHIN_PASSWORD env vars. The result is logged
//     so misconfiguration shows up immediately in the server output instead
//     of failing later inside an unrelated request.
//   - Requests share a single login when the cache is cold or expired.
//   - A rejected token triggers one retry. Failed logins are rate limited.

import { cleanEnv } from '@/lib/env';

const GHIN_LOGIN_URL = 'https://api2.ghin.com/api/v1/golfer_login.json';

// Refresh slightly before the server says the token expires so a request
// in-flight near the boundary doesn't race with expiry.
const EXPIRY_SAFETY_MS = 60_000;
// Fallback when the server doesn't return token_expires.
const DEFAULT_TTL_MS = 60 * 60 * 1000;
// Back off after an unsuccessful automatic login.
const AUTO_REFRESH_COOLDOWN_MS = 60_000;

interface CachedToken {
  token: string;
  expiresAt: number; // epoch ms
  acquiredAt: number; // epoch ms
}

// Stash the cache on globalThis so dev-mode HMR / multi-bundle compilation
// (instrumentation.ts vs route handlers vs middleware) share the same token
// state. Module-level variables get duplicated across webpack module graphs
// in Next.js dev; `globalThis` is the only cross-bundle shared address space.
declare global {
  // eslint-disable-next-line no-var
  var __ghinAuth:
    | {
        cached: CachedToken | null;
        inFlight: Promise<CachedToken> | null;
        bootstrapped: boolean;
        retryAfter: number;
      }
    | undefined;
}

const state = (globalThis.__ghinAuth ??= {
  cached: null,
  inFlight: null,
  bootstrapped: false,
  retryAfter: 0,
});

interface GhinLoginResponse {
  // Most current responses nest under `golfer_user`. Some legacy responses
  // place the token at the top level; accept either shape.
  golfer_user?: {
    golfer_user_token?: string;
    token_expires?: string;
  };
  golfer_user_token?: string;
  token_expires?: string;
}

export class GhinAuthError extends Error {
  code: 'AUTH_EXPIRED' | 'AUTH_MISSING' | 'AUTH_FAILED';
  constructor(code: GhinAuthError['code'], message: string) {
    super(message);
    this.name = 'GhinAuthError';
    this.code = code;
  }
}

export interface GhinAuthStatus {
  hasToken: boolean;
  acquiredAt: string | null;
  expiresAt: string | null;
  expiresInSeconds: number | null;
  isExpired: boolean;
  username: string | null;
}

/**
 * Snapshot the current cache without mutating or extending it.
 */
export function getGhinAuthStatus(): GhinAuthStatus {
  const username = cleanEnv(process.env.GHIN_USERNAME) ?? null;
  const cached = state.cached;
  if (!cached) {
    return {
      hasToken: false,
      acquiredAt: null,
      expiresAt: null,
      expiresInSeconds: null,
      isExpired: true,
      username,
    };
  }
  const now = Date.now();
  const isExpired = cached.expiresAt - EXPIRY_SAFETY_MS <= now;
  return {
    hasToken: true,
    acquiredAt: new Date(cached.acquiredAt).toISOString(),
    expiresAt: new Date(cached.expiresAt).toISOString(),
    expiresInSeconds: Math.max(0, Math.round((cached.expiresAt - now) / 1000)),
    isExpired,
    username,
  };
}

/** Acquire a usable token, joining any login already in progress. */
export async function getGhinAuthTokenOrThrow(): Promise<string> {
  const cached = state.cached;
  if (cached && cached.expiresAt - EXPIRY_SAFETY_MS > Date.now()) return cached.token;
  if (!state.inFlight && Date.now() < state.retryAfter) {
    throw new GhinAuthError('AUTH_FAILED', 'GHIN login failed. Retry in a minute or refresh in the CMS.');
  }
  await refreshGhinAuthToken();
  const fresh = state.cached;
  if (!fresh || fresh.expiresAt - EXPIRY_SAFETY_MS <= Date.now()) {
    throw new GhinAuthError('AUTH_EXPIRED', 'GHIN returned an expired token.');
  }
  return fresh.token;
}

/**
 * Share one login across startup, manual refresh, scheduled sync and requests.
 */
export async function refreshGhinAuthToken(): Promise<GhinAuthStatus> {
  if (state.inFlight) {
    await state.inFlight;
    return getGhinAuthStatus();
  }
  state.inFlight = login()
    .then((value) => {
      if (value.expiresAt - EXPIRY_SAFETY_MS <= Date.now()) {
        throw new GhinAuthError('AUTH_EXPIRED', 'GHIN returned an expired token.');
      }
      state.cached = value;
      state.retryAfter = 0;
      return value;
    })
    .catch((err) => {
      state.retryAfter = Date.now() + AUTO_REFRESH_COOLDOWN_MS;
      if (err instanceof GhinAuthError) throw err;
      throw new GhinAuthError('AUTH_FAILED', 'Unable to contact GHIN for login.');
    })
    .finally(() => {
      state.inFlight = null;
    });
  await state.inFlight;
  return getGhinAuthStatus();
}

/**
 * Run a one-time login at server boot. Logs success/failure but does not
 * throw, so a misconfigured GHIN credential pair doesn't crash the process.
 * Requests can retry a failed bootstrap after the cooldown.
 */
export async function bootstrapGhinAuth(): Promise<void> {
  if (state.bootstrapped) return;
  state.bootstrapped = true;
  const username = cleanEnv(process.env.GHIN_USERNAME);
  const password = cleanEnv(process.env.GHIN_PASSWORD);
  if (!username || !password) {
    // eslint-disable-next-line no-console
    console.warn(
      '[ghin-auth] GHIN_USERNAME / GHIN_PASSWORD not set. Configure them and refresh from /admin to enable live data.',
    );
    return;
  }
  try {
    const status = await refreshGhinAuthToken();
    // eslint-disable-next-line no-console
    console.log(
      `[ghin-auth] Bootstrap successful. Token expires at ${status.expiresAt}.`,
    );
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[ghin-auth] Bootstrap failed:', err instanceof Error ? err.message : err);
  }
}

async function login(): Promise<CachedToken> {
  const username = cleanEnv(process.env.GHIN_USERNAME);
  const password = cleanEnv(process.env.GHIN_PASSWORD);

  if (!username || !password) {
    throw new GhinAuthError(
      'AUTH_MISSING',
      'GHIN credentials missing. Set GHIN_USERNAME and GHIN_PASSWORD in your environment.',
    );
  }

  const res = await fetch(GHIN_LOGIN_URL, {
    method: 'POST',
    signal: AbortSignal.timeout(15_000),
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'BDTGolfNetwork/1.0',
    },
    body: JSON.stringify({
      user: {
        email_or_ghin: username,
        password,
        remember_me: true,
      },
      token: 'nonblank',
    }),
    cache: 'no-store',
  });

  if (!res.ok) {
    const detail = await safeReadError(res);
    if (res.status === 400 && detail?.errors?.digital_profile?.[0]) {
      const e = detail.errors.digital_profile[0];
      throw new GhinAuthError(
        'AUTH_FAILED',
        `GHIN authentication failed: ${e.top_line ?? 'invalid credentials'}${
          e.body_line1 ? ` — ${e.body_line1}` : ''
        }`,
      );
    }
    throw new GhinAuthError(
      'AUTH_FAILED',
      `GHIN authentication failed (${res.status} ${res.statusText}).`,
    );
  }

  const data = (await res.json()) as GhinLoginResponse;
  const token = data.golfer_user?.golfer_user_token ?? data.golfer_user_token;
  if (!token) {
    throw new GhinAuthError('AUTH_FAILED', 'GHIN login response did not contain a token.');
  }

  const expiresIso = data.golfer_user?.token_expires ?? data.token_expires;
  const parsed = expiresIso ? Date.parse(expiresIso) : NaN;
  const expiresAt = Number.isFinite(parsed) ? parsed : Date.now() + DEFAULT_TTL_MS;

  return { token, expiresAt, acquiredAt: Date.now() };
}

async function safeReadError(res: Response): Promise<any> {
  try {
    const ct = res.headers.get('content-type') ?? '';
    if (ct.includes('application/json')) return await res.json();
    return { message: await res.text() };
  } catch {
    return null;
  }
}

/**
 * Helper for surfacing the GHIN error in HTTP responses with a useful status.
 */
export function ghinAuthErrorToHttp(err: unknown): { status: number; message: string; code: string } | null {
  if (err instanceof GhinAuthError) {
    const status = err.code === 'AUTH_FAILED' ? 502 : 503;
    return { status, message: err.message, code: err.code };
  }
  return null;
}

/** Ignore a late 401 if another request already replaced the rejected token. */
export function invalidateGhinTokenCache(rejected: string): void {
  if (state.cached?.token !== rejected) return;
  state.cached = null;
}
