import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain script without types.
import { rawIpAddresses } from '../../scripts/evidence-lib.mjs';

describe('the evidence publisher’s address check', () => {
  it('refuses an unmasked address wherever it appears', () => {
    expect(rawIpAddresses('{"mix":"91.12.34.56"}')).toEqual(['91.12.34.56']);
    expect(rawIpAddresses('{"userAgent":"Chrome/131.0.0.0","ip":"10.1.2.3"}')).toEqual(['10.1.2.3']);
  });

  it('does not take a browser version for an address', () => {
    expect(rawIpAddresses('{"user-agent":"Mozilla/5.0 (X11) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"}')).toEqual([]);
  });
});
