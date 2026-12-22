import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ArticlePage } from '@/components/portal/article';
import { article } from '@/lib/content';

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const entry = article('developers', (await params).slug);
  return entry ? { title: entry.title, description: entry.summary } : {};
}

export default async function Page({ params }: Props) {
  const entry = article('developers', (await params).slug);
  if (!entry) notFound();
  return <ArticlePage section="developers" entry={entry} />;
}
