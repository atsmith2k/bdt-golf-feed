import { PresentationScreen } from '@/components/draft/PresentationScreen';

export const metadata = {
  title: 'Live draft',
  description: 'The BDT Ryder Cup draft, pick by pick.',
};

/** The big screen: open it on whatever is plugged into the projector. */
export default function DraftPage() {
  return <PresentationScreen />;
}
