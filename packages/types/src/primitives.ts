import { z } from 'zod';
import type { Address, Hex } from 'viem';

export const bytes32 = z.string().regex(/^0x[0-9a-f]{64}$/) as unknown as z.ZodType<Hex>;
export const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/) as unknown as z.ZodType<Address>;
/** A field element as a decimal string. */
export const decimal = z.string().regex(/^(0|[1-9][0-9]{0,77})$/);
export const signature = z.string().regex(/^0x[0-9a-fA-F]{130}$/) as unknown as z.ZodType<Hex>;
