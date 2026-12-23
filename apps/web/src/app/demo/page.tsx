import type { Metadata } from 'next';
import { Demo } from './view';

export const metadata: Metadata = {
  title: 'Guided demo',
  description: 'Be a member without giving your name: a fictional card, a real proof, real Nym routing and real BNB testnet transactions. No wallet and nothing to install.'
};

export default function DemoPage() {
  return <Demo />;
}
