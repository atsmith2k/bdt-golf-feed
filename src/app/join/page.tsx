import { BdtLogo } from '@/components/BdtLogo';
import { JoinForm } from './JoinForm';

export const metadata = { title: 'Join the roster', robots: { index: false, follow: false } };

export default function JoinPage() {
  return (
    <main className="relative z-10 mx-auto max-w-xl px-4 py-10 sm:py-16">
      <div className="mb-6 flex items-center gap-4">
        <BdtLogo className="h-14 w-auto" />
        <div>
          <p className="font-mono text-xs uppercase tracking-widest text-bdt-gold">BDT Golf Network</p>
          <h1 className="font-display text-4xl tracking-wide">Join the roster</h1>
        </div>
      </div>
      <section className="bdt-card border-t-4 border-t-bdt-red p-5 sm:p-7"><JoinForm /></section>
    </main>
  );
}
