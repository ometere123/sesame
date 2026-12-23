import { redirect } from 'next/navigation';

/** The former address of the joining page. The browser carries the part after the # along. */
export default function Page() {
  redirect('/join');
}
