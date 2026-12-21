import Link from "next/link";

export interface TeamActivityItem {
  id: string;
  /** Human-readable event label, already formatted (e.g. "Carga publicada"). */
  title: string;
  /** Optional extra detail line (e.g. load reference or changed permissions). */
  detail?: string | null;
  /** Display name or email of the member who performed the action. */
  actorName: string | null;
  /** ISO timestamp of the event. */
  createdAt: string;
}

export interface TeamActivityListProps {
  items: TeamActivityItem[];
  emptyMessage?: string;
  unknownActorLabel?: string;
  previousHref?: string | null;
  nextHref?: string | null;
  previousLabel?: string;
  nextLabel?: string;
}

const dateFormatter = new Intl.DateTimeFormat("es-MX", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/Monterrey",
});

function formatTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return dateFormatter.format(date);
}

export function TeamActivityList({
  items,
  emptyMessage = "Todavía no hay actividad registrada.",
  unknownActorLabel = "Usuario desconocido",
  previousHref = null,
  nextHref = null,
  previousLabel = "Anterior",
  nextLabel = "Siguiente",
}: TeamActivityListProps) {
  if (items.length === 0) {
    return (
      <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
        {emptyMessage}
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <ul className="divide-y rounded-md border">
        {items.map((item) => (
          <li key={item.id} className="flex flex-col gap-1 p-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-0.5">
              <p className="text-sm font-medium">{item.title}</p>
              {item.detail ? (
                <p className="text-sm text-muted-foreground">{item.detail}</p>
              ) : null}
              <p className="text-xs text-muted-foreground">
                {item.actorName ?? unknownActorLabel}
              </p>
            </div>
            <time
              dateTime={item.createdAt}
              className="text-xs text-muted-foreground sm:whitespace-nowrap"
            >
              {formatTimestamp(item.createdAt)}
            </time>
          </li>
        ))}
      </ul>

      {previousHref || nextHref ? (
        <nav className="flex items-center justify-between text-sm" aria-label="Paginación">
          {previousHref ? (
            <Link href={previousHref} className="underline underline-offset-4">
              {previousLabel}
            </Link>
          ) : (
            <span />
          )}
          {nextHref ? (
            <Link href={nextHref} className="underline underline-offset-4">
              {nextLabel}
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </div>
  );
}