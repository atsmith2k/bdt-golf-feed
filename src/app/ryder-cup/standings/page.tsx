import { CupPage } from '@/components/cup/CupPage';
import { Standings } from '@/components/cup/Standings';

export const metadata = {
  title: 'Ryder Cup standings',
  description: 'Every BDT Ryder Cup player: net points, record, and who still has to play.',
};

export default function StandingsPage() {
  return (
    <CupPage>
      <Standings />
    </CupPage>
  );
}
