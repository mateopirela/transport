export default function DirectorioLoading() {
  return (
    <div
      className="space-y-6"
      role="status"
      aria-busy="true"
      aria-label="Cargando directorio"
    >
      <div className="space-y-2">
        <div className="h-8 w-48 animate-pulse rounded-md bg-gray-200" />
        <div className="h-4 w-80 max-w-full animate-pulse rounded-md bg-gray-100" />
      </div>

      <div className="flex gap-2">
        <div className="h-9 w-28 animate-pulse rounded-md bg-gray-200" />
        <div className="h-9 w-36 animate-pulse rounded-md bg-gray-200" />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-10 animate-pulse rounded-md bg-gray-100" />
        ))}
      </div>

      <div className="overflow-hidden rounded-lg border border-gray-200">
        <div className="h-10 animate-pulse bg-gray-100" />
        <div className="divide-y divide-gray-100">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 px-4 py-3">
              <div className="h-4 w-1/4 animate-pulse rounded bg-gray-200" />
              <div className="h-4 w-1/5 animate-pulse rounded bg-gray-100" />
              <div className="h-4 w-1/6 animate-pulse rounded bg-gray-100" />
              <div className="ml-auto h-4 w-16 animate-pulse rounded bg-gray-100" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}