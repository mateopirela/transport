import { SkeletonPage } from '@/components/ui/skeleton';

/** Logística's inbox while it loads (docs/plan-fulmis.md §1.5): a table, pulsing. */
export default function Loading() {
  return <SkeletonPage shape="list" />;
}
