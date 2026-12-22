'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const PAGES = [['/docs', 'How it works'], ['/docs/sdk', 'SDK integration'], ['/docs/threat-model', 'Threat model']] as const;

export function DocsNav() {
  const path = usePathname();
  return (
    <nav aria-label="Documentation">
      {PAGES.map(([href, label]) => (
        <Link key={href} href={href} aria-current={path === href ? 'page' : undefined}>{label}</Link>
      ))}
    </nav>
  );
}
