import Link from 'next/link';
import { SiteNav } from '@/components/site';

export default function NotFound() {
  return (
    <>
      <SiteNav />
      <main className="container hero">
        <h1>Nothing here.</h1>
        <p className="lead" style={{ marginTop: 20 }}>That page does not exist. If you were opening a gate, its identifier belongs after a # on the verify page.</p>
        <p style={{ marginTop: 24 }}><Link href="/" className="btn btn--primary">Back to the start</Link></p>
      </main>
    </>
  );
}
