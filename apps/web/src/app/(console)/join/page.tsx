import type { Metadata } from 'next';
import { Join } from './view';

export const metadata: Metadata = {
  title: 'Join a group',
  description: 'Join with the invitation you were sent. No account, no email and no name.'
};
export default function Page() {
  return <Join />;
}
