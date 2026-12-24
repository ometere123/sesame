import { NextResponse, type NextRequest } from 'next/server';

/**
 * Content Security Policy. `connect-src` is part of the privacy guarantee: the page may open
 * connections only to its own static host and to the Nym network. The API and the BNB RPC are not
 * listed, so the browser itself refuses a direct request to them even if application code tried.
 */
export function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const dev = process.env.NODE_ENV === 'development';
  const csp = [
    "default-src 'self'",
    // No 'strict-dynamic': it would let a script element added by page code load from any host,
    // including the service, which the routing bypass test showed to be a way past connect-src.
    `script-src 'self' 'nonce-${nonce}' 'wasm-unsafe-eval'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    // Nym: topology from the validator, then a WebSocket to whichever gateway is chosen. Gateways
    // have no fixed host names, but every one that offers TLS offers it on port 9001. One on any
    // other port is refused here, and the page tries another gateway.
    `connect-src 'self' https://validator.nymtech.net https://*.nymtech.net wss://*:9001${dev ? ' ws:' : ''}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(dev ? [] : ['upgrade-insecure-requests'])
  ].join('; ');

  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('content-security-policy', csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('content-security-policy', csp);
  return response;
}

export const config = {
  matcher: [{ source: '/((?!_next/static|_next/image|artifacts|icon.svg|share.png).*)' }]
};
