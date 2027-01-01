'use client';

import { useState } from 'react';
import useSWR, { mutate } from 'swr';
import { fieldClass, primary, RosterFields, secondary } from '@/components/RosterFields';

interface Player {
  id: string;
  firstName: string;
  lastName: string;
  fullName: string;
  email: string | null;
  club: string | null;
  handicapIndex: string;
  ghinNumber: string | null;
  active: boolean;
  lastSyncedAt: string;
}

interface Application {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  club: string | null;
  handicapIndex: string | null;
  ghinNumber: string | null;
  state: 'pending' | 'invited';
  expiresAt: string;
  expired: boolean;
  submittedAt: string | null;
}

const endpoint = '/api/golfers/requests';
const tabs = ['Roster', 'Add by GHIN', 'Add manually', 'Invitations', 'Review'] as const;
type Tab = typeof tabs[number];

async function request(url: string, body?: object, method = body ? 'POST' : 'GET') {
  const res = await fetch(url, {
    method, headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined, cache: 'no-store',
  });
  const data = await res.json().catch(() => null);
  if (res.status === 401) throw new Error('Your session expired. Sign in again.');
  if (!res.ok || !data) throw new Error(data?.error || 'Could not reach the roster. Please retry.');
  return data;
}

const load = (url: string) => request(url);
const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export function RosterConsole() {
  const roster = useSWR<{ golfers: Player[] }>('/api/golfers', load, { refreshInterval: 30000 });
  const inbox = useSWR<{ requests: Application[]; mailReady: boolean }>(endpoint, load, { refreshInterval: 30000 });
  const [tab, setTab] = useState<Tab>('Roster');
  const [editing, setEditing] = useState<Player | null>(null);
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const players = roster.data?.golfers ?? [];
  const all = inbox.data?.requests ?? [];
  const pending = all.filter(r => r.state === 'pending');
  const sent = all.filter(r => r.state === 'invited');
  const manual = players.filter(p => !p.ghinNumber).length;
  const inactive = players.filter(p => !p.active).length;
  const visible = players.filter(p =>
    (!filter ||
      (filter === 'active'
        ? p.active
        : filter === 'inactive'
          ? !p.active
          : filter === 'manual'
            ? !p.ghinNumber
            : Boolean(p.ghinNumber))) &&
    [p.fullName, p.email, p.ghinNumber, p.club].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  );

  function select(next: Tab) {
    setEditing(null);
    setNotice(null);
    setTab(next);
  }

  async function run(label: string, job: () => Promise<string>, back = false) {
    setBusy(label);
    setNotice(null);
    try {
      const text = await job();
      if (back) { select('Roster'); setFilter(''); setQuery(''); }
      setNotice({ text });
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : 'Please try again.', error: true });
    } finally {
      setBusy('');
      void roster.mutate();
      void inbox.mutate();
      void mutate('/api/cup/admin/golfers');
      void mutate('/api/roster');
    }
  }

  async function action(body: object) {
    return (await request(endpoint, body)).message;
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    if (tab === 'Add by GHIN') {
      void run('Looking up golfer', async () => {
        const { result } = await request('/api/golfers', data);
        return (result.isNewGolfer ? 'Added ' : 'Already on roster. Synced ') + result.fullName + '.';
      }, true);
    } else if (tab === 'Invitations') {
      void run('Sending invitation', async () => {
        const result = await action({ action: 'invite', ...data });
        form.reset();
        return result;
      });
    } else {
      void run('Saving golfer', () => action({ action: editing ? 'edit' : 'create', id: editing?.id, ...data }), true);
    }
  }

  function decide(r: Application, choice: 'approve' | 'decline' | 'resend' | 'cancel') {
    const prompts = {
      approve: 'Publish this profile and grant player access to ' + r.email + '?',
      decline: 'Decline the request from ' + r.email + '?',
      resend: 'Send a new link to ' + r.email + '? The old link will stop working.',
      cancel: 'Cancel the invitation for ' + r.email + '?',
    };
    if (confirm(prompts[choice])) void run('Updating request', () => action({ action: choice, id: r.id }));
  }

  function toggleActive(p: Player) {
    if (p.active && !confirm('Deactivate ' + p.fullName + '? They will be excluded from the public roster, GHIN sync and the draft, and can be reactivated anytime.')) return;
    void run(
      p.active ? 'Deactivating golfer' : 'Activating golfer',
      () => action({ action: p.active ? 'deactivate' : 'activate', id: p.id }),
    );
  }

  function remove(p: Player) {
    if (!confirm('Remove ' + p.fullName + '? This permanently deletes their profile, sign-in access and associated data.')) return;
    void run('Removing golfer', async () => {
      if (!p.ghinNumber) return action({ action: 'remove', id: p.id });
      await request('/api/golfers/' + encodeURIComponent(p.ghinNumber), undefined, 'DELETE');
      return 'Removed ' + p.fullName + '.';
    });
  }

  function sync(kind: 'sync' | 'backfill', number?: string) {
    void run(kind === 'sync' ? 'Syncing GHIN' : 'Restoring feed events', async () => {
      const data = await request('/api/' + kind + (number ? '/' + encodeURIComponent(number) : ''), {});
      if (number) return kind === 'sync' ? 'Synced ' + data.result.fullName + '.' : 'Feed backfill complete.';
      return (kind === 'sync' ? 'Synced ' : 'Backfilled ') + data.results.length + ' GHIN golfers.';
    });
  }

  return (
    <section className="bdt-card min-w-0 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl tracking-[0.2em]"><span className="bdt-rule" />ROSTER</h2>
        <div className="flex gap-3 text-xs font-mono text-bdt-muted">
          <span>{players.length - inactive} active</span>
          {inactive > 0 && <span>{inactive} inactive</span>}
          <span>{players.length - manual} GHIN</span>
          <span>{manual} manual</span>
        </div>
      </header>
      <fieldset disabled={!!busy} className="min-w-0">
        <nav aria-label="Roster tools" className="my-5 flex flex-wrap gap-1 border-b border-bdt-border">
          {tabs.map(t => (
            <button key={t} aria-pressed={t === tab} onClick={() => select(t)}
              className={'border-b-2 px-3 py-3 text-sm font-semibold ' + (tab === t ? 'border-bdt-red text-white' : 'border-transparent text-bdt-muted hover:text-white')}>
              {t}{t === 'Review' && <span className="ml-1.5 rounded bg-bdt-gold px-1.5 text-bdt-bg">{pending.length}</span>}
            </button>
          ))}
        </nav>
        {(roster.error || inbox.error) && <p role="alert" className="mb-3 text-rose-200">{(roster.error || inbox.error).message}</p>}
        {(busy || notice) && <p role="status" className={'mb-4 rounded bg-bdt-bg/60 p-3 text-sm ' + (notice?.error ? 'text-rose-200' : 'text-bdt-gold')}>{busy ? busy + '…' : notice?.text}</p>}
        {tab === 'Roster' && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <input aria-label="Search roster" type="search" className={fieldClass + ' mt-0 flex-1 basis-52'} placeholder="Search name, club, email or GHIN" value={query} onChange={e => setQuery(e.target.value)} />
              <select aria-label="Roster source" className="rounded border border-bdt-border bg-bdt-bg p-3 text-sm" value={filter} onChange={e => setFilter(e.target.value)}>
                <option value="">All players</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="ghin">GHIN</option>
                <option value="manual">Manual</option>
              </select>
            </div>
            <div className="my-3 flex flex-wrap items-center gap-2">
              <span className="mr-auto text-xs text-bdt-muted">{visible.length} players shown</span>
              <button className={secondary} onClick={() => sync('sync')}>Sync all GHIN</button>
              <button className={secondary} onClick={() => sync('backfill')}>Backfill feed</button>
            </div>
            {!visible.length && <p className="py-6 text-center text-bdt-muted">{roster.isLoading ? 'Loading roster…' : 'No matching players.'}</p>}
            <ul className="max-h-[42rem] overflow-y-auto pr-1">
              {visible.map(p => (
                <li key={p.id} className={'flex flex-wrap items-center gap-3 border-t border-bdt-border/70 py-4' + (p.active ? '' : ' opacity-70')}>
                  <div className="min-w-0 flex-1 basis-52 break-words">
                    <a className="text-base font-semibold text-white hover:underline" href={'/roster/' + encodeURIComponent(p.ghinNumber ?? 'manual-' + p.id)}>{p.fullName}</a>
                    {!p.active && <span className="ml-2 rounded bg-bdt-border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-bdt-muted">Inactive</span>}
                    <p className="mt-1 text-xs text-bdt-muted">{p.ghinNumber ? 'GHIN ' + p.ghinNumber + ' · Synced ' + date(p.lastSyncedAt) : 'Manual'}{p.club && ' · ' + p.club}</p>
                    {p.email && <p className="mt-1 text-xs text-bdt-muted">{p.email}</p>}
                  </div>
                  <span className="min-w-12 text-right font-mono text-lg text-bdt-gold" title="Handicap index">{p.handicapIndex}</span>
                  <div className="flex flex-wrap gap-2">
                    {p.ghinNumber ? <>
                      <button className={secondary} onClick={() => sync('sync', p.ghinNumber!)}>Sync</button>
                      <button className={secondary} onClick={() => sync('backfill', p.ghinNumber!)}>Backfill</button>
                    </> : <button className={secondary} onClick={() => { select('Add manually'); setEditing(p); }}>Edit</button>}
                    <button className={secondary} onClick={() => toggleActive(p)}>{p.active ? 'Deactivate' : 'Activate'}</button>
                    <button className="px-2 py-2 text-xs text-rose-200 hover:underline" onClick={() => remove(p)}>Remove</button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
        {tab === 'Add by GHIN' && <form onSubmit={submit} className="space-y-4">
          <label className="block text-sm">GHIN number<input required name="ghinNumber" inputMode="numeric" maxLength={64} className={fieldClass} /></label>
          <p className="text-sm text-bdt-muted">Import the golfer’s profile, scores and handicap history. Existing players will be synced.</p>
          <button className={primary}>Import from GHIN</button>
        </form>}
        {tab === 'Add manually' && <form onSubmit={submit} key={editing?.id ?? 'create'} className="space-y-4">
          <h3 className="text-lg font-semibold">{editing ? 'Edit ' + editing.fullName : 'New manual golfer'}</h3>
          <RosterFields golfer={editing ?? undefined} />
          <p className="text-xs text-bdt-muted">Manual profiles skip GHIN sync. Manage sign-in email and roles in the Ryder Cup controls below.</p>
          <button className={primary}>{editing ? 'Save changes' : 'Add to roster'}</button>
          <button className={secondary + ' ml-2'} type="button" onClick={() => select('Roster')}>Cancel</button>
        </form>}
        {tab === 'Invitations' && <>
          <form onSubmit={submit} className="space-y-3">
            <p className="text-sm text-bdt-muted">Send a private form by email. Players have seven days to submit, with or without a GHIN number.</p>
            <label className="block text-sm">Player email<input required name="email" type="email" maxLength={254} autoComplete="off" className={fieldClass} /></label>
            <button disabled={!inbox.data?.mailReady} className={primary}>Send invitation</button>
            {inbox.data && !inbox.data.mailReady && <p className="text-rose-200">Email delivery is unavailable. Check Ash10 mail settings and the site URL.</p>}
          </form>
          <h3 className="mb-3 mt-6 font-semibold">Awaiting a response ({sent.length})</h3>
          {sent.map(r => <div key={r.id} className="flex flex-wrap items-center gap-3 border-t border-bdt-border py-3 text-sm">
            <div className="mr-auto break-all">{r.email}<p className="text-xs text-bdt-muted">{r.expired ? 'Expired' : 'Expires ' + date(r.expiresAt)}</p></div>
            <button className={secondary} disabled={!inbox.data?.mailReady} onClick={() => decide(r, 'resend')}>Resend</button>
            <button className={secondary} onClick={() => decide(r, 'cancel')}>Cancel invite</button>
          </div>)}
        </>}
        {tab === 'Review' && <>
          {!pending.length && <p className="py-6 text-center text-bdt-muted">{inbox.isLoading ? 'Loading requests…' : 'No requests awaiting approval.'}</p>}
          {pending.map(r => <article key={r.id} className="mb-3 rounded border border-bdt-border bg-bdt-bg/50 p-4">
            <p className="text-xs text-bdt-gold">{r.submittedAt && date(r.submittedAt)} · {r.ghinNumber ? 'GHIN ' + r.ghinNumber : 'Manual'}</p>
            <h3 className="mt-2 break-words text-xl font-semibold">{r.firstName} {r.lastName}</h3>
            <p className="break-all text-sm">{r.email}</p>
            <p className="my-3 text-sm text-bdt-muted">{r.club || 'No club'} · Index {r.handicapIndex || 'NH'}</p>
            {r.ghinNumber && <p className="mb-3 text-xs text-bdt-muted">Verify this number belongs to the applicant. Approval imports their public details from GHIN, or adds them as a manual golfer if the number is not found.</p>}
            <button className={primary} onClick={() => decide(r, 'approve')}>Approve and add</button>
            <button className={secondary + ' ml-2'} onClick={() => decide(r, 'decline')}>Decline</button>
          </article>)}
        </>}
      </fieldset>
    </section>
  );
}
