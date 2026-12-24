#!/usr/bin/env node
/**
 * Prepares MegaFuel, NodeReal's gas sponsor, for this deployment on BNB testnet. For its owner.
 *
 *   NODEREAL_API_KEY=… node --import tsx scripts/megafuel.mjs            what would be done
 *   NODEREAL_API_KEY=… node --import tsx scripts/megafuel.mjs --apply    creates the policy
 *   node --import tsx scripts/megafuel.mjs --check                       would it pay now? No key needed
 *
 * The policy pays only for the relayer keys in relay/src/relayers.json, only for calls to the two
 * contracts that Saesame writes to, only for the functions it uses, and only up to the limits below.
 * It is empty until the owner sends it testnet BNB from the funding address. This script never sends
 * anything to the chain. The key is part of NodeReal's address, so no address or raw error is printed.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { formatEther, parseEther, toFunctionSelector } from 'viem';
import { actionGateAbi, gateRegistryAbi } from '@saesame/contracts';

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const DAY = 86_400;
const NAME = 'saesame-testnet';
/** NodeReal's receiver for BNB testnet, from its sponsor guidelines (docs.nodereal.io/docs/megafuel-sponsor-guidelines). */
export const RECEIVER = '0x96823AF694AC01Bdb22CA226BDaA64fDF00138Ab';
const WRITES = [[gateRegistryAbi, ['createGate', 'advanceRoot', 'setPaused']], [actionGateAbi, ['registerAction', 'redeem']]];

export function plan({ relayers, contracts, funding, now = Math.floor(Date.now() / 1000) }) {
  const limits = { maxGasCostPerAddr: parseEther('0.05').toString(), maxGasCostPerAddrPerDay: parseEther('0.005').toString(), maxTxCountPerAddrPerDay: '300' };
  return {
    policy: { name: NAME, chainID: 97, type: 0, minSupportedAmount: '0', start: now, end: now + 90 * DAY, ...limits, sponsorName: 'Saesame', fundingFromAddress: funding },
    whitelists: {
      FromAccountWhitelist: relayers,
      ToAccountWhitelist: contracts,
      ContractMethodSigWhitelist: WRITES.flatMap(([abi, names]) => names.map((name) => toFunctionSelector(abi.find((item) => item.type === 'function' && item.name === name))))
    }
  };
}

async function rpc(url, method, params, secret) {
  let answer;
  try {
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    answer = await response.json().catch(() => ({ error: { message: `HTTP ${response.status}` } }));
  } catch {
    // The original error can name the address, and with it the key.
    throw new Error(`${method}: NodeReal could not be reached`);
  }
  if (answer.error || answer.result === undefined) {
    const message = String(answer.error?.message ?? answer.message ?? 'no result');
    throw new Error(`${method}: ${secret ? message.replaceAll(secret, '[key]') : message}`);
  }
  return answer.result;
}

/** Creates the policy and its three lists. Returns the policy's id. */
export async function apply({ policy, whitelists }, url, secret, log = console.log) {
  const made = await rpc(url, 'pm_createPolicy', [policy], secret);
  if (!made?.uuid) throw new Error('pm_createPolicy: the answer names no policy');
  log(`policy   ${made.uuid}`);
  for (const [whitelistType, values] of Object.entries(whitelists)) {
    await rpc(url, 'pm_addToWhitelist', [{ policyUuid: made.uuid, whitelistType, values }], secret);
    log(`list     ${whitelistType}: ${values.length}`);
  }
  return made.uuid;
}

/** One question the sponsor should answer yes to once the policy has funds, and one it must not. */
export async function check(url, { relayers, contracts }) {
  const call = { from: relayers[0], to: contracts[1], value: '0x0', data: `${toFunctionSelector(actionGateAbi.find((i) => i.name === 'redeem'))}${'0'.repeat(832)}`, gas: '0x7a120' };
  const ask = async (over) => (await rpc(url, 'pm_isSponsorable', [{ ...call, ...over }])).sponsorable === true;
  return { ours: await ask({}), stranger: await ask({ from: '0x000000000000000000000000000000000000dEaD' }) };
}

async function main() {
  const deployment = read('deployments/bsc-testnet.json');
  const ours = { relayers: read('relay/src/relayers.json'), contracts: [deployment.contracts.GateRegistry.address, deployment.contracts.ActionGate.address], funding: deployment.deployer };
  if (process.argv.includes('--check')) {
    const { ours: yes, stranger } = await check('https://bsc-megafuel-testnet.nodereal.io', ours);
    console.log(`pays for our relayer: ${yes ? 'yes' : 'no'}\npays for a stranger:  ${stranger ? 'YES, close the policy' : 'no'}`);
    process.exitCode = yes && !stranger ? 0 : 1;
    return;
  }
  const wanted = plan(ours);
  console.log(JSON.stringify(wanted, null, 2));
  const next = `To fund it, send testnet BNB from ${ours.funding} to ${RECEIVER}. Check that address on NodeReal's own page first.\nAll that a policy may spend per relayer key: ${formatEther(BigInt(wanted.policy.maxGasCostPerAddr))} tBNB.`;
  if (!process.argv.includes('--apply')) {
    console.log(`\nNothing was created. Run again with --apply.\n${next}`);
    return;
  }
  const key = process.env.NODEREAL_API_KEY?.trim();
  if (!key) throw new Error('NODEREAL_API_KEY is not set');
  await apply(wanted, `https://open-platform-ap.nodereal.io/${key}/megafuel-testnet`, key);
  console.log(`\n${next}\nThen run --check, and set GAS_SPONSOR to "megafuel" for the Worker.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
