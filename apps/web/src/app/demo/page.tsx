import type { Metadata } from 'next';
import { Demo } from './view';

export const metadata: Metadata = {
  title: 'Guided demo',
  description: 'Try Saesame as a member: a fictional credential, a real zero-knowledge proof, real Nym routing and real BNB testnet transactions. No wallet and nothing to install.'
};

export default function DemoPage() {
  return <Demo />;
}
