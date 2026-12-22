import type { Metadata } from 'next';
import { Credentials } from './view';

export const metadata: Metadata = { title: 'Credential' };
export default function Page() {
  return <Credentials />;
}
