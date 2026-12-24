import type { Metadata } from 'next';
import { GateDetail } from './view';

export const metadata: Metadata = { title: 'Manage a group' };
export default function Page() {
  return <GateDetail />;
}
