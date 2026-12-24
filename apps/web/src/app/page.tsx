import Link from 'next/link';
import { Mixnet } from '@/components/mixnet';
import { Footer, SiteNav } from '@/components/site';
import evidence from '../../content/evidence.json';
import { DEMO_TIMING } from '@/lib/measured';
import { DEPLOYMENT } from '@/lib/deployment';

const JOURNEY = [
  ['Prove you are a member', 'without naming yourself', false],
  ['Open the protected note', 'only members can', false],
  ['Claim a ticket', 'recorded on BNB testnet', false],
  ['Claim it again', 'refused', true],
  ['Lose your membership', 'and you are refused', true],
  ['Cut the private connection', 'nothing is sent', true]
] as const;

const FLOWS = [
  ['F1', 'Read the gate’s current root', 'BNB testnet RPC', 'That someone asked about a gate, from a mixnet exit'],
  ['F2', 'Policy and one-time challenge', 'Gate service', 'That someone is about to prove eligibility'],
  ['F3', 'Download the whole group', 'Gate service', 'Nothing about who: every holder gets identical bytes'],
  ['F4', 'Submit the proof', 'Gate service', 'That some member of the group is eligible'],
  ['F5', 'Fetch protected content', 'Gate service', 'What was read, by an unnamed short-lived capability'],
  ['F6', 'Redeem and check status', 'Gate service → BNB testnet', 'One public ticket per credential per action']
] as const;

/** Measured on one machine by `pnpm compare`; see the evidence page for the method. */
const measured = (name: string) => evidence.comparison?.approaches.find((a) => a.name === name);
const requests = (name: string) => measured(name)?.requestsPerLogin ?? '–';

const COMPARED = [
  ['Two visits can be linked by', 'Your wallet address', 'The credential and its status index', 'Nothing the protocol sends'],
  ['The service sees your network address', 'Yes', 'Yes', 'No: it sees a Nym exit'],
  ['One use per member, without knowing who', 'No', 'No', 'Yes, by a nullifier on chain'],
  ['Revocation takes effect', 'When the allowlist is edited', 'When verifiers refresh the list', 'When the new root is final'],
  ['Requests per login, before network delay', String(requests('Wallet gate')), String(requests('Signed credential and cached status list')), String(requests('Saesame'))],
  ['What it costs you', 'A wallet', 'A credential file', 'Seconds of waiting, and a passphrase']
] as const;

export default function Landing() {
  return (
    <>
      <SiteNav />
      <main className="container">
        <section className="hero">
          <div className="hero__grid">
            <div>
              <h1>
                Claim what’s yours.
                <span>Without saying who you are.</span>
              </h1>
            </div>
            <div>
              <p className="lead">
                The Harbour Translators’ Association gives every member one confidential hour with a lawyer. Ada claims hers. The association learns that a member used one, and that this member cannot use another. It is not told that it was Ada.
              </p>
              <div className="row">
                <Link href="/demo" prefetch={false} className="btn btn--primary">Be the member, no wallet needed <span className="arrow">→</span></Link>
                <Link href="/break-in" prefetch={false} className="btn">Try to break in</Link>
              </div>
              <p className="small muted">The association and Ada are fictional. What runs behind the button is not: a real proof, the Nym network and BNB testnet.</p>
            </div>
          </div>
          <div className="seen">
            <div>
              <h2>The association’s service learns</h2>
              <ul>
                <li>Someone on the member list is asking</li>
                <li>Whether that card has already claimed</li>
                <li>When it was claimed, like everyone who looks at BNB testnet</li>
              </ul>
            </div>
            <div>
              <h2>It does not receive</h2>
              <ul>
                <li>Which member it is</li>
                <li>A name or a wallet address</li>
                <li>An internet address: requests arrive through the Nym mixnet, or are not sent</li>
              </ul>
            </div>
          </div>
        </section>

        <section className="section" aria-labelledby="try">
          <div className="section__head">
            <div>
              <span className="eyebrow">Live on BNB testnet</span>
              <h2 id="try">See it keep each promise.</h2>
            </div>
            <div>
              <p className="lead">You get a fictional membership and do everything for real, including the things that must be refused. {DEMO_TIMING}</p>
              <p className="row">
                <Link href="/demo" prefetch={false} className="textlink">Run the demo <span className="arrow">→</span></Link>
                <Link href="/break-in" prefetch={false} className="textlink">Or attack it: six ways in that must not work <span className="arrow">→</span></Link>
              </p>
            </div>
          </div>
          <ol className="journey">
            {JOURNEY.map(([step, outcome, refused]) => (
              <li key={step} data-refused={refused || undefined}>
                <strong>{step}</strong>
                <span>{outcome}</span>
              </li>
            ))}
          </ol>
        </section>

        <section className="section" aria-labelledby="path">
          <div className="section__head">
            <div>
              <span className="eyebrow">The private connection</span>
              <h2 id="path">Your requests take the long way round.</h2>
            </div>
            <p className="lead">No single relay on the path knows both who is asking and what for. The service sees an exit of the mixnet, not you.</p>
          </div>
          <Mixnet />
        </section>

        <section className="section" aria-labelledby="library">
          <div className="section__head">
            <div>
              <span className="eyebrow">Built with it</span>
              <h2 id="library">Field Library, a members’ library that never asks your name.</h2>
            </div>
            <div>
              <p className="lead">A separate site with its own address and server, using only the published SDK: a reading room, a front desk that checks passes itself, and an event with one place per card. Written by the Saesame authors.</p>
              <p className="row">
                <a href={DEPLOYMENT.consumerOrigin} className="btn btn--primary" rel="noreferrer">Visit the library <span className="arrow">↗</span></a>
                <Link href="/developers/example-apps" className="textlink">How it is put together <span className="arrow">→</span></Link>
              </p>
            </div>
          </div>
          <a href={DEPLOYMENT.consumerOrigin} rel="noreferrer" className="shot">
            <img src="/field-library.png" width={1160} height={940} loading="lazy" alt="The Field Library home page: a headline reading ‘It knows you belong. It never asks who you are.’ above four illustrated publications." />
          </a>
        </section>

        <section className="section" aria-labelledby="why">
          <div className="section__head">
            <div>
              <span className="eyebrow">Why Nym and why BNB</span>
              <h2 id="why">Take either one away and it stops working.</h2>
            </div>
            <p className="lead">A proof that hides who you are is not much use if the connection that carries it says where you are, or if one operator decides what the group is.</p>
          </div>
          <div className="why">
            <article>
              <h3>Without the Nym mixnet</h3>
              <p>The gate service, the chain node and anyone between would see your address at the moment you prove membership, and could tie visits together by it.</p>
              <p><strong>With it,</strong> all six holder requests leave from a mixnet exit, chosen by the Nym client, or are not sent. There is no direct fallback to switch on.</p>
              <Link href="/docs/private-transport" className="textlink">How the transport is enforced <span className="arrow">→</span></Link>
            </article>
            <article>
              <h3>Without BNB Smart Chain</h3>
              <p>The group and the spent tickets would live in the operator’s database. It could show one member a different group, or quietly let a ticket be used twice.</p>
              <p><strong>With it,</strong> every holder checks the same finalized root on chain, the verifier contract checks the proof, and ActionGate refuses a second redemption.</p>
              <Link href="/developers/contracts" className="textlink">Read the contracts <span className="arrow">→</span></Link>
            </article>
          </div>
        </section>

        <section className="section" aria-labelledby="compared">
          <div className="section__head">
            <div>
              <span className="eyebrow">Compared fairly</span>
              <h2 id="compared">Next to what gates use today.</h2>
            </div>
            <p className="lead">Both alternatives are simpler and faster. Use one when linking a member’s visits is acceptable; use Saesame when it is not.</p>
          </div>
          <div className="tablewrap compared__wrap" tabIndex={0}>
            <table className="compared">
              <thead><tr><th scope="col"><span className="sr-only">Property</span></th><th scope="col">Wallet gate</th><th scope="col">Signed credential with status list</th><th scope="col">Saesame</th></tr></thead>
              <tbody>
                {COMPARED.map(([property, wallet, list, saesame]) => (
                  <tr key={property}>
                    <th scope="row">{property}</th>
                    <td className="muted" data-label="Wallet gate">{wallet}</td>
                    <td className="muted" data-label="Status list">{list}</td>
                    <td data-label="Saesame">{saesame}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p style={{ marginTop: 18 }}>
            <Link href="/evidence#compare" prefetch={false} className="textlink">How this was measured, and what the baselines assume <span className="arrow">→</span></Link>
          </p>
        </section>

        <section className="section">
          <div className="section__head">
            <div>
              <span className="eyebrow">Stated plainly</span>
              <h2>What Saesame does not do.</h2>
            </div>
            <p className="lead">Privacy claims are only useful with their edges drawn.</p>
          </div>
          <ul className="limits">
            <li><strong>It does not hide that you visited, or that you use Nym.</strong><span className="muted">The site’s host sees your address when a page loads, and your network provider sees the Nym connection. Member requests go separately, through the mixnet.</span></li>
            <li><strong>It does not anonymise wallets or past transactions.</strong><span className="muted">No wallet is needed, and none is made private.</span></li>
            <li><strong>It does not protect a compromised browser.</strong><span className="muted">Extensions or injected scripts can read what you can read.</span></li>
            <li><strong>It does not make the service trustless.</strong><span className="muted">A verifier can refuse you. The issuer decides who is in the group.</span></li>
            <li><strong>It is not audited.</strong><span className="muted">This is a BNB testnet release for evaluation, not for anything of value.</span></li>
            <li><strong>It does not promise speed.</strong><span className="muted">Mixnet requests take seconds, and the first one takes longer.</span></li>
          </ul>
        </section>

        <section className="section" aria-labelledby="developers">
          <div className="section__head">
            <div>
              <span className="eyebrow">For developers and reviewers</span>
              <h2 id="developers">Gate your own app, and check ours.</h2>
            </div>
            <div>
              <p className="lead">The SDK is the code this site runs. Every claim above has a measurement or a transaction behind it.</p>
              <p className="row">
                <Link href="/developers/quickstart" className="btn btn--line">Quickstart <span className="arrow">→</span></Link>
                <Link href="/evidence" prefetch={false} className="btn btn--line">Evidence <span className="arrow">→</span></Link>
              </p>
            </div>
          </div>
          <pre tabIndex={0} className="code">
            <code>
              <span className="c">{'$ '}</span>{`npm install @saesame/sdk\n\n`}
              <span className="k">const</span>{` client = createSaesameClient({ transport, apiUrl, rpcUrl, contracts,\n  audience: location.origin, trustedIssuers, loadArtifacts });\n\n`}
              <span className="k">await</span>{` client.connect();                 `}<span className="c">{'// Nym tunnel, or nothing'}</span>{`\n`}
              <span className="k">const</span>{` access = `}<span className="k">await</span>{` client.proveAccess({ gateId, secret });\n`}
              <span className="k">const</span>{` page = `}<span className="k">await</span>{` client.fetchResource(access, 'member-handbook');`}
            </code>
          </pre>
          <details className="disclose">
            <summary>Every request a member’s browser makes, and what each recipient learns</summary>
            <div className="tablewrap" tabIndex={0}>
              <table>
                <thead><tr><th scope="col">Flow</th><th scope="col">What happens</th><th scope="col">Sent through Nym to</th><th scope="col">The recipient learns</th></tr></thead>
                <tbody>
                  {FLOWS.map(([id, what, to, learns]) => (
                    <tr key={id}>
                      <td><span className="flow">{id}</span></td>
                      <td style={{ fontWeight: 550 }}>{what}</td>
                      <td className="muted">{to}</td>
                      <td className="muted">{learns}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small muted">Loading the site, the circuit files and the Nym topology are ordinary connections. Contracts on BNB testnet: <a className="textlink" href={`${DEPLOYMENT.explorer}/address/${DEPLOYMENT.contracts.registry}`} target="_blank" rel="noreferrer noopener">GateRegistry ↗</a> and <a className="textlink" href={`${DEPLOYMENT.explorer}/address/${DEPLOYMENT.contracts.actionGate}`} target="_blank" rel="noreferrer noopener">ActionGate ↗</a>.</p>
          </details>
        </section>

      </main>
      <Footer />
    </>
  );
}
