import type { Metadata } from 'next';
import { Overview } from './view';

export const metadata: Metadata = { title: 'For organisers' };
export default function Page() {
  return <Overview />;
}
