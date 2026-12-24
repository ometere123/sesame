/**
 * Bundles the Markdown articles into one module for the web app, inlining any
 * `<!-- include: path -->` so that published code samples are the type-checked files themselves.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

function articles(section) {
  return readdirSync(new URL(`apps/web/content/${section}/`, root))
    .filter((file) => file.endsWith('.md'))
    .map((file) => {
      const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(read(`apps/web/content/${section}/${file}`));
      if (!match) throw new Error(`${section}/${file}: missing front matter`);
      const meta = Object.fromEntries(match[1].split('\n').map((line) => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()]));
      for (const key of ['title', 'group', 'order', 'summary']) if (!meta[key]) throw new Error(`${section}/${file}: front matter needs ${key}`);
      const body = match[2].replace(/<!-- include: (\S+) -->/g, (_, path) => `\`\`\`${path.endsWith('.json') ? 'json' : 'ts'}\n${read(path).trimEnd()}\n\`\`\``);
      return { slug: file.slice(0, -3), title: meta.title, group: meta.group, order: Number(meta.order), summary: meta.summary, body };
    })
    .sort((a, b) => a.order - b.order);
}

const content = { docs: articles('docs'), developers: articles('developers') };

// A link to a page that does not exist fails the build.
const known = new Set([
  ...content.docs.map((a) => `/docs/${a.slug}`),
  ...content.developers.map((a) => `/developers/${a.slug}`),
  ...['api', 'sdk', 'contracts', 'errors', 'schemas', 'downloads', 'deployment', 'explorer'].map((s) => `/developers/${s}`),
  ...['/docs', '/docs/threat-model', '/developers', '/verify', '/credentials', '/join', '/redeem', '/settings', '/issuer', '/issuer/websites', '/break-in', '/routing', '/access', '/evidence']
]);
for (const article of [...content.docs, ...content.developers]) {
  for (const [, href] of article.body.matchAll(/\]\((\/[^)#\s]*)/g)) {
    if (!known.has(href)) throw new Error(`${article.slug}: link to unknown page ${href}`);
  }
}

writeFileSync(new URL('apps/web/src/lib/content.generated.json', root), `${JSON.stringify(content)}\n`);
console.log(`content: ${content.docs.length} documentation and ${content.developers.length} developer articles`);
