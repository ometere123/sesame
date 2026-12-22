import type { Metadata } from 'next';
import preflight from '../../../../../../evidence/public/preflight-nym.json';
import { PageHead } from '@/components/ui';
import { LiveCheck } from './live';

export const metadata: Metadata = { title: 'Routing evidence' };

const range = (values: number[]) => `${(Math.min(...values) / 1000).toFixed(2)}–${(Math.max(...values) / 1000).toFixed(2)} s`;

const UNPROTECTED = [
  ['This website: HTML, scripts, fonts', 'Vercel', 'Your IP address and which page you opened. Gate identifiers stay after the # and are not sent.'],
  ['Proving circuit files', 'Vercel', 'That a page able to prove was opened. They are identical for everyone and asked for as the page opens, not when you prove.'],
  ['Nym topology lookup', 'Nym validator', 'Your IP address, and that you are about to use Nym.'],
  ['Entry gateway connection', 'A Nym gateway', 'Your IP address and traffic volume, not the destination.'],
  ['Block explorer links', 'BscScan', 'An ordinary visit, if you choose to open one.'],
  ['Wallet extensions', '—', 'Not used by any holder flow.']
] as const;

export default function Page() {
  const mix = preflight.mix.filter((m) => m.ok).map((m) => m.ms);
  const direct = preflight.direct.filter((m) => m.ok).map((m) => m.ms);
  return (
    <>
      <PageHead eyebrow="Privacy verification" title="Check the routing yourself">
        A claim about network privacy is only as good as what you can observe. Run the live check, then compare with the recorded run.
      </PageHead>
      <div className="stack">
        <LiveCheck />

        <h2 style={{ fontSize: '1.5rem', paddingTop: 20 }}>Recorded run, real Nym mixnet</h2>
        <p className="muted">
          Real Chromium, real tunnel, BNB testnet, on a GitHub-hosted runner. Finished {new Date(preflight.finishedAt).toUTCString()}.{' '}
          <a className="textlink" href={preflight.runUrl} target="_blank" rel="noreferrer noopener">Open the run ↗</a>
        </p>
        <div className="panel">
          <dl className="kv">
            <dt>Request before connecting</dt>
            <dd>{preflight.blockedBeforeConnect.ok ? 'Sent (failure)' : 'Refused'}</dd>
            <dt>Cold tunnel setup</dt>
            <dd className="mono">{(preflight.coldTunnelSetup.ms / 1000).toFixed(2)} s</dd>
            <dt>Through Nym ({mix.length} requests)</dt>
            <dd className="mono">{range(mix)}</dd>
            <dt>Direct baseline ({direct.length} requests)</dt>
            <dd className="mono">{range(direct)}</dd>
            <dt>Source address the server saw</dt>
            <dd className="mono">Nym {preflight.sourceIp.mix} · direct {preflight.sourceIp.direct} · {preflight.sourceIp.differ ? 'different' : 'same'}</dd>
            <dt>Request after disconnecting</dt>
            <dd>{preflight.afterDisconnect.ok ? 'Sent (failure)' : 'Refused'}</dd>
            <dt>Direct requests to protected hosts</dt>
            <dd className="mono">{preflight.wire.directRequestsToProtectedOriginsOutsideBaseline}, outside the deliberate baseline</dd>
          </dl>
        </div>
        <p className="small muted">This is one run with a small sample, not a latency guarantee. Addresses are masked before the file is written.</p>

        <h2 style={{ fontSize: '1.5rem', paddingTop: 20 }}>What is not protected</h2>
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
