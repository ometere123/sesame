import type { Metadata } from 'next';
import { Helpers } from './view';

export const metadata: Metadata = { title: 'Helpers' };
export default function Page() {
  return <Helpers />;
}
