import type { Metadata } from 'next';
import preflight from '../../../../../../evidence/public/preflight-nym.json';
import { PageHead } from '@/components/ui';
import { LiveCheck } from './live';

export const metadata: Metadata = { title: 'Check the connection' };

const range = (values: number[]) => `${(Math.min(...values) / 1000).toFixed(2)}–${(Math.max(...values) / 1000).toFixed(2)} s`;

const UNPROTECTED = [
  ['This website: HTML, scripts, fonts', 'Vercel', 'Your IP address and which page you opened. Which group it was about stays after the # and is not sent.'],
  ['Files for making proofs', 'Vercel', 'That a page with this feature was opened. They are the same for everyone and asked for as the page opens, not when you prove.'],
  ['List of Nym nodes', 'Nym’s directory server', 'Your IP address, and that you are about to use Nym.'],
  ['Way into Nym', 'A Nym gateway', 'Your IP address and traffic volume, not the destination.'],
  ['Block explorer links', 'BscScan', 'An ordinary visit, if you choose to open one.'],
  ['Wallet extensions', '—', 'Not used on any member page.']
] as const;

export default function Page() {
  const mix = preflight.mix.filter((m) => m.ok).map((m) => m.ms);
  const direct = preflight.direct.filter((m) => m.ok).map((m) => m.ms);
  return (
    <>
      <PageHead eyebrow="This site" title="Check the connection yourself">
        A promise about privacy is only as good as what you can see for yourself. Run the live check, then compare with the recorded run.
      </PageHead>
      <div className="stack">
        <LiveCheck />

        <h2 style={{ fontSize: '1.5rem', paddingTop: 20 }}>Recorded run over the real Nym network</h2>
        <p className="muted">
          A real Chromium browser and BNB testnet, on a machine hosted by GitHub. Finished {new Date(preflight.finishedAt).toUTCString()}.{' '}
          <a className="textlink" href={preflight.runUrl} target="_blank" rel="noreferrer noopener">Open the run ↗</a>
        </p>
        <div className="panel">
          <dl className="kv">
            <dt>Request before connecting</dt>
            <dd>{preflight.blockedBeforeConnect.ok ? 'Sent (failure)' : 'Refused'}</dd>
            <dt>First connection</dt>
            <dd className="mono">{(preflight.coldTunnelSetup.ms / 1000).toFixed(2)} s</dd>
            <dt>Through Nym ({mix.length} requests)</dt>
            <dd className="mono">{range(mix)}</dd>
            <dt>Without Nym, for comparison ({direct.length} requests)</dt>
            <dd className="mono">{range(direct)}</dd>
            <dt>Source address the server saw</dt>
            <dd className="mono">Nym {preflight.sourceIp.mix} · direct {preflight.sourceIp.direct} · {preflight.sourceIp.differ ? 'different' : 'same'}</dd>
            <dt>Request after disconnecting</dt>
            <dd>{preflight.afterDisconnect.ok ? 'Sent (failure)' : 'Refused'}</dd>
            <dt>Direct requests to the service or the chain</dt>
            <dd className="mono">{preflight.wire.directRequestsToProtectedOriginsOutsideBaseline}, apart from the ones made for comparison</dd>
          </dl>
        </div>
        <p className="small muted">This is one run with few requests, so your times will differ. Addresses are masked before the file is written.</p>

        <h2 style={{ fontSize: '1.5rem', paddingTop: 20 }}>What Nym does not cover</h2>
        <div className="tablewrap" tabIndex={0}>
          <table>
            <thead><tr><th>Connection</th><th>Goes to</th><th>What it reveals</th></tr></thead>
            <tbody>
              {UNPROTECTED.map(([what, to, reveals]) => (
                <tr key={what}><td style={{ fontWeight: 550 }}>{what}</td><td className="muted">{to}</td><td className="muted">{reveals}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
