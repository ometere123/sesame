'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { namesKey, openNames, parseNames, sealNames, tidy, type Names, type NamesKey } from './names';
import { readNames, writeNames } from './storage';

/** The private names of whoever is signed in. Readable while their passphrase is unlocked in this tab. */
export function useNameBook(account: string | null) {
  const [exists, setExists] = useState(false);
  const [all, setAll] = useState<Names | null>(null);
  const held = useRef<NamesKey | null>(null);
  const turn = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    held.current = null;
    setAll(null);
    setExists(account !== null && readNames(account) !== null);
  }, [account]);

  /** Starts from what is stored, so names written in another tab are not lost. */
  const change = useCallback(
    (edit: (names: Names) => Names) => {
      const next = turn.current.then(async () => {
        const key = held.current;
        if (!account || !key) throw new Error('Unlock the names first.');
        const stored = readNames(account);
        const names = tidy(edit(stored ? await openNames(stored, key) : {}));
        writeNames(account, await sealNames(key, names));
        setExists(true);
        setAll(names);
      });
      turn.current = next.catch(() => {});
      return next;
    },
    [account]
  );

  return useMemo(
    () => ({
      exists,
      /** Null while locked. */
      all,
      async create(passphrase: string) {
        held.current = await namesKey(passphrase);
        await change((names) => names);
      },
      async unlock(passphrase: string) {
        const sealed = account ? readNames(account) : null;
        if (!sealed) throw new Error('No names are kept in this browser.');
        const key = await namesKey(passphrase, sealed.kdf.salt);
        const names = await openNames(sealed, key);
        held.current = key;
        setAll(names);
      },
      set: (added: Names) => change((names) => ({ ...names, ...added })),
      /** The encrypted list as text. It opens with the passphrase it is locked with here. */
      file(): string {
        const sealed = account ? readNames(account) : null;
        if (!sealed) throw new Error('No names are kept in this browser.');
        return JSON.stringify(sealed, null, 2);
      },
      /** Adds the names in a file to those here. For the same person, the file wins. Returns how many it held. */
      async take(text: string, passphrase: string): Promise<number> {
        const sealed = parseNames(text);
        const key = await namesKey(passphrase, sealed.kdf.salt);
        const names = await openNames(sealed, key);
        if (!held.current && account && readNames(account)) throw new Error('Unlock the names first.');
        // In a browser without names yet, the passphrase of the file becomes theirs.
        held.current ??= key;
        await change((mine) => ({ ...mine, ...names }));
        return Object.keys(names).length;
      }
    }),
    [account, all, change, exists]
  );
}
