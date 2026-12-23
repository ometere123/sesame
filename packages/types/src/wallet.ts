/** Joining a group with a BNB wallet: the rule an organiser sets and the message a wallet signs. */
import { getAddress, type Address, type Hex } from 'viem';
import { createSiweMessage } from 'viem/siwe';
import { z } from 'zod';
import { admissionWork } from './admission.ts';
import { address, bytes32, commitment, decimal } from './primitives.ts';
import { CHAIN_ID } from './protocol.ts';

export const TOKEN_KINDS = ['native', 'erc20', 'erc721', 'erc1155'] as const;
/** What a rule counts: tBNB, or one of three kinds of token. */
export type TokenKind = (typeof TOKEN_KINDS)[number];

/** How long a message to sign is good for. */
export const WALLET_MESSAGE_SECONDS = 600;

/** The least a wallet has to hold to put a card on the waiting list. */
export interface WalletRule {
  kind: TokenKind;
  /** The token contract on BNB testnet, or null for tBNB. */
  token: Address | null;
  /** ERC-1155 only. */
  tokenId: string | null;
  /** In the token's smallest unit. */
  minimum: string;
  /** The same amount as people read it. */
  amount: string;
  /** How many days a membership gained this way lasts, or null for no end. */
  memberDays: number | null;
}

export const walletRuleRequest = z.strictObject({
  rule: z
    .strictObject({
      kind: z.enum(TOKEN_KINDS),
      token: address.nullable(),
      tokenId: decimal.nullable(),
      amount: z.string().regex(/^(0|[1-9]\d{0,59})(\.\d{1,36})?$/),
      memberDays: z.number().int().min(1).max(3650).nullable()
    })
    .refine((r) => (r.kind === 'native') === (r.token === null) && (r.kind === 'erc1155') === (r.tokenId !== null), 'token and tokenId do not match the kind')
    .nullable()
});

/** An application's origin, exactly as a browser writes it. */
const origin = z.url().refine((value) => new URL(value).origin === value, 'not an origin');
export const walletChallengeRequest = z.strictObject({ gateId: bytes32, commitment, audience: origin, work: admissionWork.optional() });
export const walletEnrollmentRequest = z.strictObject({
  gateId: bytes32,
  commitment,
  audience: origin,
  address,
  nonce: z.string().regex(/^[0-9a-f]{64}$/),
  signature: z.string().regex(/^0x([0-9a-fA-F]{2}){1,4096}$/) as unknown as z.ZodType<Hex>
});

export interface WalletChallengeView {
  nonce: string;
  /** Unix time in seconds. */
  expiresAt: number;
}

export interface WalletMessage {
  /** Origin of the application that asks. The wallet warns if it is not the page in front of the user. */
  audience: string;
  address: Address;
  gateId: Hex;
  commitment: string;
  nonce: string;
  expiresAt: number;
}

/**
 * The text a wallet signs, in the Sign-In with Ethereum format (EIP-4361) that wallets recognise.
 * Both sides build it from its parts, so nothing in it is ever taken from somebody else's text.
 */
export function walletMessage(m: WalletMessage): string {
  return createSiweMessage({
    domain: new URL(m.audience).host,
    address: getAddress(m.address),
    statement: 'Put this Saesame card on the waiting list of this group. This is free and sends no transaction. The service sees this wallet now. Later visits use only the card.',
    uri: m.audience,
    version: '1',
    chainId: CHAIN_ID,
    nonce: m.nonce,
    issuedAt: new Date((m.expiresAt - WALLET_MESSAGE_SECONDS) * 1000),
    expirationTime: new Date(m.expiresAt * 1000),
    resources: [`urn:saesame:group:${m.gateId}`, `urn:saesame:card:${m.commitment}`]
  });
}
