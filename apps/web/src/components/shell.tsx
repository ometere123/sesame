'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useRuntime } from '@/lib/runtime';
import { Brand } from './brand';
import { ConnectionControl, TraceDrawer } from './connection';
import { ThemeToggle } from './theme';
import { Button } from './ui';

const GROUPS = [
  { title: 'Holder', items: [['/onboarding', 'Get started'], ['/credentials', 'Credential'], ['/verify', 'Verify eligibility'], ['/access', 'Protected content'], ['/redeem', 'Redeem on chain']] },
  { title: 'Issuer', items: [['/issuer', 'Overview'], ['/issuer/gates', 'Gates'], ['/issuer/members', 'Members']] },
  { title: 'System', items: [['/routing', 'Routing evidence'], ['/settings', 'Settings and recovery'], ['/docs', 'Documentation']] }
] as const;

export function ConsoleShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  const { prepare } = useRuntime();
  useEffect(prepare, [prepare]);
  return (
    <div className="console">
      {open && <div className="scrim" onClick={() => setOpen(false)} aria-hidden="true" />}
      <nav className="side" data-open={open} aria-label="Console">
        <Brand />
        {GROUPS.map((group) => (
          <div key={group.title}>
            <h2>{group.title}</h2>
            {group.items.map(([href, label]) => (
              <Link key={href} href={href} prefetch={false} className="item" aria-current={path === href || (href === '/issuer/gates' && path.startsWith('/issuer/gates/')) ? 'page' : undefined}>
                {label}
              </Link>
            ))}
          </div>
        ))}
        <p className="small muted" style={{ marginTop: 'auto', padding: '0 10px' }}>BNB testnet only. Nothing here has monetary value.</p>
      </nav>
      <div className="main">
        <header className="topbar">
          <Button small variant="line" className="menu" onClick={() => setOpen(true)} aria-expanded={open}>Menu</Button>
          <ConnectionControl />
          <TraceDrawer />
          <ThemeToggle />
        </header>
        <main className="page">{children}</main>
      </div>
    </div>
  );
}
