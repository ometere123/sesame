// The owner's script for the gas sponsor, against a stand-in for NodeReal.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { toFunctionSelector } from 'viem';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error a plain script
import { apply, check, plan } from '../../scripts/megafuel.mjs';
import { CONTRACTS, RELAYERS } from '../src/config.ts';

const KEY = 'k'.repeat(32);
const calls: Array<{ method: string; params: Array<Record<string, unknown>> }> = [];
let fail = false;
let base = '';
const server = createServer(async (req, res) => {
  let text = '';
  for await (const part of req) text += part;
  const { method, params } = JSON.parse(text);
  calls.push({ method, params });
  const result = method === 'pm_createPolicy' ? { uuid: 'policy-1' } : method === 'pm_isSponsorable' ? { sponsorable: params[0].from === RELAYERS[0] } : true;
  res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, ...(fail ? { error: { message: `no such key ${KEY}` } } : { result }) }));
});
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());

const ours = { relayers: RELAYERS, contracts: [CONTRACTS.registry, CONTRACTS.actionGate], funding: RELAYERS[0] };

describe('the MegaFuel script', () => {
  it('asks for a testnet policy that names our keys, contracts and functions and has limits', async () => {
    await apply(plan(ours), base, KEY, () => {});
    expect(calls.map((c) => c.method)).toEqual(['pm_createPolicy', 'pm_addToWhitelist', 'pm_addToWhitelist', 'pm_addToWhitelist']);
    expect(calls[0]!.params[0]).toMatchObject({ chainID: 97, type: 0 });
    for (const limit of ['maxGasCostPerAddr', 'maxGasCostPerAddrPerDay', 'maxTxCountPerAddrPerDay']) expect(Number(calls[0]!.params[0]![limit])).toBeGreaterThan(0);
    const lists = Object.fromEntries(calls.slice(1).map((c) => [c.params[0]!.whitelistType, c.params[0]!.values]));
    expect(lists.FromAccountWhitelist).toEqual(RELAYERS);
    expect(lists.ToAccountWhitelist).toEqual([CONTRACTS.registry, CONTRACTS.actionGate]);
    expect(lists.ContractMethodSigWhitelist).toHaveLength(5);
    expect(lists.ContractMethodSigWhitelist).toContain(toFunctionSelector('redeem(bytes32,bytes32,uint64,uint256,bytes32,uint256[8])'));
  });

  it('tells whether it pays for us and for a stranger', async () => {
    expect(await check(base, ours)).toEqual({ ours: true, stranger: false });
  });

  it('never repeats the key in an error', async () => {
    fail = true;
    const said = await apply(plan(ours), base, KEY, () => {}).catch((e: Error) => e.message);
    expect(said).toContain('[key]');
    expect(said).not.toContain(KEY);
    const unreachable = await apply(plan(ours), `http://127.0.0.1:1/${KEY}`, KEY, () => {}).catch((e: Error) => e.message);
    expect(unreachable).not.toContain(KEY);
  });
});
