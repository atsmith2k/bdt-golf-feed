import { CupPage } from '@/components/cup/CupPage';
import { FinalDay } from '@/components/cup/FinalDay';

export const metadata = {
  title: 'Ryder Cup final day',
  description: 'The final day of the BDT Ryder Cup: tee times, pairings and the score.',
};

export default function FinalDayPage() {
  return (
    <CupPage>
      <FinalDay />
    </CupPage>
  );
}
