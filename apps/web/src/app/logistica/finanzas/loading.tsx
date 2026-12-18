export default function FinanzasLoading() {
  return (
    <div className="space-y-6" role="status" aria-busy="true" aria-live="polite">
      <div className="space-y-2">
        <div className="h-7 w-48 animate-pulse rounded bg-gray-200" />
        <div className="h-4 w-80 max-w-full animate-pulse rounded bg-gray-100" />
      </div>

      <div className="flex flex-wrap gap-3">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="h-9 w-28 animate-pulse rounded-md bg-gray-200" />
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 3 }).map((_, index) => (
          <div key={index} className="space-y-3 rounded-lg border border-gray-200 p-4">
            <div className="h-4 w-24 animate-pulse rounded bg-gray-200" />
            <div className="h-8 w-32 animate-pulse rounded bg-gray-200" />
            <div className="h-3 w-40 animate-pulse rounded bg-gray-100" />
          </div>
        ))}
      </div>

      <div className="space-y-3 rounded-lg border border-gray-200 p-4">
        <div className="h-5 w-40 animate-pulse rounded bg-gray-200" />
        {Array.from({ length: 5 }).map((_, index) => (
          <div key={index} className="flex items-center gap-4">
            <div className="h-4 w-1/4 animate-pulse rounded bg-gray-100" />
            <div className="h-4 w-1/4 animate-pulse rounded bg-gray-100" />
            <div className="h-4 w-1/6 animate-pulse rounded bg-gray-100" />
            <div className="h-4 w-1/6 animate-pulse rounded bg-gray-100" />
          </div>
        ))}
      </div>
    </div>
  );
}