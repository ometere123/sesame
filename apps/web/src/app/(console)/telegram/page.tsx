import type { Metadata } from 'next';
import { Telegram } from './view';

export const metadata: Metadata = { title: 'Join the Telegram group' };
export default function Page() {
  return <Telegram />;
}
