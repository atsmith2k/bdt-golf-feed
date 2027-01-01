'use client';

import { useState } from 'react';
import useSWR from 'swr';
import clsx from 'clsx';
import type { DuesDTO } from '@/types/cup';
import { getJson, sendJson } from './useCup';

const URL = '/api/cup/admin/dues';
const INPUT = 'bg-bdt-bg border border-bdt-border rounded-sm px-3 py-2 text-white';
const BUTTON =
  'border border-bdt-cream text-bdt-cream px-3 py-1.5 text-sm rounded-sm disabled:opacity-50 hover:bg-bdt-cream hover:text-bdt-bg transition-colors';
const METHODS = { CASH: 'Cash', VENMO: 'Venmo', OTHER: 'Other' } as const;
type Method = keyof typeof METHODS;

function money(cents: number): string {
  return (cents / 100).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  });
}

/** "$1,250.50" -> 125050, or null when it is not an amount. */
function toCents(text: string): number | null {
  const value = Number(text.replace(/[$,\s]/g, ''));
  return text.trim() !== '' && value > 0 ? Math.round(value * 100) : null;
}

/** Who has paid, what is in the pot and who is owed. A record only: it moves no money. */
export function DuesPanel() {
  const { data, error, mutate } = useSWR<DuesDTO>(URL, getJson);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [dues, setDues] = useState<string | null>(null);
  const [form, setForm] = useState({ golferId: '', amount: '', kind: 'CASH' as Method | 'OWE', note: '' });

  async function act(body: unknown): Promise<boolean> {
    setBusy(true);
    setProblem(null);
    try {
      await mutate(await sendJson<DuesDTO>(URL, 'POST', body), { revalidate: false });
      return true;
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'That did not save.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <p className={error ? 'text-bdt-red' : 'text-bdt-muted'}>{error ? error.message : 'Loading…'}</p>;

  const due = data.duesCents;
  const unpaid = due === null ? [] : data.players.filter((p) => p.paidCents < due);
  const settledUp = due !== null && data.players.length > 0 && unpaid.length === 0;
  const owed = data.entries.filter((e) => !e.settled);
  const duesText = dues ?? (due === null ? '' : String(due / 100));

  async function addEntry(e: React.FormEvent) {
    e.preventDefault();
    const amountCents = toCents(form.amount);
    if (!form.golferId || amountCents === null) {
      setProblem('Choose a golfer and enter an amount.');
      return;
    }
    const saved = await act(
      form.kind === 'OWE'
        ? { action: 'owe', golferId: form.golferId, amountCents, note: form.note }
        : { action: 'paid', golferId: form.golferId, amountCents, method: form.kind },
    );
    if (saved) setForm({ ...form, golferId: '', amount: '', note: '' });
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-bdt-muted">Only admins see this. It keeps the record; it doesn&apos;t move any money.</p>
      {problem && (
        <p role="alert" className="rounded-sm bg-bdt-red text-white px-3 py-2">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div className="flex flex-wrap gap-8">
          <p>
            <span className="block text-sm text-bdt-muted">In the pot</span>
            <span className="text-4xl font-bold text-white">{money(data.potCents)}</span>
          </p>
          {data.owedCents > 0 && (
            <p>
              <span className="block text-sm text-bdt-muted">Of that, owed back</span>
              <span className="text-4xl font-bold text-bdt-gold">{money(data.owedCents)}</span>
            </p>
          )}
        </div>
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const amountCents = toCents(duesText);
            if (duesText.trim() && amountCents === null) setProblem('Enter the dues as an amount, like 100.');
            else void act({ action: 'setDues', amountCents }).then((ok) => ok && setDues(null));
          }}
        >
          <label className="flex flex-col gap-1 text-sm text-bdt-muted">
            Dues per player ($)
            <input inputMode="decimal" value={duesText} onChange={(e) => setDues(e.target.value)} className={`${INPUT} w-28`} />
          </label>
          <button type="submit" disabled={busy} className={`${BUTTON} !py-2`}>
            Save
          </button>
        </form>
      </div>

      {due !== null && (
        <div>
          <h3 className="font-semibold text-white mb-2">{settledUp ? 'Everyone has paid' : `Still to pay (${unpaid.length})`}</h3>
          <ul>
            {unpaid.map((p) => {
              const left = due - p.paidCents;
              return (
                <li key={p.golferId} className="flex flex-wrap items-center justify-between gap-2 py-2 border-t border-bdt-border/60">
                  <span className="text-bdt-cream">
                    {p.fullName}
                    <span className="ml-2 text-sm text-bdt-muted">
                      {money(left)}
                      {p.paidCents > 0 ? ` left, ${money(p.paidCents)} paid` : ''}
                    </span>
                  </span>
                  <span className="flex gap-2">
                    {(['CASH', 'VENMO'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        disabled={busy}
                        aria-label={`${p.fullName} paid ${money(left)}, ${METHODS[m]}`}
                        onClick={() => act({ action: 'paid', golferId: p.golferId, amountCents: left, method: m })}
                        className={BUTTON}
                      >
                        Paid {METHODS[m].toLowerCase()}
                      </button>
                    ))}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {owed.length > 0 && (
        <div>
          <h3 className="font-semibold text-white mb-2">To pay back</h3>
          <ul>
            {owed.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2 border-t border-bdt-border/60">
                <span className="text-bdt-cream">
                  {e.golferName}, {money(e.amountCents)}
                  {e.note && <span className="ml-2 text-sm text-bdt-muted">{e.note}</span>}
                </span>
                <span className="flex gap-2">
                  {(['CASH', 'VENMO'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      disabled={busy}
                      onClick={() => act({ action: 'settle', entryId: e.id, method: m })}
                      className={BUTTON}
                    >
                      Repaid {METHODS[m].toLowerCase()}
                    </button>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <form onSubmit={addEntry} className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm text-bdt-muted">
          Another amount
          <select value={form.golferId} onChange={(e) => setForm({ ...form, golferId: e.target.value })} className={INPUT}>
            <option value="">Choose a golfer</option>
            {data.players.map((p) => (
              <option key={p.golferId} value={p.golferId}>
                {p.fullName}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm text-bdt-muted">
          Amount ($)
          <input
            inputMode="decimal"
            value={form.amount}
            onChange={(e) => setForm({ ...form, amount: e.target.value })}
            className={`${INPUT} w-28`}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm text-bdt-muted">
          What it is
          <select
            value={form.kind}
            onChange={(e) => setForm({ ...form, kind: e.target.value as Method | 'OWE' })}
            className={INPUT}
          >
            <option value="CASH">Paid in, cash</option>
            <option value="VENMO">Paid in, Venmo</option>
            <option value="OTHER">Paid in, other</option>
            <option value="OWE">Owed back to them</option>
          </select>
        </label>
        {form.kind === 'OWE' && (
          <label className="flex flex-col gap-1 text-sm text-bdt-muted">
            What for
            <input value={form.note} maxLength={200} onChange={(e) => setForm({ ...form, note: e.target.value })} className={INPUT} />
          </label>
        )}
        <button type="submit" disabled={busy} className={`${BUTTON} !py-2`}>
          Add
        </button>
      </form>

      {data.entries.length > 0 && (
        <details>
          <summary className="cursor-pointer text-bdt-cream">Every entry ({data.entries.length})</summary>
          <ul className="mt-2">
            {[...data.entries].reverse().map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-3 py-2 border-t border-bdt-border/60 text-sm">
                <span className="text-bdt-cream">
                  {new Date(e.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, {e.golferName}:{' '}
                  {e.direction === 'IN' ? 'paid in' : e.settled ? 'repaid' : 'owed'}
                  {e.method ? `, ${METHODS[e.method].toLowerCase()}` : ''}
                  {e.note ? ` (${e.note})` : ''}
                </span>
                <span className="flex items-center gap-3">
                  <span className={clsx('font-mono', e.direction === 'IN' ? 'text-white' : 'text-bdt-gold')}>
                    {e.direction === 'IN' ? '+' : '−'}
                    {money(e.amountCents)}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (confirm(`Delete this entry (${e.golferName}, ${money(e.amountCents)})? Use this for mistakes.`)) {
                        void act({ action: 'remove', entryId: e.id });
                      }
                    }}
                    className="text-bdt-muted hover:text-bdt-red"
                  >
                    Delete
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
