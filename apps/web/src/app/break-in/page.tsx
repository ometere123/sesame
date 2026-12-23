import type { Metadata } from 'next';
import { BreakIn } from './view';

export const metadata: Metadata = {
  title: 'Try to break in',
  description: 'Six ways in that must not work, tried for real from your own browser: who refused each one, and the BNB testnet transaction behind it.'
};

export default function Page() {
  return <BreakIn />;
}
