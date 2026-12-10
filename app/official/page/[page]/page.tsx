import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  CuratedHubPage,
  curatedHubMetadata,
} from '@/components/directory/CuratedHub';
import { parseHubPageParam } from '@/lib/categoryPagination';

export const dynamic = 'force-dynamic';

type Params = Promise<{ page: string }>;

export async function generateMetadata({
  params,
}: {
  params: Params;
}): Promise<Metadata> {
  const page = parseHubPageParam((await params).page);
  if (page === null)
    return { title: 'Page Not Found', robots: { index: false } };
  return curatedHubMetadata('official', page);
}

export default async function Page({ params }: { params: Params }) {
  const page = parseHubPageParam((await params).page);
  if (page === null) notFound();
  return <CuratedHubPage hub="official" page={page} />;
}
