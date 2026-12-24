/** A day as well as a time: things here last from minutes to months. */
export const dateAndTime = (seconds: number): string => new Date(seconds * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** The last full day of something that ends at midnight UTC. */
export const lastDay = (seconds: number): string => new Date((seconds - 1) * 1000).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

/** Below this a group hides its members poorly, and people should know. */
export const SMALL_GROUP = 20;

/** "1 person", "3 people". */
export const people = (count: number): string => (count === 1 ? '1 person' : `${count.toLocaleString()} people`);

/** Some protected texts repeat their title as the first line, where it is already shown as a heading. */
export function withoutTitle({ title, body }: { title: string; body: string }): string {
  const [first, ...rest] = body.split('\n');
  return first!.trim() === title.trim() ? rest.join('\n').trimStart() : body;
}

/** An invitation as it arrives: a link, the part after its #, or only the code. */
export function readInvitation(text: string): { gateId: string | null; invite: string | null } {
  const value = text.trim();
  const part = value.includes('#') ? value.slice(value.indexOf('#') + 1) : value;
  const named = new URLSearchParams(part.includes('=') ? part : '');
  const gate = named.get('gate');
  const invite = named.get('invite') ?? (part.includes('=') ? null : part);
  return { gateId: gate && /^0x[0-9a-f]{64}$/.test(gate) ? gate : null, invite: invite && /^[A-Za-z0-9_-]{43}$/.test(invite) ? invite : null };
}

/** A UTC month such as 202612 in words. */
export const monthName = (month: number): string => new Date(Date.UTC(Math.floor(month / 100), (month % 100) - 1, 1)).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
