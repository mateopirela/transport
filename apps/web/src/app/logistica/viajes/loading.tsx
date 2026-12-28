import { SkeletonPage } from '@/components/ui/skeleton';

/** The trips of Logística while they load (docs/plan-fulmis.md §1.5): a table, pulsing. */
export default function Loading() {
  return <SkeletonPage shape="list" />;
}
