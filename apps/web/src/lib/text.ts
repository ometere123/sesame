/** A day as well as a time: things here last from minutes to months. */
export const dateAndTime = (seconds: number): string => new Date(seconds * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Some protected texts repeat their title as the first line, where it is already shown as a heading. */
export function withoutTitle({ title, body }: { title: string; body: string }): string {
  const [first, ...rest] = body.split('\n');
  return first!.trim() === title.trim() ? rest.join('\n').trimStart() : body;
}
