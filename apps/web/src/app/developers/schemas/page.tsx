import type { Metadata } from 'next';
import { Page } from '@/components/portal/article';
import { codeBlock, slugify } from '@/lib/content';
import reference from '../../../../content/reference.json';

export const metadata: Metadata = { title: 'Data schemas' };

const ABOUT: Record<string, string> = {
  Policy: 'The canonical gate policy. keccak256 of its exact bytes is anchored on chain.',
  Snapshot: 'The whole group for one epoch. keccak256 of its exact bytes is anchored on chain.',
  MembershipProof: 'A Semaphore v4 proof at depth 10.',
  ChallengeRequest: 'POST /v1/challenges',
  VerifyRequest: 'POST /v1/verify',
  RedemptionRequest: 'POST /v1/redemptions',
  EnrollmentRequest: 'POST /v1/enrollments',
  CreateGateRequest: 'POST /v1/issuer/gates'
};

export default function Schemas() {
  const entries = Object.entries(reference.schemas);
  return (
    <Page crumbs={['Developers', 'Reference']} title="Data schemas" lead="JSON Schema, generated from the validators the service and SDK run." toc={entries.map(([name]) => ({ id: slugify(name), title: name }))}>
      {entries.map(([name, schema]) => (
        <section key={name} id={slugify(name)} className="endpoint">
          <h2>{name}</h2>
          <p>{ABOUT[name]}</p>
          <details>
            <summary>Schema</summary>
            <div dangerouslySetInnerHTML={{ __html: codeBlock(JSON.stringify(schema, null, 2), 'json') }} />
          </details>
        </section>
      ))}
    </Page>
  );
}
