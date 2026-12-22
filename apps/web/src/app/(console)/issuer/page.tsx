import type { Metadata } from 'next';
import { Overview } from './view';

export const metadata: Metadata = { title: 'Issuer overview' };
export default function Page() {
  return <Overview />;
}
