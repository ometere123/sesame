import Link from 'next/link';
import { DEPLOYMENT } from '@/lib/deployment';
import { Brand } from './brand';
import { ThemeToggle } from './theme';

export function SiteNav() {
  return (
    <div className="sitenav">
      <nav className="sitenav__bar" aria-label="Main">
        <Brand />
        <div className="sitenav__links">
          <Link href="/demo" prefetch={false}>Demo</Link>
          <Link href="/developers">Developers</Link>
          <a href={DEPLOYMENT.consumerOrigin} rel="noreferrer">Field Library</a>
          <Link href="/docs">Docs</Link>
          <Link href="/docs/security-model">Security</Link>
          <Link href="/evidence" prefetch={false}>Evidence</Link>
        </div>
        <ThemeToggle />
        <Link href="/verify" prefetch={false} className="btn btn--primary btn--small">
          Launch app <span className="arrow">→</span>
        </Link>
      </nav>
    </div>
  );
}

export function Footer() {
  return (
    <footer className="container footer">
      <div>
        <Brand />
        <p className="muted small" style={{ marginTop: 10, maxWidth: '34ch' }}>Privacy-preserving recurring access. A testnet release: not audited, and not for anything of value.</p>
      </div>
      <div>
        <h2>Members</h2>
        <ul>
          <li><Link href="/demo" prefetch={false}>Guided demo</Link></li>
          <li><Link href="/join" prefetch={false}>Join a group</Link></li>
          <li><Link href="/verify" prefetch={false}>Show you’re a member</Link></li>
          <li><Link href="/redeem" prefetch={false}>Claim a benefit</Link></li>
        </ul>
      </div>
      <div>
        <h2>Builders</h2>
        <ul>
          <li><Link href="/issuer" prefetch={false}>For organisers</Link></li>
          <li><Link href="/developers">Developer portal</Link></li>
          <li><Link href="/developers/api">API reference</Link></li>
          <li><a href={DEPLOYMENT.consumerOrigin} rel="noreferrer">Field Library ↗</a></li>
        </ul>
      </div>
      <div>
        <h2>Verify us</h2>
        <ul>
          <li><Link href="/break-in" prefetch={false}>Try to break in</Link></li>
          <li><Link href="/evidence" prefetch={false}>Evidence</Link></li>
          <li><Link href="/routing" prefetch={false}>Live routing check</Link></li>
          <li><Link href="/docs/threat-model">Threat model</Link></li>
          <li><a href={DEPLOYMENT.repository} rel="noreferrer">Source ↗</a></li>
        </ul>
      </div>
    </footer>
  );
}
