'use client';

import { useState } from 'react';
import { primary, RosterFields } from '@/components/RosterFields';

export function JoinForm() {
  const [state, setState] = useState<'ready' | 'sending' | 'sent'>('ready');
  const [error, setError] = useState('');
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = window.location.hash.slice(1);
    if (!token) return setError('Please open the full invitation link in your email.');
    setState('sending');
    setError('');
    try {
      const data = Object.fromEntries(new FormData(event.currentTarget));
      const response = await fetch('/api/join', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, token }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      window.history.replaceState(null, '', '/join');
      setState('sent');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit. Please try again.');
      setState('ready');
    }
  }
  if (state === 'sent') return (
    <div role="status">
      <h2 className="font-display text-2xl text-bdt-gold">Request received</h2>
      <p className="mt-2">Your profile is waiting for admin approval. You can close this page.</p>
    </div>
  );
  return (
    <form onSubmit={submit} className="space-y-5">
      <p className="text-sm leading-relaxed">No GHIN number required. Your invitation email will be your private sign-in address.</p>
      <RosterFields join />
      <p className="text-xs leading-relaxed text-bdt-muted">After approval, your name, club and index will appear on the public roster. Check your details before submitting. Your link works once.</p>
      {error && <p role="alert" className="text-sm text-rose-200">{error}</p>}
      <button className={primary + ' w-full'} disabled={state === 'sending'}>{state === 'sending' ? 'Submitting…' : 'Submit for approval'}</button>
    </form>
  );
}
