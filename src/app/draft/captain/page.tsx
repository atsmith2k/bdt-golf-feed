import { CaptainDevice } from '@/components/draft/CaptainDevice';

export const metadata = {
  title: 'Make your picks',
  robots: { index: false, follow: false },
};

/** Where a team's join link leads (/draft/captain#token). */
export default function CaptainPage() {
  return <CaptainDevice />;
}
