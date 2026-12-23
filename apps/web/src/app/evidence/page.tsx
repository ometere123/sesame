import type { Metadata } from 'next';
import Link from 'next/link';
import { Footer, SiteNav } from '@/components/site';
import { Status } from '@/components/ui';
import data from '../../../content/evidence.json';
import { DEPLOYMENT } from '@/lib/deployment';
import { LatencyChart, pairs, type Row } from './chart';

export const metadata: Metadata = {
  title: 'Evidence',
  description: 'Recorded routing, latency, bypass and on-chain evidence for Saesame, with the commands to reproduce it.'
};

const REPO = DEPLOYMENT.repository;
const short = (value: string) => `${value.slice(0, 10)}…${value.slice(-6)}`;
const day = (value: string | null | undefined) => (value ? `${value.slice(0, 16).replace('T', ' ')} UTC` : 'not recorded');
const tx = (hash: string) => `${DEPLOYMENT.explorer}/tx/${hash}`;

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const tbnb = (wei: string) => (Number(wei) / 1e18).toLocaleString('en', { maximumSignificantDigits: 3 });
const between = ([low, high]: number[]) => (low === high ? low!.toLocaleString('en') : `${low!.toLocaleString('en')} to ${high!.toLocaleString('en')}`);

interface NormalConnection {
  recordedOn: string;
  site: string;
  connection: string;
  checked: string;
  steps: Array<{ step: string; ok: boolean | null; ms: number | null }>;
  transactions: Array<{ kind: string; txHash: string }>;
}

const COSTS = [
  ['create', 'Create a group', null],
  ['action', 'Add its one-use benefit', 'Group and benefit ready, from the request on'],
  ['claim', 'One member claims once', 'Claim final'],
  ['removal', 'Remove a member', 'Until the old access and new proofs were refused']
] as const;

const FLOWS = [
  ['F1', 'Chain reads: current root, action state, ticket', 'BNB testnet RPC', 'A mixnet exit asked about a gate'],
  ['F2', 'Gate policy and one-time challenge', 'Gate service', 'Someone is about to prove eligibility'],
  ['F3', 'Whole-group snapshot', 'Gate service', 'Nothing about who: identical bytes for everyone'],
  ['F4', 'Proof submission', 'Gate service', 'Some member of the group is eligible'],
  ['F5', 'Protected content', 'Gate service', 'What was read, under an unnamed short capability'],
  ['F6', 'Redemption and status', 'Gate service, then BNB testnet', 'One public ticket per credential per action']
] as const;

const OUTSIDE = [
  ['Loading the site and its scripts', 'Vercel sees your address and that you use Saesame'],
  ['Circuit files used to build proofs', 'Served by the same site; identical for everyone'],
  ['Nym node list', 'validator.nymtech.net sees that you are starting Nym'],
  ['Connection to the entry gateway', 'The gateway sees your address, not the destination'],
  ['Demo and issuer console', 'The demo goes through the tunnel. An issuer is a known party, not protected from their own service']
] as const;

function Anchor({ id, weight, title, children }: { id: string; weight?: string; title: string; children: React.ReactNode }) {
  return (
    <section className="ev" id={id} aria-labelledby={`${id}-h`}>
      <div className="ev__head">
        {weight && <span className="eyebrow">{weight}</span>}
        <h2 id={`${id}-h`}>{title}</h2>
      </div>
      {children}
    </section>
  );
}

export default function Evidence() {
  const bench = data.benchmark;
  const bypass = data.bypass;
  const vectors = bypass?.apps.flatMap((a) => a.vectors) ?? [];
  const covered = vectors.filter((v) => v.expected === 'blocked');
  const confirmed = data.transactions.filter((t) => t.receipt?.status === 'success').length;
  const testTotals = data.tests?.suites.reduce((n, s) => ({ passed: n.passed + s.passed, failed: n.failed + s.failed }), { passed: 0, failed: 0 });
  const shown = data.acceptance.filter((a) => a.state === 'shown').length;
  const checked = data.acceptance.filter((a) => a.state !== 'by-design').length;
  const normal = data.normalConnection as NormalConnection | null;
  const { costs, coldStarts: cold } = data;
  const latency = pairs((bench?.rows ?? []) as Row[]);

  return (
    <>
      <SiteNav />
      <main className="container">
        <header className="ev__hero">
          <h1>Evidence</h1>
          <p className="lead">What was run, when, on which commit, and what it showed. Nothing on this page is estimated, and the gaps are listed beside the results.</p>
          <dl className="ev__figures">
            <div><dt>Acceptance checks shown</dt><dd>{shown}<small> of {checked}</small></dd></div>
            <div><dt>Bypass vectors blocked</dt><dd>{covered.filter((v) => v.observed === 'blocked').length}<small> of {covered.length}</small></dd></div>
            <div><dt>Tests passed</dt><dd>{testTotals?.passed ?? '—'}<small>{testTotals ? `, ${testTotals.failed} failed` : ''}</small></dd></div>
            <div><dt>Transactions read back</dt><dd>{confirmed}<small> of {data.transactions.length}</small></dd></div>
          </dl>
          <nav className="ev__nav" aria-label="On this page">
            <a href="#coverage">Traffic coverage</a>
            <a href="#routing">Routing report</a>
            <a href="#compare">Comparison</a>
            <a href="#flow">End-to-end flow</a>
            <a href="#bnb">BNB integration</a>
            <a href="#capacity">Capacity</a>
            <a href="#acceptance">Acceptance matrix</a>
            <a href="#reproduce">Reproduce</a>
          </nav>
        </header>

        <Anchor id="coverage" weight="Network coverage · 30%" title="Every holder request, and every one that is not protected">
          <div className="tablewrap" tabIndex={0}>
            <table>
              <thead><tr><th>Flow</th><th>Request</th><th>Destination</th><th>What the destination learns</th></tr></thead>
              <tbody>
                {FLOWS.map(([id, name, to, learns]) => (
                  <tr key={id}><td><span className="flow">{id}</span></td><td>{name}</td><td>{to}</td><td className="muted">{learns}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3>Outside the mixnet</h3>
          <ul className="ev__list">
            {OUTSIDE.map(([what, seen]) => <li key={what}><strong>{what}</strong><span className="muted">{seen}</span></li>)}
          </ul>
        </Anchor>

        <Anchor id="routing" weight="Routing report · 25%" title="Source address, latency and bypass">
          {bench?.sourceIp ? (
            <div className="ev__ips">
              <div><span>The echo service sees, connecting directly</span><strong>{bench.sourceIp.direct}</strong></div>
              <div><span>The echo service sees, through Nym</span><strong>{bench.sourceIp.nym}</strong></div>
              <p className="muted small">{bench.sourceIp.exitListedAsNymNode ? 'The second address is one the Nym network lists for one of its nodes.' : 'The exit address could not be matched to a listed Nym node.'} Asked of api.ipify.org from a CI runner; addresses are masked before anything is written.</p>
            </div>
          ) : <p className="muted">No source-address comparison has been recorded.</p>}

          <h3>Latency by flow</h3>
          <LatencyChart rows={(bench?.rows ?? []) as Row[]} />
          {bench && (
            <>
              <div className="tablewrap" tabIndex={0}>
                <table>
                  <thead><tr><th>Request</th><th>Direct median / p95</th><th>Nym median / p95</th><th>Succeeded</th></tr></thead>
                  <tbody>
                    {latency.map((d) => (
                      <tr key={d.key}>
                        <td><span className="flow">{d.flow}</span> {d.name}</td>
                        <td className="mono">{d.direct.medianMs} / {d.direct.p95Ms} ms</td>
                        <td className="mono">{d.nym.medianMs} / {d.nym.p95Ms} ms</td>
                        <td className="mono">{d.direct.ok + d.nym.ok} of {d.direct.ok + d.direct.failed + d.nym.ok + d.nym.failed}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="small muted">
                {bench.trials} trials per route, {bench.browser}, recorded {day(bench.recordedAt)}. Cold tunnel setup {bench.coldTunnelSetupMs ? `${(bench.coldTunnelSetupMs / 1000).toFixed(1)} s` : 'not recorded'}; local proof generation {bench.localProofMs?.median ?? '—'} ms median. {bench.method}{' '}
                {bench.runUrl && <a className="textlink" href={bench.runUrl} rel="noreferrer">CI run ↗</a>}
              </p>
            </>
          )}
          <h3>How long the first connection takes</h3>
          {cold ? (
            <>
              <div className="tablewrap" tabIndex={0}>
                <table>
                  <thead><tr><th>Tries</th><th>Connected</th><th>Median</th><th>95th percentile</th><th>Slowest</th><th>Did not connect</th></tr></thead>
                  <tbody>
                    <tr>
                      <td className="mono">{cold.attempts}</td>
                      <td className="mono">{cold.connected}</td>
                      <td className="mono">{seconds(cold.medianMs)}</td>
                      <td className="mono">{seconds(cold.p95Ms)}</td>
                      <td className="mono">{seconds(cold.slowestMs)}</td>
                      <td className="mono">{cold.failed}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="small muted">
                {cold.method} The times are of the tries that connected. On {cold.machines} CI machines with {cold.browser}, between {day(cold.startedAt)} and {day(cold.finishedAt)}, from data centres only.{' '}
                {cold.runs.map((r, i) => <span key={r.runUrl}>{i > 0 && ', '}<a className="textlink" href={r.runUrl} rel="noreferrer">CI run {i + 1} ↗</a></span>)}
              </p>
            </>
          ) : <p className="muted">Not recorded.</p>}

          <h3>On an ordinary connection</h3>
          {normal ? (
            <>
              <p>{normal.steps.filter((s) => s.ok).length} of {normal.steps.length} demo steps passed on {normal.recordedOn}, on {new URL(normal.site).host}. {normal.connection} {normal.checked}</p>
              <ul className="checks">
                {normal.steps.map((s) => <li key={s.step}><Status tone={s.ok ? 'ok' : 'bad'}>{s.ok ? 'passed' : 'not passed'}</Status> {s.step}{s.ms === null ? '' : `, ${seconds(s.ms)}`}</li>)}
              </ul>
            </>
          ) : <p className="muted">Not recorded yet. Every run on this page came from a data centre. The finished demo offers a report to download, which can be added here once its transactions have been found on chain.</p>}

          {data.observedFailure && (
            <div className="notice notice--warn">
              <div>
                <strong>A real failure, observed</strong>
                <p>{data.observedFailure.observation} <a className="textlink" href={data.observedFailure.runUrl} rel="noreferrer">Run ↗</a></p>
              </div>
            </div>
          )}

          <h3>Trying to get around the mixnet</h3>
          {bypass ? (
            <>
              <div className="tablewrap" tabIndex={0}>
                <table>
                  <thead><tr><th>Way out of the page</th><th>Target</th>{bypass.apps.map((a) => <th key={a.url}>{new URL(a.url).host}</th>)}</tr></thead>
                  <tbody>
                    {bypass.apps[0]?.vectors.map((v, i) => (
                      <tr key={`${v.vector}-${v.target}`}>
                        <td>{v.vector}</td>
                        <td className="muted">{v.target.includes('publicnode') ? 'chain RPC' : 'gate service'}</td>
                        {bypass.apps.map((a) => {
                          const seen = a.vectors[i]!.observed;
                          return <td key={a.url}><span className={`status status--${seen === 'blocked' ? 'ok' : 'busy'}`}>{seen === 'blocked' ? 'Blocked' : seen === 'reached-server' ? 'Not covered: reaches server' : 'Not covered: allowed'}</span></td>;
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="ev__notes">{bypass.residual.map((r) => <li key={r}>{r}</li>)}</ul>
              <p className="small muted">
                Also: {bypass.transportTests.passed} transport fail-closed tests passed, {bypass.sourceScan.files} source files scanned with {bypass.sourceScan.unexplained} unexplained network calls. Recorded {day(bypass.recordedAt)}. The first run of this test found that a script tag could reach the service; the policy was tightened and it is now blocked.{' '}
                <Link className="textlink" href="/routing" prefetch={false}>Run the live check in your browser</Link>
              </p>
            </>
          ) : <p className="muted">No bypass run has been recorded.</p>}
        </Anchor>

        <Anchor id="compare" title="Against a wallet gate and a status list">
          {data.comparison ? (
            <>
              <p>One member logs in twice and reads a protected page, each of three ways. A value counts as linking if it is sent in both logins and in none of another member’s.</p>
              <div className="tablewrap" tabIndex={0}>
                <table className="compared compared--wide">
                  <thead><tr><th>Approach</th><th>Links two logins</th><th>Address the verifier sees</th><th>Requests per login</th><th>Compute per login</th><th>Holder steps</th></tr></thead>
                  <tbody>
                    {data.comparison.approaches.map((a) => (
                      <tr key={a.name}>
                        <th scope="row">{a.name}</th>
                        <td className="mono" data-label="Links">{a.valuesLinkingTwoLogins.join(', ') || 'nothing'}</td>
                        <td data-label="Address">{a.sourceAddressSeenByVerifier}</td>
                        <td className="mono" data-label="Requests">{a.requestsPerLogin}</td>
                        <td className="mono" data-label="Compute">{a.loginComputeMsMedian} ms</td>
                        <td data-label="Steps">{a.holderSteps.join(', then ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="small muted">
                The two baselines are minimal implementations written for this comparison and run in one process, so times are compute only. Saesame pays for its result: more requests, each about a second or two through Nym, and a few tens of seconds for a first access in the recorded live journey. A credential format with selective disclosure could remove the status-list identifiers; that was not built or measured. <a className="textlink" href="/evidence-files/comparison.json">comparison.json</a>
              </p>
            </>
          ) : <p className="muted">No comparison has been recorded.</p>}
        </Anchor>

        <Anchor id="flow" weight="End-to-end BNB flow · 25%" title="Live journeys on the deployed applications">
          <div className="ev__journeys">
            {data.journeys.map((j) => (
              <details key={j.kind}>
                <summary>
                  <span className={`status status--${j.status === 'passed' ? 'ok' : 'bad'}`}>{j.status}</span>
                  <strong>{j.kind === 'saesame.e2e.mobile' ? 'Guided demo in an emulated phone browser (Pixel 7)' : j.kind === 'saesame.e2e.demo' ? 'Guided demo, every step' : j.kind === 'saesame.e2e.consumer' ? 'Separately hosted SDK application' : 'Holder application'}</strong>
                  <span className="muted small">{j.steps.filter((s) => s.ok).length} of {j.steps.length} steps · {j.directResponses} direct responses · {day(j.recordedAt)}</span>
                </summary>
                <ol>
                  {j.steps.map((s) => <li key={s.name}><span>{s.ok ? '✓' : '✗'} {s.name}{s.code ? <code> {s.code}</code> : null}</span><span className="mono muted">{(s.ms / 1000).toFixed(1)} s</span></li>)}
                </ol>
                {j.runUrl && <a className="textlink small" href={j.runUrl} rel="noreferrer">CI run on {j.base} ↗</a>}
              </details>
            ))}
          </div>
          <p><Link className="btn btn--primary" href="/demo" prefetch={false}>Run the same journey yourself <span className="arrow">→</span></Link></p>
        </Anchor>

        <Anchor id="bnb" weight="BNB integration · 20%" title="Contracts and transactions on BNB Smart Chain testnet">
          <p className="lead">
            The chain holds the membership root every proof is checked against and records each one-use ticket, so the service cannot quietly change the group or give a second ticket. Semaphore proves membership without naming the member; Nym carries the request. <Link className="textlink" href="/developers/bnb-chain">How the three fit together <span className="arrow">→</span></Link>
          </p>
          <p className="small">
            Interfaces: <a className="textlink" href="/reference/gate-registry.abi.json">GateRegistry ABI</a>, <a className="textlink" href="/reference/action-gate.abi.json">ActionGate ABI</a>, <a className="textlink" href="/reference/deployment-bsc-testnet.json">deployment record</a> · <Link className="textlink" href="/developers/contracts">Functions and events</Link>
          </p>
          <div className="tablewrap" tabIndex={0}>
            <table>
              <thead><tr><th>Contract</th><th>Address</th><th>Deployment</th><th>Source</th><th>Deployed code</th></tr></thead>
              <tbody>
                {data.contracts.map((c) => (
                  <tr key={c.name}>
                    <td style={{ fontWeight: 550 }}>{c.name}</td>
                    <td className="mono"><a href={`${DEPLOYMENT.explorer}/address/${c.address}`} rel="noreferrer">{short(c.address)} ↗</a></td>
                    <td className="mono"><a href={tx(c.deployTx)} rel="noreferrer">{short(c.deployTx)} ↗</a></td>
                    <td>{c.sourcify ? <a href={`https://repo.sourcify.dev/97/${c.address}`} rel="noreferrer">{c.sourcify.replace('_', ' ')} ↗</a> : 'not verified'}</td>
                    <td>{c.onChainCodeHash === c.recordedCodeHash ? 'matches the record' : 'differs'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="tablewrap" tabIndex={0}>
            <table>
              <thead><tr><th>Transaction</th><th>What it did</th><th>Block</th><th>Gas</th></tr></thead>
              <tbody>
                {data.transactions.map((t) => (
                  <tr key={t.hash}>
                    <td className="mono"><a href={tx(t.hash)} rel="noreferrer">{short(t.hash)} ↗</a></td>
                    <td>{t.purpose}</td>
                    <td className="mono">{t.receipt?.block ?? 'not found'}</td>
                    <td className="mono">{t.receipt?.gasUsed.toLocaleString('en') ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3>What it costs, and how long it takes</h3>
          <div className="tablewrap" tabIndex={0}>
            <table>
              <thead><tr><th>Action</th><th>Gas used</th><th>Fee, testnet BNB</th><th>Waited, over Nym</th><th>Transactions</th></tr></thead>
              <tbody>
                {COSTS.map(([id, name, waited]) => {
                  const row = costs.rows[id];
                  return (
                    <tr key={id}>
                      <td>{name}</td>
                      <td className="mono">{between(row.gasUsed)}</td>
                      <td className="mono">{tbnb(row.feeWei)}</td>
                      <td>{row.waitedMs.length ? <><span className="mono">{row.waitedMs.map(seconds).join(' and ')}</span><br /><span className="small muted">{waited}</span></> : <span className="muted">counted below</span>}</td>
                      <td className="mono">{row.transactions}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="small muted">
            Gas and fees are from the receipts, at the lowest gas price the testnet accepts. Waiting times are from two complete demo runs in a browser on {costs.runs.map((r) => r.recordedAt.slice(0, 10)).filter((d, i, all) => all.indexOf(d) === i).join(' and ')}, before claims of one group could run side by side. The service’s sender has made {costs.relayer.transactions.toLocaleString('en')} transactions and spent {tbnb(costs.relayer.spentWei)} testnet BNB on all of them; {tbnb(costs.relayer.balanceWei)} is left. Testnet BNB has no value, and mainnet prices would differ.
          </p>
          {data.bnbLive && (
            <>
              <h3>Behaviour of the deployed contracts</h3>
              <p>{data.bnbLive.passed} of {data.bnbLive.passed + data.bnbLive.failed} checks passed on {data.bnbLive.observedAt.slice(0, 10)}. Reads and simulations only: nothing was sent. <a className="textlink" href="/evidence-files/bnb-live.json">Full output</a></p>
              <ul className="checks">
                {data.bnbLive.checks.map((c) => (
                  <li key={c.name}><Status tone={c.ok ? 'ok' : 'bad'}>{c.ok ? 'passed' : 'failed'}</Status> {c.name}</li>
                ))}
              </ul>
            </>
          )}
        </Anchor>

        <Anchor id="capacity" title="Several visitors at once, and what the service costs to run">
          {data.load && (
            <>
              <p>
                {data.load.visitors} visitors each ran the whole demo journey at the same moment, finishing in {Math.round(data.load.wallClockMs / 1000)} seconds. These requests went directly to the service, not through Nym, so this shows capacity only.
              </p>
              <div className="tablewrap" tabIndex={0}>
                <table>
                  <thead><tr><th>Step</th><th>Passed</th><th>Median</th><th>Slowest</th></tr></thead>
                  <tbody>
                    {data.load.summary.map((s) => (
                      <tr key={s.step}>
                        <td>{s.step}</td>
                        <td className="mono">{s.passed} of {s.of}</td>
                        <td className="mono">{(s.medianMs / 1000).toFixed(1)} s</td>
                        <td className="mono">{(s.maxMs / 1000).toFixed(1)} s</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {data.cpu && (
            <p className="small muted">
              The service runs on the Cloudflare Workers Free plan, which allows {data.cpu.workersFreeLimitMs} ms of CPU per request. Over {data.cpu.invocations} measured requests none failed. {data.cpu.note} <a className="textlink" href="/evidence-files/worker-cpu.json">worker-cpu.json</a>
            </p>
          )}
        </Anchor>

        <Anchor id="acceptance" title="Acceptance matrix">
          <p className="muted">A row counts as shown only when every check named in it passed in the recorded runs.</p>
          <div className="tablewrap" tabIndex={0}>
            <table>
              <thead><tr><th>ID</th><th>Requirement</th><th>Result</th><th>Shown by</th></tr></thead>
              <tbody>
                {data.acceptance.map((a) => (
                  <tr key={a.id}>
                    <td className="mono">{a.id}</td>
                    <td>{a.requirement}{a.note && <><br /><span className="small muted">{a.note}</span></>}</td>
                    <td><span className={`status status--${a.state === 'shown' ? 'ok' : a.state === 'by-design' ? 'idle' : 'bad'}`}>{a.state === 'shown' ? 'Shown' : a.state === 'by-design' ? 'By design' : 'Not shown'}</span></td>
                    <td className="small muted">{a.checks.map((c) => c.label).join(' · ') || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Anchor>

        <Anchor id="reproduce" title="Reproduce and download">
          <pre tabIndex={0} className="code">{`git clone ${REPO}.git && cd ${REPO.split('/').pop()}
pnpm install --frozen-lockfile && pnpm build
pnpm test:report        # unit, integration and contract tests
pnpm test:routing       # bypass test against the deployed sites
pnpm test:external-sdk --registry  # install @saesame/sdk from npm outside the repository, build
node scripts/test-published-sdk.mjs  # SDK suite against npm, with a server that replays a challenge
pnpm evidence:verify    # hashes, benchmark summary, code and receipts from chain
node tests/routing/bench.mjs   # direct vs Nym; needs open egress to Nym gateways`}</pre>
          {data.tests && (
            <p className="small muted">
              {data.tests.suites.map((s) => `${s.command}: ${s.passed} passed, ${s.failed} failed, ${s.skipped} skipped`).join('. ')}. Recorded {day(data.tests.recordedAt)}.
            </p>
          )}
          <div className="tablewrap" tabIndex={0}>
            <table>
              <thead><tr><th>File</th><th>Recorded</th><th>SHA-256</th></tr></thead>
              <tbody>
                {data.manifest.map((f) => (
                  <tr key={f.name}>
                    <td><a href={`/evidence-files/${f.name}`} download>{f.name}</a></td>
                    <td className="small">{day(f.recordedAt)}</td>
                    <td className="mono small" title={f.sha256}>{short(f.sha256)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted">
            Manifest: <a className="textlink" href="/evidence-files/manifest.json" download>manifest.json</a>. Limits of the whole system: <Link className="textlink" href="/docs/privacy-limitations">privacy limitations</Link> and <Link className="textlink" href="/docs/threat-model">threat model</Link>. Not audited. Testnet only.
          </p>
        </Anchor>
      </main>
      <Footer />
    </>
  );
}
