import type { Metadata } from 'next';
import { Access } from './view';

export const metadata: Metadata = { title: 'Protected content' };
export default function Page() {
  return <Access />;
}
