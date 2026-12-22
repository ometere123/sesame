/** Server-side access to the documentation: articles, navigation, search index and Markdown. */
import { Marked } from 'marked';
import content from './content.generated.json';
import reference from '../../content/reference.json';

export type Section = 'docs' | 'developers';
export type Article = (typeof content.docs)[number];
export interface NavItem { href: string; title: string }
export interface NavGroup { title: string; items: NavItem[] }
export interface SearchEntry { href: string; title: string; context: string; text: string }

export const articles = (section: Section): Article[] => content[section];
export const article = (section: Section, slug: string) => content[section].find((a) => a.slug === slug);

function grouped(section: Section): NavGroup[] {
  const groups: NavGroup[] = [];
  for (const a of content[section]) {
    let group = groups.find((g) => g.title === a.group);
    if (!group) groups.push((group = { title: a.group, items: [] }));
    group.items.push({ href: `/${section}/${a.slug}`, title: a.title });
  }
  return groups;
}

export function navigation(section: Section): NavGroup[] {
  const groups = grouped(section);
  if (section === 'docs') {
    groups.find((g) => g.title === 'Security')?.items.splice(1, 0, { href: '/docs/threat-model', title: 'Threat model' });
    return groups;
  }
  const changelog = groups.findIndex((g) => g.title === 'Changelog');
  groups.splice(changelog < 0 ? groups.length : changelog, 0,
    { title: 'Reference', items: [
      { href: '/developers/api', title: 'HTTP API' },
      { href: '/developers/sdk', title: 'TypeScript SDK' },
      { href: '/developers/contracts', title: 'Contracts' },
      { href: '/developers/errors', title: 'Error codes' },
      { href: '/developers/schemas', title: 'Data schemas' },
      { href: '/developers/downloads', title: 'Downloads' }
    ] },
    { title: 'Tools', items: [
      { href: '/developers/explorer', title: 'Gate explorer' },
      { href: '/developers/deployment', title: 'Deployment' }
    ] });
  return groups;
}

export const slugify = (text: string) => text.toLowerCase().replace(/[`'’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const headings = (body: string) =>
  [...body.replace(/```[\s\S]*?```/g, '').matchAll(/^## (.+)$/gm)].map((m) => ({ id: slugify(m[1]!), title: m[1]!.replace(/`/g, '') }));

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Deliberately small: comments, strings and keywords. Input is escaped before any markup is added. */
export function highlight(code: string, lang: string): string {
  if (lang !== 'ts' && lang !== 'json' && lang !== 'bash') return escape(code);
  const token =
    lang === 'bash'
      ? /(?<comment>(?:^|\s)#[^\n]*)|(?<string>'[^'\n]*'|"[^"\n]*")|(?<keyword>(?!x)x)/gm
      : /(?<comment>\/\*[\s\S]*?\*\/|\/\/[^\n]*)|(?<string>'[^'\n]*'|"[^"\n]*"|`[^`]*`)|(?<keyword>\b(?:import|from|export|const|let|await|async|function|return|if|else|for|new|type|interface|throw|try|catch|instanceof|true|false|null)\b)/g;
  let out = '';
  let last = 0;
  for (const match of code.matchAll(token)) {
    const { comment, string } = match.groups!;
    out += escape(code.slice(last, match.index)) + `<span class="${comment ? 'c' : string ? 's' : 'k'}">${escape(match[0])}</span>`;
    last = match.index + match[0].length;
  }
  return out + escape(code.slice(last));
}

export const codeBlock = (code: string, lang: string) =>
  `<div class="codeblock"><button type="button" data-copy aria-label="Copy code">Copy</button><pre class="code" tabindex="0"><code>${highlight(code, lang)}</code></pre></div>`;

const marked = new Marked({
  renderer: {
    heading({ tokens, depth, text }) {
      return `<h${depth} id="${slugify(text)}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
    },
    code({ text, lang }) {
      return codeBlock(text, lang ?? '');
    }
  }
});

/** The articles are our own files; they are not user input. */
export const render = (markdown: string) =>
  (marked.parse(markdown, { async: false }) as string).replaceAll('<table>', '<div class="tablewrap" tabindex="0"><table>').replaceAll('</table>', '</table></div>');

const plain = (body: string) => body.replace(/```[\s\S]*?```/g, ' ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[#|*`>-]+/g, ' ').replace(/\s+/g, ' ').trim();

export function searchIndex(): SearchEntry[] {
  const entries: SearchEntry[] = (['docs', 'developers'] as const).flatMap((section) =>
    content[section].map((a) => ({ href: `/${section}/${a.slug}`, title: a.title, context: section === 'docs' ? 'Documentation' : 'Developers', text: `${a.summary} ${plain(a.body)}` }))
  );
  for (const e of reference.endpoints) entries.push({ href: `/developers/api#${e.id}`, title: `${e.method} ${e.path}`, context: 'HTTP API', text: `${e.title} ${e.description}` });
  for (const s of reference.sdk) entries.push({ href: `/developers/sdk#${slugify(s.name)}`, title: s.name, context: 'SDK', text: s.doc });
  for (const e of reference.errors) entries.push({ href: `/developers/errors#${slugify(e.code)}`, title: e.code, context: 'Error code', text: e.message });
  return entries;
}
