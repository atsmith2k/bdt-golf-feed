import { CupPage } from '@/components/cup/CupPage';
import { DatesPoll } from '@/components/cup/DatesPoll';

export const metadata = {
  title: 'Ryder Cup dates',
  robots: { index: false, follow: false },
};

export default function DatesPage() {
  return (
    <CupPage>
      <DatesPoll />
    </CupPage>
  );
}
