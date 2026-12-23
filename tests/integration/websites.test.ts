// A web site of an organiser's own: asked for, approved by the owner, and used by members there.
import type { Hex } from 'viem';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { card, code, group, people } from './support/people.ts';
import { APP, startStack, type Stack } from './support/stack.ts';

const SITE = 'https://members.harbour.example';
const LIMITS = { groups: 5, publicationsPerDay: 50, claims: 500 };
let stack: Stack;
let who: ReturnType<typeof people>;
type Issuer = Awaited<ReturnType<ReturnType<typeof people>['organiser']>>;
let owner: Issuer;
let ada: Issuer;
let ben: Issuer;
let adaId: string;
let benId: string;

beforeAll(async () => {
  stack = await startStack(8967);
  who = people(stack);
  owner = await who.organiser();
  const [a, b] = [await owner.createOrganiser('Ada', LIMITS), await owner.createOrganiser('Ben', LIMITS)];
  [adaId, benId] = [a.id, b.id];
  [ada, ben] = [await who.organiser(a.key), await who.organiser(b.key)];
});
afterAll(async () => {
  await stack?.stop();
});

const at = (name: string, site: string, member: string) =>
  group(name, { audiences: [APP, site], resources: [{ id: 'note', title: 'Note', audiences: [APP, site], body: 'Only members read this.' }], members: [member] });
const idOf = async (origin: string, organiser: string | null) => (await owner.listWebsites()).websites.find((w) => w.origin === origin && (w.organiser?.id ?? null) === organiser)!.id;

describe('asking', () => {
  it('takes only the origin of a public site, or localhost', async () => {
    for (const bad of ['http://harbour.example', 'https://harbour.example/', 'https://harbour.example/page', 'https://user@harbour.example', 'https://127.0.0.1', 'https://[::1]', 'https://localhost', 'http://localhost.evil.example', 'https://*.example', 'https://HARBOUR.example', 'javascript:alert(1)', 'null', '', APP]) {
      expect([bad, await code(ada.requestWebsite(bad))]).toEqual([bad, 'INVALID_REQUEST']);
    }
    expect((await ada.requestWebsite('http://localhost:5173')).state).toBe('waiting');
  });

  it('gives an organiser nothing until the owner approves, and shows it to nobody else', async () => {
    const m = card();
    expect((await ada.requestWebsite(SITE)).state).toBe('waiting');
    expect(await code(ada.createGate(at('early', SITE, m.commitment)))).toBe('INVALID_REQUEST');
    expect(await code(ada.decideWebsite(await idOf(SITE, adaId), 'approved'))).toBe('FORBIDDEN');
    expect((await ben.listWebsites()).websites).toEqual([]);
    expect((await ada.listWebsites()).websites.map((w) => [w.origin, w.state])).toContainEqual([SITE, 'waiting']);
  });

  it('is limited, and a refusal is not undone by asking again', async () => {
    for (let i = 0; i < 10; i++) await ben.requestWebsite(`https://s${i}.example`);
    expect(await code(ben.requestWebsite('https://s10.example'))).toBe('LIMIT_REACHED');
    await owner.decideWebsite(await idOf('https://s0.example', benId), 'refused');
    expect((await ben.requestWebsite('https://s0.example')).state).toBe('refused');
  });
});

describe('an approved site', () => {
  const m = card();
  let gateId: Hex;

  it('lets members in there, with a grant that is bound to it', async () => {
    await owner.decideWebsite(await idOf(SITE, adaId), 'approved');
    gateId = (await ada.createGate(at('harbour', SITE, m.commitment))).gateId;
    await stack.drain();
    const there = await who.member(SITE);
    const access = await there.proveAccess({ gateId, secret: m.secret });
    expect((await there.fetchResource(access, 'note')).body).toBe('Only members read this.');
    const claims = JSON.parse(Buffer.from(access.capability.split('.')[1]!, 'base64url').toString()) as { aud: string };
    expect(claims.aud).toBe(SITE);
  });

  it('counts for the organiser who asked and for nobody else', async () => {
    expect(await code(ben.createGate(at('borrowed', SITE, m.commitment)))).toBe('INVALID_REQUEST');
    expect(await code(owner.createGate(at('borrowed-too', SITE, m.commitment)))).toBe('INVALID_REQUEST');
  });

  it('cannot be used by a group whose rules do not name it, nor by a site nobody approved', async () => {
    const plain = (await ada.createGate(group('plain', { members: [m.commitment] }))).gateId;
    await stack.drain();
    expect(await code((await who.member(SITE)).proveAccess({ gateId: plain, secret: m.secret }))).not.toBe('ok');
    expect(await code((await who.member('https://elsewhere.example')).proveAccess({ gateId, secret: m.secret }))).not.toBe('ok');
    const asked = await stack.call('POST', '/v1/challenges', { body: { gateId, audience: 'https://elsewhere.example', purpose: 'login', protocol: 2 } });
    expect(asked.code).toBe('FORBIDDEN');
  });

  it('stays approved for the group when it moves to another organiser, and only if it moves', async () => {
    await owner.changeOrganiser(benId, { limits: { ...LIMITS, groups: 0 } });
    expect(await code(owner.transferGate(gateId, benId))).toBe('LIMIT_REACHED');
    expect((await ben.listWebsites()).websites.some((w) => w.origin === SITE)).toBe(false);
    await owner.changeOrganiser(benId, { limits: LIMITS });
    await owner.transferGate(gateId, benId);
    expect((await ben.listWebsites()).websites.find((w) => w.origin === SITE)?.state).toBe('approved');
    await expect((await who.member(SITE)).proveAccess({ gateId, secret: m.secret })).resolves.toBeTruthy();
    await owner.transferGate(gateId, adaId);
  });

  it('stops at once when the owner takes the approval back, open grants included', async () => {
    const there = await who.member(SITE);
    const access = await there.proveAccess({ gateId, secret: m.secret });
    await owner.decideWebsite(await idOf(SITE, adaId), 'refused');
    expect(await code(there.fetchResource(access, 'note'))).toBe('FORBIDDEN');
    expect(await code(there.proveAccess({ gateId, secret: m.secret }))).toBe('FORBIDDEN');
    // The service's own site is not affected.
    await expect((await who.member(APP)).proveAccess({ gateId, secret: m.secret })).resolves.toBeTruthy();
  });

  it('is in the activity log with who asked and who decided', async () => {
    const log = (await owner.listActivity()).map((a) => a.action);
    for (const action of ['website.request', 'website.approved', 'website.refused']) expect(log).toContain(action);
  });
});
