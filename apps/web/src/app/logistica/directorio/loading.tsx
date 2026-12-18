import type { ReactElement } from "react";

const TAB_COUNT = 4;
const ROW_COUNT = 8;

function SkeletonBlock({ className }: { className: string }): ReactElement {
  return <div aria-hidden="true" className={`animate-pulse rounded-md bg-gray-200 ${className}`} />;
}

export default function LogisticsDirectoryLoading(): ReactElement {
  return (
    <div className="space-y-6" aria-busy="true">
      <div className="flex items-center justify-between gap-4">
        <SkeletonBlock className="h-8 w-48" />
        <SkeletonBlock className="h-10 w-28" />
      </div>

      <div className="flex gap-2">
        {Array.from({ length: TAB_COUNT }, (_, index) => (
          <SkeletonBlock key={index} className="h-9 w-28" />
        ))}
      </div>

      <div className="flex flex-wrap gap-3">
        <SkeletonBlock className="h-10 w-64" />
        <SkeletonBlock className="h-10 w-40" />
      </div>

      <div className="space-y-3 rounded-lg border border-gray-200 p-4">
        <SkeletonBlock className="h-5 w-full" />
        {Array.from({ length: ROW_COUNT }, (_, index) => (
          <SkeletonBlock key={index} className="h-10 w-full" />
        ))}
      </div>
    </div>
  );
}