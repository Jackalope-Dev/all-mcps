import {
  CuratedHubPage,
  curatedHubMetadata,
} from '@/components/directory/CuratedHub';

// Live list from D1 (edge-cached, lib/curatedHubs.ts). D1 is not reachable at
// build, so a prerender would bake in an empty, noindexed page.
export const dynamic = 'force-dynamic';

export const generateMetadata = () => curatedHubMetadata('official', 1);

export default function Page() {
  return <CuratedHubPage hub="official" page={1} />;
}
