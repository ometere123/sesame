import type { Metadata } from 'next';
import { Gates } from './view';

export const metadata: Metadata = { title: 'Groups' };
export default function Page() {
  return <Gates />;
}
