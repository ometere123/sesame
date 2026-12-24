import type { Metadata } from 'next';
import { Members } from './view';

export const metadata: Metadata = { title: 'Members and invitations' };
export default function Page() {
  return <Members />;
}
