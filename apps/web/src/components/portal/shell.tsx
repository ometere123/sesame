'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { NavGroup, SearchEntry } from '@/lib/content';
import { Brand } from '../brand';

const TABS = [
  ['/docs', 'Documentation'],
  ['/developers', 'Developers'],
  ['/developers/api', 'API reference'],
  ['/developers/sdk', 'SDK'],
  ['/developers/explorer', 'Explorer']
] as const;

function search(index: SearchEntry[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return index
    .map((entry) => {
      const title = entry.title.toLowerCase();
      const text = entry.text.toLowerCase();
      if (!words.every((w) => title.includes(w) || text.includes(w))) return null;
      return { entry, score: words.reduce((s, w) => s + (title.includes(w) ? 10 : 1), title === words.join(' ') ? 20 : 0) };
    })
    .filter((hit) => hit !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((hit) => hit.entry);
}

function SearchBox({ index }: { index: SearchEntry[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const hits = useMemo(() => search(index, query), [index, query]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((event.target as HTMLElement).tagName);
      if ((event.key === '/' && !typing) || (event.key === 'k' && (event.metaKey || event.ctrlKey))) {
        event.preventDefault();
        setOpen(true);
      }
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    if (open) input.current?.focus();
    else setQuery('');
  }, [open]);
  useEffect(() => setActive(0), [query]);

  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((i) => Math.max(0, Math.min(hits.length - 1, i + (event.key === 'ArrowDown' ? 1 : -1))));
    }
    if (event.key === 'Enter' && hits[active]) go(hits[active].href);
  };

  return (
    <>
      <button type="button" className="searchbtn" onClick={() => setOpen(true)}>
        <span>Search</span>
        <kbd>/</kbd>
      </button>
      {open && (
        <div className="searchveil" onClick={() => setOpen(false)}>
          <div className="searchbox" role="dialog" aria-modal="true" aria-label="Search documentation" onClick={(e) => e.stopPropagation()}>
            <input ref={input} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown} placeholder="Search guides, endpoints, SDK and error codes" aria-label="Search query" />
            <ul>
              {hits.map((hit, i) => (
                <li key={hit.href + hit.title}>
                  <button type="button" data-active={i === active} onClick={() => go(hit.href)} onMouseEnter={() => setActive(i)}>
                    <span>{hit.title}</span>
                    <small>{hit.context}</small>
                  </button>
                </li>
              ))}
              {query && !hits.length && <li className="searchbox__none">Nothing matches “{query}”.</li>}
              {!query && <li className="searchbox__none">Try “nullifier”, “revoke” or “STALE_ROOT”.</li>}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

export function PortalShell({ groups, index, children }: { groups: NavGroup[]; index: SearchEntry[]; children: ReactNode }) {
  const path = usePathname();
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [path]);

  // Copy buttons live inside server-rendered article markup.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-copy]');
      const code = button?.parentElement?.querySelector('code');
      if (!button || !code) return;
      void navigator.clipboard.writeText(code.textContent ?? '').then(() => {
        button.textContent = 'Copied';
        setTimeout(() => (button.textContent = 'Copy'), 1400);
      });
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);

  const current = [...TABS].reverse().find(([href]) => path === href || path.startsWith(`${href}/`))?.[0];
  return (
    <div className="portal">
      <header className="portal__bar">
        <button type="button" className="btn btn--line btn--small portal__menu" onClick={() => setMenu(true)}>Contents</button>
        <Brand />
        <nav aria-label="Portal">
          {TABS.map(([href, label]) => (
            <Link key={href} href={href} aria-current={current === href ? 'page' : undefined}>{label}</Link>
          ))}
        </nav>
        <SearchBox index={index} />
        <Link href="/verify" prefetch={false} className="btn btn--primary btn--small">Open console</Link>
      </header>
      <div className="portal__body">
        <aside className="portal__side" data-open={menu} aria-label="Contents">
          {groups.map((group) => (
            <div key={group.title}>
              <h4>{group.title}</h4>
              {group.items.map((item) => (
                <Link key={item.href} href={item.href} aria-current={path === item.href ? 'page' : undefined}>{item.title}</Link>
              ))}
            </div>
          ))}
        </aside>
        {menu && <div className="scrim" onClick={() => setMenu(false)} />}
        <main className="portal__main">{children}</main>
      </div>
    </div>
  );
}
