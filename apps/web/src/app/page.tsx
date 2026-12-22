import Link from 'next/link';
import { AnonymitySet } from '@/components/anonymity';
import { Mixnet } from '@/components/mixnet';
import { Footer, SiteNav } from '@/components/site';
import { DEPLOYMENT } from '@/lib/deployment';

const FLOWS = [
  ['F1', 'Read the gate’s current root', 'BNB testnet RPC', 'That someone asked about a gate, from a mixnet exit'],
  ['F2', 'Policy and one-time challenge', 'Gate service', 'That someone is about to prove eligibility'],
  ['F3', 'Download the whole group', 'Gate service', 'Nothing about who: every holder gets identical bytes'],
  ['F4', 'Submit the proof', 'Gate service', 'That some member of the group is eligible'],
  ['F5', 'Fetch protected content', 'Gate service', 'What was read, by an unnamed short-lived capability'],
  ['F6', 'Redeem and check status', 'Gate service → BNB testnet', 'One public ticket per credential per action']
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
                Saesame lets a service check that you are an eligible member without learning which member. Your browser builds the proof, and every protected request goes through the Nym mixnet or does not go at all.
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

        <section className="section">
          <div className="section__head">
            <div>
              <span className="eyebrow">For developers</span>
              <h2>Gate your own app.</h2>
            </div>
            <div>
              <p className="lead">The SDK is the same code this console runs: strict transport, chain checks, local proving.</p>
              <Link href="/developers/quickstart" className="textlink">Read the integration guide <span className="arrow">→</span></Link>
            </div>
          </div>
          <pre tabIndex={0} className="code">
            <code>
              <span className="k">const</span>{` client = createSaesameClient({ transport, apiUrl, rpcUrl, contracts,\n  audience: location.origin, trustedIssuers, loadArtifacts });\n\n`}
              <span className="k">await</span>{` client.connect();                 `}<span className="c">{'// Nym tunnel, or nothing'}</span>{`\n`}
              <span className="k">const</span>{` access = `}<span className="k">await</span>{` client.proveAccess({ gateId, secret });\n`}
              <span className="k">const</span>{` page = `}<span className="k">await</span>{` client.fetchResource(access, 'member-handbook');`}
            </code>
          </pre>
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

        <section className="cta">
          <div>
            <h2>Try it with a fictional member.</h2>
            <p className="muted" style={{ marginTop: 10 }}>A live gate on BNB testnet, a shared demo credential and a real proof in your browser.</p>
          </div>
          <div className="row">
            <Link href="/verify" prefetch={false} className="btn btn--primary">Launch the app <span className="arrow">→</span></Link>
            <a className="btn btn--line" href={`${DEPLOYMENT.explorer}/address/${DEPLOYMENT.contracts.registry}`} target="_blank" rel="noreferrer noopener">View the registry contract ↗</a>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
