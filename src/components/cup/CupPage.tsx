import { BroadcastHeader } from '@/components/BroadcastHeader';
import { NavTabs } from '@/components/NavTabs';
import { Ticker } from '@/components/Ticker';
import { CupNav } from './CupNav';

/** The frame every public Ryder Cup page shares. */
export function CupPage({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col">
      <BroadcastHeader />
      <NavTabs />
      <main className="relative z-10 flex-1 px-4 md:px-8 py-6 pb-20 w-full max-w-5xl mx-auto">
        <CupNav />
        {children}
      </main>
      <div className="sticky bottom-0 z-20">
        <Ticker />
      </div>
    </div>
  );
}
