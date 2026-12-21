import Link from "next/link";

import { TeamActivityList } from "@/components/client/team-activity-list";
import { requireClientPermission } from "@/lib/client/access";
import { listClientActivity } from "@/lib/client/team";
import { clientTeamCopy } from "@transport/shared";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 25;

type PageProps = {
  searchParams: Promise<{ page?: string | string[] }>;
};

function parsePage(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = Number.parseInt(raw ?? "1", 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return parsed;
}

export default async function ClientActivityPage({ searchParams }: PageProps) {
  const access = await requireClientPermission("manage_team");
  const params = await searchParams;
  const page = parsePage(params.page);

  const { items, total } = await listClientActivity(access.companyId, {
    page,
    pageSize: PAGE_SIZE,
  });

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const hasPrevious = page > 1;
  const hasNext = page < totalPages;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 md:p-6">
      <header className="flex flex-col gap-2">
        <Link
          href="/cliente/equipo"
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          {clientTeamCopy.activity.backToTeam}
        </Link>
        <h1 className="text-2xl font-semibold">{clientTeamCopy.activity.title}</h1>
        <p className="text-sm text-muted-foreground">{clientTeamCopy.activity.description}</p>
      </header>

      <TeamActivityList events={items} />

      {total > PAGE_SIZE ? (
        <nav
          aria-label={clientTeamCopy.activity.paginationLabel}
          className="flex items-center justify-between text-sm"
        >
          {hasPrevious ? (
            <Link
              href={`/cliente/equipo/actividad?page=${page - 1}`}
              className="underline-offset-4 hover:underline"
            >
              {clientTeamCopy.activity.previous}
            </Link>
          ) : (
            <span aria-hidden="true" />
          )}
          <span className="text-muted-foreground">
            {clientTeamCopy.activity.pageOf(page, totalPages)}
          </span>
          {hasNext ? (
            <Link
              href={`/cliente/equipo/actividad?page=${page + 1}`}
              className="underline-offset-4 hover:underline"
            >
              {clientTeamCopy.activity.next}
            </Link>
          ) : (
            <span aria-hidden="true" />
          )}
        </nav>
      ) : null}
    </div>
  );
}