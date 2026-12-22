import { z } from 'zod';
import type { Address, Hex } from 'viem';

export const bytes32 = z.string().regex(/^0x[0-9a-f]{64}$/) as unknown as z.ZodType<Hex>;
/** Randomness from a holder. All zeros means a broken client, not a random value. */
export const holderNonce = bytes32.refine((value) => !/^0x0{64}$/.test(value), 'not random') as unknown as z.ZodType<Hex>;
export const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/) as unknown as z.ZodType<Address>;
/** A field element as a decimal string. */
export const decimal = z.string().regex(/^(0|[1-9][0-9]{0,77})$/);
/** The order of the proof system's scalar field. */
export const SNARK_SCALAR_FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const inField = (value: string) => /^[0-9]+$/.test(value) && BigInt(value) < SNARK_SCALAR_FIELD;
/**
 * A canonical field element. Values differing by the field order hash alike, so accepting both
 * would let one credential appear as two members and outlive the revocation of one of them.
 */
export const fieldElement = decimal.refine(inField, 'not a canonical field element');
/** A member commitment: canonical and not the zero leaf that marks a revoked member. */
export const commitment = fieldElement.refine((value) => value !== '0', 'zero is not a commitment');
export const signature = z.string().regex(/^0x[0-9a-fA-F]{130}$/) as unknown as z.ZodType<Hex>;
