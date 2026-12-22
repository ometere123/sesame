import type { ReactNode } from 'react';
import { PortalShell } from '@/components/portal/shell';
import { navigation, searchIndex } from '@/lib/content';

export default function DevelopersLayout({ children }: { children: ReactNode }) {
  return (
    <PortalShell groups={navigation('developers')} index={searchIndex()}>
      {children}
    </PortalShell>
  );
}
