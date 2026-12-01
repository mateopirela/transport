import { SkeletonPage } from '@/components/ui/skeleton';

/** The solicitudes page while it loads: header and a table. */
export default function Loading() {
  return <SkeletonPage shape="list" />;
}
