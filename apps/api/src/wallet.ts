/**
 * Joining with a BNB wallet, an approved exception: see docs/EXCEPTIONS.md. The wallet shows itself
 * once, when a card is put forward. It is never part of a later visit or claim.
 *
 * Invariants:
 * - A signed message is good once and only for the group, card, chain, web site and time in it.
 * - Balance and contract signatures are read at one finalized block.
 * - A wallet puts forward one card per group. What is kept is a keyed hash of the wallet and group.
 *   No address is stored or logged, and the organiser is not told it.
 * - It only adds to the waiting list. An organiser's publication lets people in, as always.
 */
import { Hono } from 'hono';
import {
  BaseError, ContractFunctionRevertedError, ContractFunctionZeroDataError, encodeFunctionData, erc20Abi, ExecutionRevertedError, formatUnits, getAddress, hashMessage, parseAbi, parseUnits, recoverAddress,
  type Address, type Hex, type PublicClient
} from 'viem';
import {
  CHAIN_ID, MAX_MEMBERS, placeholderCommitment, WALLET_MESSAGE_SECONDS, walletChallengeRequest, walletEnrollmentRequest, walletMessage, walletRuleRequest,
  type TokenKind, type WalletChallengeView, type WalletRule
} from '@saesame/types';
import { gateFor } from './access.ts';
import { admit, type Lanes } from './admission.ts';
import { finalizedGate, read, rpc } from './chain.ts';
import { ApiError, now, randomHex, sha256Hex, type Env } from './env.ts';
import { auditEntry, gateRecord, membershipEnd } from './gates.ts';
import { body, ok, type App } from './http.ts';
import { assertAudience } from './websites.ts';

/** Per gate and minute. See admission.ts. */
export const WALLET_LANES: Lanes = { free: 30, paid: 120, bits: 17 };
/** Signatures checked for one message: one, or another after a lost answer. */
const TRIES = 3;
/** Enough for contract wallets that check several signers, and a bound for those that would never end. */
const SIGNATURE_GAS = 3_000_000n;
const VALID_SIGNATURE = '0x1626ba7e';

const tokenAbi = parseAbi([
  'function supportsInterface(bytes4) view returns (bool)',
  'function balanceOf(address,uint256) view returns (uint256)',
  'function isValidSignature(bytes32,bytes) view returns (bytes4)'
]);
const INTERFACE: Partial<Record<TokenKind, Hex>> = { erc721: '0x80ac58cd', erc1155: '0xd9b67a26' };

interface RuleRow {
  rule_id: string;
  kind: TokenKind;
  token: Address | null;
  token_id: string | null;
  minimum: string;
  amount: string;
  member_days: number | null;
}
/** Off, no rule applies, and one set earlier waits. People who joined with a wallet stay members. */
const walletJoining = (env: Env): boolean => env.WALLET_JOINING === 'on';
const ruleRow = async (env: Env, gateId: string) => !walletJoining(env) ? null : env.DB.prepare('SELECT * FROM wallet_rules WHERE gate_id = ?1').bind(gateId).first<RuleRow>();
const view = (row: RuleRow): WalletRule => ({ kind: row.kind, token: row.token, tokenId: row.token_id, minimum: row.minimum, amount: row.amount, memberDays: row.member_days });

/** The rule members are shown, or null where joining needs an invitation. */
export async function walletRuleOf(env: Env, gateId: string): Promise<WalletRule | null> {
  const row = await ruleRow(env, gateId);
  return row ? view(row) : null;
}

/** The contract answered and refused, as opposed to the chain not answering. */
const refused = (error: unknown): boolean => error instanceof BaseError && error.walk((e) => e instanceof ContractFunctionRevertedError || e instanceof ContractFunctionZeroDataError || e instanceof ExecutionRevertedError) !== null;

/** A read of somebody else's contract: null if it refuses, closed if the chain does not answer. */
async function ask<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch (error) {
    if (refused(error)) return null;
    throw new ApiError('CHAIN_UNAVAILABLE');
  }
}

/** How many decimals the token has, after checking that it is what the organiser said. */
async function inspect(client: PublicClient, kind: TokenKind, token: Address | null, blockNumber: bigint): Promise<number> {
  if (kind === 'native') return 18;
  if (!token || !(await read(client.getCode({ address: token, blockNumber })))) throw new ApiError('TOKEN_INVALID');
  if (kind === 'erc20') {
    const decimals = await ask(client.readContract({ address: token, abi: erc20Abi, functionName: 'decimals', blockNumber }));
    if (decimals === null || decimals > 36) throw new ApiError('TOKEN_INVALID');
    return decimals;
  }
  if ((await ask(client.readContract({ address: token, abi: tokenAbi, functionName: 'supportsInterface', args: [INTERFACE[kind]!], blockNumber }))) !== true) throw new ApiError('TOKEN_INVALID');
  return 0;
}

async function holds(client: PublicClient, rule: RuleRow, wallet: Address, blockNumber: bigint): Promise<bigint> {
  if (rule.kind === 'native') return read(client.getBalance({ address: wallet, blockNumber }));
  const at = { address: rule.token!, blockNumber } as const;
  const balance =
    rule.kind === 'erc1155'
      ? ask(client.readContract({ ...at, abi: tokenAbi, functionName: 'balanceOf', args: [wallet, BigInt(rule.token_id!)] }))
      : ask(client.readContract({ ...at, abi: erc20Abi, functionName: 'balanceOf', args: [wallet] }));
  return (await balance) ?? 0n;
}

/** A key's own signature, or that of a contract wallet as ERC-1271 describes it. */
async function signedBy(client: PublicClient, wallet: Address, message: string, signature: Hex, blockNumber: bigint): Promise<boolean> {
  const hash = hashMessage(message);
  const signer = await recoverAddress({ hash, signature }).catch(() => null);
  if (signer === wallet) return true;
  if (!(await read(client.getCode({ address: wallet, blockNumber })))) return false;
  const data = encodeFunctionData({ abi: tokenAbi, functionName: 'isValidSignature', args: [hash, signature] });
  const answer = await ask(client.call({ to: wallet, data, blockNumber, gas: SIGNATURE_GAS }));
  // One word, padded, as the ABI encodes a bytes4.
  return answer?.data === `${VALID_SIGNATURE}${'0'.repeat(56)}`;
}

/**
 * Keyed, so that somebody with a copy of the database cannot try addresses. The key follows from the
 * issuer key, which never changes: a new one would let every wallet join again.
 */
async function keyedHash(env: Env, ...parts: string[]): Promise<string> {
  if (!env.ISSUER_SIGNING_KEY) throw new ApiError('NOT_CONFIGURED');
  const text = new TextEncoder();
  const mac = async (key: BufferSource, value: string) =>
    crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), text.encode(value));
  const key = await mac(text.encode(env.ISSUER_SIGNING_KEY.trim().toLowerCase()), 'saesame.wallet-hash.v1');
  return [...new Uint8Array(await mac(key, parts.join('|')))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const wallet = new Hono<App>();

/** A message to sign for one card. Asks for no address. */
wallet.post('/wallet/challenges', async (c) => {
  const input = await body(c, walletChallengeRequest);
  const record = await gateRecord(c.env, input.gateId);
  await assertAudience(c.env, input.gateId, record.parsed, input.audience);
  const rule = await ruleRow(c.env, input.gateId);
  if (!rule) throw new ApiError('NOT_FOUND');
  if (input.commitment === placeholderCommitment(input.gateId).toString()) throw new ApiError('INVALID_REQUEST');
  await admit(c.env, `wallet:${input.gateId}`, WALLET_LANES, input.work);
  const nonce = randomHex(32).slice(2);
  const expiresAt = now() + WALLET_MESSAGE_SECONDS;
  await c.env.DB.prepare('INSERT INTO wallet_challenges (nonce_hash, gate_id, rule_id, commitment, audience, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
    .bind(await sha256Hex(nonce), input.gateId, rule.rule_id, input.commitment, input.audience, expiresAt)
    .run();
  return ok(c, { nonce, expiresAt } satisfies WalletChallengeView, 201);
});

/** Checks the signature and the balance, then puts the card on the waiting list. */
wallet.post('/wallet/enrollments', async (c) => {
  const input = await body(c, walletEnrollmentRequest);
  const nonceHash = await sha256Hex(input.nonce);
  const { gateId, commitment } = input;
  // Everything the message names was fixed when it was made, so it cannot be used for anything else.
  const challenge = await c.env.DB.prepare(
    `UPDATE wallet_challenges SET tries = tries + 1 WHERE nonce_hash = ?1 AND gate_id = ?2 AND commitment = ?3 AND audience = ?4 AND expires_at > ?5 AND tries < ?6 AND claim IS NULL RETURNING rule_id, expires_at`
  )
    .bind(nonceHash, gateId, commitment, input.audience, now(), TRIES)
    .first<{ rule_id: string; expires_at: number }>();
  if (!challenge) throw new ApiError('INVALID_CHALLENGE');
  const rule = await ruleRow(c.env, gateId);
  if (!rule || rule.rule_id !== challenge.rule_id) throw new ApiError('INVALID_CHALLENGE');

  const address = getAddress(input.address);
  const client = rpc(c.env);
  // The site may have lost its approval since the message was made.
  await assertAudience(c.env, gateId, (await gateRecord(c.env, gateId)).parsed, input.audience);
  const state = await finalizedGate(c.env, client, gateId);
  const message = walletMessage({ audience: input.audience, address, gateId, commitment, nonce: input.nonce, expiresAt: challenge.expires_at });
  if (!(await signedBy(client, address, message, input.signature, state.blockNumber))) throw new ApiError('SIGNATURE_INVALID');
  if ((await holds(client, rule, address, state.blockNumber)) < BigInt(rule.minimum)) throw new ApiError('WALLET_NOT_ELIGIBLE');

  const walletHash = await keyedHash(c.env, 'wallet', String(CHAIN_ID), gateId, address.toLowerCase());
  const cardHash = await keyedHash(c.env, 'card', String(CHAIN_ID), gateId, address.toLowerCase(), commitment);
  const claim = randomHex(16);
  const memberUntil = rule.member_days === null ? null : membershipEnd(rule.member_days);
  const claimed = 'EXISTS (SELECT 1 FROM wallet_challenges w WHERE w.nonce_hash = ?1 AND w.claim = ?2)';
  const [spent] = await c.env.DB.batch([
    // Every condition is in this one statement. The others follow only if it applied.
    c.env.DB.prepare(
      `UPDATE wallet_challenges SET claim = ?2 WHERE nonce_hash = ?1 AND claim IS NULL
         AND EXISTS (SELECT 1 FROM wallet_rules r WHERE r.gate_id = ?3 AND r.rule_id = ?4)
         AND NOT EXISTS (SELECT 1 FROM wallet_cards w WHERE w.gate_id = ?3 AND w.wallet_hash = ?5 AND w.card_hash <> ?6)
         AND NOT EXISTS (SELECT 1 FROM issuer_members m WHERE m.gate_id = ?3 AND m.commitment = ?7 AND m.expires_at IS NULL)
         AND ((SELECT COUNT(*) FROM issuer_members m WHERE m.gate_id = ?3) < ?8 OR EXISTS (SELECT 1 FROM issuer_members m WHERE m.gate_id = ?3 AND m.commitment = ?7))`
    ).bind(nonceHash, claim, gateId, rule.rule_id, walletHash, cardHash, commitment, MAX_MEMBERS),
    c.env.DB.prepare(`INSERT INTO wallet_cards (gate_id, wallet_hash, card_hash) SELECT ?3, ?4, ?5 WHERE ${claimed} ON CONFLICT DO NOTHING`).bind(nonceHash, claim, gateId, walletHash, cardHash),
    c.env.DB.prepare(
      `INSERT INTO issuer_members (gate_id, position, commitment, expires_at, by_wallet)
       SELECT ?3, (SELECT COALESCE(MAX(position), -1) + 1 FROM issuer_members m WHERE m.gate_id = ?3), ?4, ?5, 1 WHERE ${claimed}
       ON CONFLICT (gate_id, commitment) DO UPDATE SET
         readmit = CASE WHEN revoked_epoch IS NULL THEN readmit ELSE 1 END, revoked_epoch = NULL, by_wallet = 1,
         expires_at = CASE WHEN excluded.expires_at IS NULL THEN NULL ELSE MAX(excluded.expires_at, issuer_members.expires_at) END`
    ).bind(nonceHash, claim, gateId, commitment, memberUntil),
    // A publication under way must notice somebody it had counted as gone.
    c.env.DB.prepare(
      `UPDATE gates SET member_version = member_version + 1 WHERE gate_id = ?3 AND ${claimed} AND EXISTS (SELECT 1 FROM issuer_members WHERE gate_id = ?3 AND commitment = ?4 AND readmit = 1)`
    ).bind(nonceHash, claim, gateId, commitment),
    c.env.DB.prepare('DELETE FROM wallet_challenges WHERE nonce_hash = ?1 AND claim = ?2').bind(nonceHash, claim)
  ]);
  const member = await c.env.DB.prepare('SELECT revoked_epoch, expires_at FROM issuer_members WHERE gate_id = ?1 AND commitment = ?2').bind(gateId, commitment).first<{ revoked_epoch: number | null; expires_at: number | null }>();
  const done = () => ok(c, { gateId, status: 'awaiting-issuer-publication' as const, memberUntil: member!.expires_at }, 201);
  if (spent!.meta.changes === 1) return done();

  // Nothing was written. Say why.
  const card = await c.env.DB.prepare('SELECT card_hash FROM wallet_cards WHERE gate_id = ?1 AND wallet_hash = ?2').bind(gateId, walletHash).first<{ card_hash: string }>();
  if (card && card.card_hash !== cardHash) throw new ApiError('WALLET_USED');
  if (member) {
    // An end date is kept only by those whose membership ran out: this one was removed.
    if (member.revoked_epoch !== null) throw new ApiError('REVOKED');
    if (member.expires_at === null) {
      if (card) return done();
      throw new ApiError('ALREADY_ENROLLED');
    }
  }
  const size = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM issuer_members WHERE gate_id = ?1').bind(gateId).first<{ n: number }>();
  throw new ApiError((size?.n ?? 0) >= MAX_MEMBERS ? 'GATE_FULL' : 'INVALID_CHALLENGE');
});

export const walletAdmin = new Hono<App>();

walletAdmin.get('/gates/:gateId/wallet-rule', async (c) => {
  const gateId = await gateFor(c, c.req.param('gateId'), 'manage');
  const joined = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM wallet_cards WHERE gate_id = ?1').bind(gateId).first<{ n: number }>();
  return ok(c, { available: walletJoining(c.env), rule: await walletRuleOf(c.env, gateId), joined: joined?.n ?? 0 });
});

/** Sets the rule, or takes it away with null. People already on the list stay on it. */
walletAdmin.post('/gates/:gateId/wallet-rule', async (c) => {
  const gateId = await gateFor(c, c.req.param('gateId'), 'manage');
  const { rule } = await body(c, walletRuleRequest);
  if (rule && !walletJoining(c.env)) throw new ApiError('NOT_CONFIGURED');
  if (!rule) {
    await c.env.DB.batch([c.env.DB.prepare('DELETE FROM wallet_rules WHERE gate_id = ?1').bind(gateId), auditEntry(c.env, c.get('actor').id, 'wallet.rule', gateId, 'none')]);
    return ok(c, { rule: null });
  }
  if (await c.env.DB.prepare('SELECT 1 AS one FROM demo_sessions WHERE gate_id = ?1').bind(gateId).first()) throw new ApiError('INVALID_REQUEST');
  const client = rpc(c.env);
  const block = await read(client.getBlock({ blockTag: 'finalized' }));
  const decimals = await inspect(client, rule.kind, rule.token, block.number);
  if ((rule.amount.split('.')[1]?.length ?? 0) > decimals) throw new ApiError('INVALID_REQUEST');
  const minimum = parseUnits(rule.amount, decimals);
  if (minimum <= 0n || minimum >= 1n << 256n) throw new ApiError('INVALID_REQUEST');
  const row: RuleRow = { rule_id: randomHex(16), kind: rule.kind, token: rule.token ? getAddress(rule.token) : null, token_id: rule.tokenId, minimum: minimum.toString(), amount: formatUnits(minimum, decimals), member_days: rule.memberDays };
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT OR REPLACE INTO wallet_rules (gate_id, rule_id, kind, token, token_id, minimum, amount, member_days) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)')
      .bind(gateId, row.rule_id, row.kind, row.token, row.token_id, row.minimum, row.amount, row.member_days),
    auditEntry(c.env, c.get('actor').id, 'wallet.rule', gateId, row.kind)
  ]);
  return ok(c, { rule: view(row) });
});
