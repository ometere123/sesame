import type { Metadata } from 'next';
import { Page } from '@/components/portal/article';
import { Explorer } from './view';

export const metadata: Metadata = { title: 'Gate explorer' };

export default function GateExplorer() {
  return (
    <Page crumbs={['Developers', 'Tools']} title="Gate explorer" lead="Inspect a gate the way the SDK does: chain state first, then the policy and group checked against it. Everything goes through Nym.">
      <Explorer />
    </Page>
  );
}
