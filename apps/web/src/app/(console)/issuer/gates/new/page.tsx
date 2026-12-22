import type { Metadata } from 'next';
import { NewGate } from './view';

export const metadata: Metadata = { title: 'Create a gate' };
export default function Page() {
  return <NewGate />;
}
