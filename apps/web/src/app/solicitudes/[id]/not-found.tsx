import Link from 'next/link';

import { Empty } from '@/components/ui/empty';
import { buttonVariants } from '@/components/ui/button';
import { pipelineCopy } from '@/lib/pipeline/copy';

const c = pipelineCopy.detail;

export default function NotFound() {
  return (
    <Empty
      title={c.notFound}
      description={c.notFoundHelp}
      action={
        <Link href="/solicitudes" className={buttonVariants({ variant: 'secondary' })}>
          {pipelineCopy.detail.back}
        </Link>
      }
    />
  );
}
