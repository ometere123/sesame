import type { Metadata } from 'next';
import { Organisers } from './view';

export const metadata: Metadata = { title: 'Organisers' };
export default function Page() {
  return <Organisers />;
}
