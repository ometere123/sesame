import { describe, expect, it } from 'vitest';
import { dateAndTime, lastDay, readInvitation, withoutTitle } from './text';

describe('text shown to members', () => {
  it('drops a first line that repeats the title, and nothing else', () => {
    expect(withoutTitle({ title: 'Notes', body: 'Notes\n\nFirst.\n\nNotes' })).toBe('First.\n\nNotes');
    expect(withoutTitle({ title: 'Notes', body: 'First.\nNotes' })).toBe('First.\nNotes');
  });
  it('says the day, not only the hour', () => {
    expect(dateAndTime(Date.UTC(2027, 0, 15, 12) / 1000)).toMatch(/2027/);
  });
  it('names the last full day of a membership that ends at midnight', () => {
    expect(lastDay(Date.UTC(2027, 0, 16) / 1000)).toMatch(/15/);
  });
  it('reads an invitation from a link, its last part or the code alone', () => {
    const gate = `0x${'ab'.repeat(32)}`;
    const code = 'k'.repeat(43);
    expect(readInvitation(` https://saesame.vercel.app/join#gate=${gate}&invite=${code} `)).toEqual({ gateId: gate, invite: code });
    expect(readInvitation(`#gate=${gate}&invite=${code}`)).toEqual({ gateId: gate, invite: code });
    expect(readInvitation(code)).toEqual({ gateId: null, invite: code });
    expect(readInvitation(`https://elsewhere.test/#gate=0x1&invite=short`)).toEqual({ gateId: null, invite: null });
    expect(readInvitation('hello')).toEqual({ gateId: null, invite: null });
  });
});
