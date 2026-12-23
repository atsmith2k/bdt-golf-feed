'use client';

import { RosterConsole } from './RosterConsole';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { GhinAuthPanel } from './GhinAuthPanel';

export function AdminControls() {
  const router = useRouter();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [headline, setHeadline] = useState('');
  const [details, setDetails] = useState('');
  const [importance, setImportance] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('HIGH');

  async function publishAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    setBusyKey('announce');
    setMessage(null);
    try {
      const res = await fetch('/api/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          headline: headline.trim(),
          details: details.trim() || null,
          importance,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'Failed to post announcement');
      setHeadline('');
      setDetails('');
      setMessage({ kind: 'ok', text: 'Announcement published to feed.' });
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Failed' });
    } finally {
      setBusyKey(null);
    }
  }

  async function logout() {
    await fetch('/api/auth', { method: 'DELETE' });
    router.replace('/admin/login');
  }

  const inputClass =
    'bg-bdt-bg border border-bdt-border px-3 py-2 font-mono text-white focus:border-bdt-red outline-none';

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[1.4fr_1fr] gap-6">
      <RosterConsole />
      <div className="flex flex-col gap-6">
        <div className="flex justify-end"><button onClick={logout} className="text-sm text-bdt-muted hover:text-white">Sign out</button></div>
        <GhinAuthPanel />
        <section className="bdt-card p-5 flex flex-col gap-4">
          <h2 className="font-display tracking-[0.25em] text-xl text-bdt-cream">
            <span className="bdt-rule" />
            BREAKING NEWS
          </h2>
          <p className="text-xs font-mono text-bdt-muted">
            Inject a manual announcement into the live feed and ticker.
          </p>
          {message && <p role="status" className={message.kind === 'err' ? 'text-rose-200' : 'text-bdt-gold'}>{message.text}</p>}
          <form onSubmit={publishAnnouncement} className="flex flex-col gap-3">
            <input
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              placeholder="Headline"
              maxLength={240}
              required
              className={inputClass}
            />
            <textarea
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="Details (optional)"
              maxLength={500}
              rows={3}
              className={inputClass}
            />
            <label className="text-xs font-mono uppercase tracking-widest text-bdt-muted">
              Importance
            </label>
            <select
              value={importance}
              onChange={(e) => setImportance(e.target.value as typeof importance)}
              className={inputClass}
            >
              <option value="LOW">Low</option>
              <option value="MEDIUM">Medium</option>
              <option value="HIGH">High</option>
              <option value="CRITICAL">Critical</option>
            </select>
            <button
              type="submit"
              disabled={busyKey === 'announce' || headline.trim().length < 3}
              className="bg-bdt-red text-white px-4 py-2 font-display tracking-[0.25em] disabled:opacity-50 hover:bg-bdt-redDeep transition-colors"
            >
              {busyKey === 'announce' ? 'Publishing…' : 'Publish to Feed'}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
