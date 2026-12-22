import type { Metadata } from 'next';
import { Verify } from './view';

export const metadata: Metadata = { title: 'Verify eligibility' };
export default function Page() {
  return <Verify />;
}
