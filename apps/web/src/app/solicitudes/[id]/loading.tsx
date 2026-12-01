import { SkeletonPage } from '@/components/ui/skeleton';

/** The request detail page while it loads. */
export default function Loading() {
  return <SkeletonPage shape="detail" />;
}
