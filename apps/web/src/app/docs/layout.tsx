import type { ReactNode } from 'react';
import { PortalShell } from '@/components/portal/shell';
import { navigation, searchIndex } from '@/lib/content';

export default function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <PortalShell groups={navigation('docs')} index={searchIndex()}>
      {children}
    </PortalShell>
  );
}
