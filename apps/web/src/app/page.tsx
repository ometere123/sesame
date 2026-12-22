import Link from 'next/link';
import { AnonymitySet } from '@/components/anonymity';
import { Mixnet } from '@/components/mixnet';
import { Footer, SiteNav } from '@/components/site';
import evidence from '../../content/evidence.json';
import { DEPLOYMENT } from '@/lib/deployment';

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
                Prove access.
                <span>Conceal the trail.</span>
              </h1>
            </div>
            <div>
              <p className="lead">
                Open a community’s member-only resources and claim its benefits without saying which member you are. Your browser builds the proof, and every protected request goes through the Nym mixnet or does not go at all.
              </p>
              <div className="row">
                <Link href="/demo" prefetch={false} className="btn btn--primary">Try the guided demo <span className="arrow">→</span></Link>
                <Link href="/developers/quickstart" className="btn">Integrate the SDK</Link>
              </div>
            </div>
          </div>
        </section>
        <Mixnet />

        <section className="section" aria-labelledby="leaks">
          <div className="section__head">
            <div>
              <span className="eyebrow">The problem</span>
              <h2 id="leaks">A token gate leaks three things at once.</h2>
            </div>
            <p className="lead">Connect a wallet to prove membership and the service learns who you are, where you are, and every time you come back.</p>
          </div>
          <ul className="leaks">
            <li>
              <span className="n">01</span>
              <h3>Who you are</h3>
              <p>A zero-knowledge membership proof (Semaphore) shows you hold a secret behind one commitment in the group, without showing which.</p>
              <p className="limit">The issuer still knows who it added, and a small group hides less.</p>
            </li>
            <li>
              <span className="n">02</span>
              <h3>Where you are</h3>
              <p>Chain reads, challenges, downloads, proofs, content and redemption all travel through the Nym mixnet. If the tunnel is not there, the request is refused, and the page’s security policy blocks the direct route.</p>
              <p className="limit">Loading this website is an ordinary connection to its host.</p>
            </li>
            <li>
              <span className="n">03</span>
              <h3>When you return</h3>
              <p>Each login is bound to a fresh challenge and leaves no stable identifier. One-use actions record a scoped nullifier on BNB testnet, so reuse is caught without naming anyone.</p>
              <p className="limit">Ticket redemptions are public, including their time.</p>
            </li>
          </ul>
        </section>

        <section className="section">
          <div className="night">
            <div className="section__head">
              <div>
                <span className="eyebrow">Anonymity set</span>
                <h2>The verifier learns that one of the group is here.</h2>
              </div>
              <p className="lead">Not which one. Revoke a member and the root changes: proofs against the old group stop working immediately.</p>
            </div>
            <AnonymitySet />
          </div>
        </section>

        <section className="section" id="how">
          <div className="section__head">
            <div>
              <span className="eyebrow">Every protected request</span>
              <h2>Six flows, all of them accounted for.</h2>
            </div>
            <p className="lead">This is the complete list of what a holder’s browser asks for, who receives it and what that recipient can learn.</p>
          </div>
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
          <p style={{ marginTop: 18 }}>
            <Link href="/evidence" prefetch={false} className="textlink">See the measured routing evidence <span className="arrow">→</span></Link>
          </p>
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
              <span className="eyebrow">For developers</span>
              <h2>Gate your own app.</h2>
            </div>
            <div>
              <p className="lead">Saesame is authorization infrastructure with a reference application on top. The SDK is the same code this console runs: strict transport, chain checks, local proving.</p>
              <Link href="/developers/quickstart" className="textlink">Read the integration guide <span className="arrow">→</span></Link>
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
        </section>

        <section className="section" aria-labelledby="library">
          <div className="section__head">
            <div>
              <span className="eyebrow">Built with it</span>
              <h2 id="library">Field Library, a members’ library that never asks your name.</h2>
            </div>
            <div>
              <p className="lead">A separate site with its own address and its own server, using only the published SDK: a reading room, a front desk that checks passes itself, and an event where BNB testnet allows one place per card. A first-party reference, not third-party adoption.</p>
              <p className="row">
                <a href={DEPLOYMENT.consumerOrigin} className="btn btn--primary" rel="noreferrer">Visit the library <span className="arrow">↗</span></a>
                <Link href="/developers/example-apps" className="textlink">How it is put together <span className="arrow">→</span></Link>
              </p>
            </div>
          </div>
          <a href={DEPLOYMENT.consumerOrigin} rel="noreferrer" className="shot">
            {/* eslint-disable-next-line @next/next/no-img-element -- a small static picture, served as it is */}
            <img src="/field-library.png" width={1160} height={940} loading="lazy" alt="The Field Library home page: a headline reading ‘It knows you belong. It never asks who you are.’ above four illustrated publications." />
          </a>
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
            <li><strong>It does not hide that you use Nym.</strong><span className="muted">Your network provider and the entry gateway see a mixnet connection from your address.</span></li>
            <li><strong>It does not anonymise wallets or past transactions.</strong><span className="muted">No wallet is needed, and none is made private.</span></li>
            <li><strong>It does not protect a compromised browser.</strong><span className="muted">Extensions or injected scripts can read what you can read.</span></li>
            <li><strong>It does not make the service trustless.</strong><span className="muted">A verifier can refuse you. The issuer decides who is in the group.</span></li>
            <li><strong>It is not audited.</strong><span className="muted">This is a BNB testnet release for evaluation, not for anything of value.</span></li>
            <li><strong>It does not promise speed.</strong><span className="muted">Mixnet requests take seconds, and the first one takes longer.</span></li>
          </ul>
        </section>

        <section className="section" aria-labelledby="start">
          <div className="section__head">
            <div>
              <span className="eyebrow">Start here</span>
              <h2 id="start">Pick what you came to do.</h2>
            </div>
            <p className="lead">Nothing to install for the demo, and no wallet for any of it.</p>
          </div>
          <ul className="paths">
            <li>
              <h3>Try it</h3>
              <p>A private practice gate with a fictional member: prove, read, redeem, get refused, get revoked. A few minutes.</p>
              <Link href="/demo" prefetch={false} className="btn btn--primary">Open the guided demo <span className="arrow">→</span></Link>
            </li>
            <li>
              <h3>Use a membership</h3>
              <p>Have an invitation? Create a credential on your device, join the group and open what it protects.</p>
              <Link href="/onboarding" prefetch={false} className="btn btn--line">Get started <span className="arrow">→</span></Link>
            </li>
            <li>
              <h3>Build with it</h3>
              <p>Install the SDK, gate a page in your own application, and verify grants on your own server.</p>
              <Link href="/developers/quickstart" className="btn btn--line">Read the quickstart <span className="arrow">→</span></Link>
            </li>
            <li>
              <h3>Check the claims</h3>
              <p>Routing measurements, live journeys, test results, contract addresses and transactions, with the commands to repeat them.</p>
              <Link href="/evidence" prefetch={false} className="btn btn--line">See the evidence <span className="arrow">→</span></Link>
            </li>
          </ul>
          <p className="small muted" style={{ marginTop: 18 }}>
            Contracts on BNB testnet: <a className="textlink" href={`${DEPLOYMENT.explorer}/address/${DEPLOYMENT.contracts.registry}`} target="_blank" rel="noreferrer noopener">GateRegistry ↗</a> and <a className="textlink" href={`${DEPLOYMENT.explorer}/address/${DEPLOYMENT.contracts.actionGate}`} target="_blank" rel="noreferrer noopener">ActionGate ↗</a>.
          </p>
        </section>
      </main>
      <Footer />
    </>
  );
}
