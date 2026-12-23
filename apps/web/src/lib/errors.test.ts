import { describe, expect, it } from 'vitest';
import { ERRORS } from '@saesame/sdk';
import { explain } from './errors';
import { JARGON } from './jargon';

describe('what people are told', () => {
  it('has words for every answer the service can give, and none of them are protocol terms', () => {
    for (const code of [...Object.keys(ERRORS), 'TUNNEL_UNAVAILABLE', 'TUNNEL_TIMEOUT', 'BAD_PASSPHRASE', 'NAMES_LOCKED', 'REVERTED']) {
      const { title, detail } = explain({ code });
      expect([code, title]).not.toEqual([code, 'That did not work']);
      expect([code, `${title} ${detail}`.match(JARGON)]).toEqual([code, null]);
    }
  });
});
