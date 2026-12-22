import type { Metadata } from 'next';
import { Settings } from './view';

export const metadata: Metadata = { title: 'Settings and recovery' };
export default function Page() {
  return <Settings />;
}
