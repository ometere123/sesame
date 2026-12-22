import type { Metadata } from 'next';
import { Gates } from './view';

export const metadata: Metadata = { title: 'Gates' };
export default function Page() {
  return <Gates />;
}
