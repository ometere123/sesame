'use client';
import type { IssuerAccount } from '@saesame/sdk';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useRuntime } from '@/lib/runtime';
import { Brand } from './brand';
import { ConnectionControl, TraceDrawer } from './connection';
import { ThemeToggle } from './theme';
import { Button } from './ui';

type Item = readonly [href: string, label: string];
const MEMBER: Item[] = [['/join', 'Join a group'], ['/credentials', 'My card'], ['/verify', 'Show I’m a member'], ['/access', 'Members’ content'], ['/redeem', 'Claim a benefit']];
const SITE: Item[] = [['/routing', 'Check the connection'], ['/settings', 'Settings'], ['/docs', 'Documentation']];

/** What the signed-in key can use. The service checks every request again; this only leaves out dead ends. */
function organise(role: IssuerAccount['role'] | undefined): Item[] {
  if (role === 'helper') return [['/issuer', 'Overview'], ['/issuer/members', 'Invite people']];
  const all: Item[] = [['/issuer', 'Overview'], ['/issuer/gates', 'Groups'], ['/issuer/members', 'Members']];
  if (role) all.push(['/issuer/helpers', 'Helpers'], ['/issuer/websites', 'Web sites'], ['/issuer/activity', 'Activity']);
  if (role === 'owner') all.push(['/issuer/organisers', 'Organisers']);
  return all;
}

export function ConsoleShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  const { prepare, account } = useRuntime();
  useEffect(prepare, [prepare]);
  const groups = [
    { title: 'Member', items: MEMBER },
    { title: 'Organiser', items: organise(account?.role) },
    { title: 'This site', items: SITE }
  ];
  return (
    <div className="console">
      {open && <div className="scrim" onClick={() => setOpen(false)} aria-hidden="true" />}
      <nav className="side" data-open={open} aria-label="Console">
        <Brand />
        {groups.map((group) => (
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
