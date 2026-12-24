/**
 * Wallets that a browser extension puts into the page. Nothing else: no relay service, no code from
 * a wallet company, and no request before somebody presses the button.
 */
export interface Provider {
  request(call: { method: string; params?: unknown[] }): Promise<unknown>;
}
export interface FoundWallet {
  id: string;
  name: string;
  provider: Provider;
}

interface Announced {
  info?: { uuid?: string; name?: string };
  provider?: Provider;
}

/** Asks the page which wallets are there (EIP-6963), or takes the one older wallets leave behind. */
export function watchWallets(onChange: (wallets: FoundWallet[]) => void): () => void {
  const found = new Map<string, FoundWallet>();
  const report = () => {
    const legacy = (window as { ethereum?: Provider }).ethereum;
    onChange(found.size ? [...found.values()] : legacy ? [{ id: 'injected', name: 'Browser wallet', provider: legacy }] : []);
  };
  const heard = (event: Event) => {
    const { info, provider } = (event as CustomEvent<Announced>).detail ?? {};
    if (!info?.uuid || typeof provider?.request !== 'function') return;
    // The name is the extension's own word. It is shown as text and nothing follows from it.
    found.set(info.uuid, { id: info.uuid, name: String(info.name ?? 'Browser wallet').slice(0, 40), provider });
    report();
  };
  window.addEventListener('eip6963:announceProvider', heard);
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  report();
  return () => window.removeEventListener('eip6963:announceProvider', heard);
}

const isAddress = (value: unknown): value is `0x${string}` => typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value);

export async function addressOf(wallet: FoundWallet): Promise<`0x${string}`> {
  const accounts = await wallet.provider.request({ method: 'eth_requestAccounts' });
  const first = Array.isArray(accounts) ? accounts[0] : undefined;
  if (!isAddress(first)) throw Object.assign(new Error('The wallet gave no account.'), { code: 'WALLET_SILENT' });
  return first;
}

export async function signWith(wallet: FoundWallet, address: `0x${string}`, message: string): Promise<`0x${string}`> {
  const hex = `0x${Array.from(new TextEncoder().encode(message), (b) => b.toString(16).padStart(2, '0')).join('')}`;
  const signature = await wallet.provider.request({ method: 'personal_sign', params: [hex, address] });
  if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]+$/.test(signature)) throw Object.assign(new Error('The wallet did not sign.'), { code: 'WALLET_SILENT' });
  return signature as `0x${string}`;
}
