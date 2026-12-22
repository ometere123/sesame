import type { Metadata } from 'next';
import { Redeem } from './view';

export const metadata: Metadata = { title: 'Redeem on chain' };
export default function Page() {
  return <Redeem />;
}
