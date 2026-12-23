import { describe, expect, it } from 'vitest';
import { namesKey, openNames, parseNames, sealNames, tidy } from './names';

const id = (n: number) => String(n).padStart(32, '0');

describe('private names', () => {
  it('come back only with the passphrase, and the file says nothing about them', async () => {
    const key = await namesKey('a long enough passphrase');
    const file = JSON.stringify(await sealNames(key, { [id(1)]: 'Ada from the reading group' }));
    expect(file).not.toMatch(/Ada|reading|00000001/);
    const sealed = parseNames(file);
    expect(await openNames(sealed, await namesKey('a long enough passphrase', sealed.kdf.salt))).toEqual({ [id(1)]: 'Ada from the reading group' });
    await expect(openNames(sealed, await namesKey('another passphrase', sealed.kdf.salt))).rejects.toThrow('Wrong passphrase');
    await expect(openNames({ ...sealed, ciphertext: sealed.ciphertext.replace(/^./, (c) => (c === 'A' ? 'B' : 'A')) }, key)).rejects.toThrow('altered');
  });

  it('refuses other files, short passphrases and anything that is not a name', async () => {
    for (const text of ['', '{}', '{"format":"saesame.credential","v":1}', JSON.stringify({ format: 'saesame.names', v: 1, kdf: { iterations: 1, salt: '' } })]) expect(() => parseNames(text)).toThrow('not a file of names');
    await expect(namesKey('short')).rejects.toThrow('8 characters');
    expect(tidy({ [id(1)]: ' Ada ', [id(2)]: '', [id(3)]: 7, constructor: 'x', '5': 'y', ['7'.repeat(76)]: 'Ben' })).toEqual({ [id(1)]: 'Ada', ['7'.repeat(76)]: 'Ben' });
    expect(tidy(null)).toEqual({});
  });
});
