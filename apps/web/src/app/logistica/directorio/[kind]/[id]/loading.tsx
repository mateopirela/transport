export default function LogisticsDirectoryDetailLoading() {
  return (
    <div
      className="space-y-6"
      role="status"
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">Cargando…</span>

      <div className="space-y-2">
        <div className="h-4 w-32 animate-pulse rounded bg-gray-200" />
        <div className="h-8 w-72 animate-pulse rounded bg-gray-200" />
        <div className="h-6 w-28 animate-pulse rounded-full bg-gray-200" />
      </div>

      <section className="space-y-3">
        <div className="h-6 w-40 animate-pulse rounded bg-gray-200" />
        {Array.from({ length: 3 }).map((_, index) => (
          <div
            key={index}
            className="space-y-3 rounded-lg border border-gray-200 p-4"
          >
            <div className="flex items-center justify-between gap-4">
              <div className="h-5 w-48 animate-pulse rounded bg-gray-200" />
              <div className="h-6 w-24 animate-pulse rounded-full bg-gray-200" />
            </div>
            <div className="h-4 w-full max-w-md animate-pulse rounded bg-gray-200" />
            <div className="h-4 w-2/3 max-w-sm animate-pulse rounded bg-gray-200" />
            <div className="flex gap-2">
              <div className="h-9 w-24 animate-pulse rounded bg-gray-200" />
              <div className="h-9 w-24 animate-pulse rounded bg-gray-200" />
              <div className="h-9 w-36 animate-pulse rounded bg-gray-200" />
            </div>
          </div>
        ))}
      </section>

      <section className="space-y-3">
        <div className="h-6 w-48 animate-pulse rounded bg-gray-200" />
        {Array.from({ length: 2 }).map((_, index) => (
          <div key={index} className="flex gap-3">
            <div className="mt-1 h-3 w-3 animate-pulse rounded-full bg-gray-200" />
            <div className="flex-1 space-y-2">
              <div className="h-4 w-56 animate-pulse rounded bg-gray-200" />
              <div className="h-4 w-full max-w-lg animate-pulse rounded bg-gray-200" />
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}