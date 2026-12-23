import type { Metadata } from 'next';
import { NewGate } from './view';

export const metadata: Metadata = { title: 'New group' };
export default function Page() {
  return <NewGate />;
}
