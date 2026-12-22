import type { Metadata } from 'next';
import { GateDetail } from './view';

export const metadata: Metadata = { title: 'Manage gate' };
export default function Page() {
  return <GateDetail />;
}
