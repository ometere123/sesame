import type { Metadata } from 'next';
import { Activity } from './view';

export const metadata: Metadata = { title: 'Activity' };
export default function Page() {
  return <Activity />;
}
