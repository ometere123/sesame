import { describe, expect, it } from 'vitest';
import { dateAndTime, withoutTitle } from './text';

describe('text shown to members', () => {
  it('drops a first line that repeats the title, and nothing else', () => {
    expect(withoutTitle({ title: 'Notes', body: 'Notes\n\nFirst.\n\nNotes' })).toBe('First.\n\nNotes');
    expect(withoutTitle({ title: 'Notes', body: 'First.\nNotes' })).toBe('First.\nNotes');
  });
  it('says the day, not only the hour', () => {
    expect(dateAndTime(Date.UTC(2027, 0, 15, 12) / 1000)).toMatch(/2027/);
  });
});
