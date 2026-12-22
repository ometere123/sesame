import type { Metadata } from 'next';
import { Members } from './view';

export const metadata: Metadata = { title: 'Enrolment and revocation' };
export default function Page() {
  return <Members />;
}
