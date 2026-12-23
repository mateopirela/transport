import {
  VERIFICATION_STATUSES,
  companyTypeLabels,
  directoryAttention,
  directoryCompliance,
  logisticsDirectoryCopy,
  ratingsCopy,
  parseDirectoryFilters,
  uiCopy,
  verificationStatusLabels,
  DIRECTORY_PAGE_SIZE,
} from '@transport/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { Pager } from '@/components/pager';
import { Button, buttonVariants } from '@/components/ui/button';
import { Empty } from '@/components/ui/empty';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Pill } from '@/components/ui/pill';
import { Search } from '@/components/ui/search';
import { Segmented } from '@/components/ui/segmented';
import { Select } from '@/components/ui/select';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { RatingBadge } from '@/components/ratings/stars';
import { DirectoryNav } from '@/components/logistics/directory-nav';
import { StatusBadge } from '@/components/verification';
import { canInviteToDirectory, canVerifyDirectory, canViewDirectory } from '@/lib/logistics/access';
import { logisticsContext } from '@/lib/logistics/context';
import { listDirectory } from '@/lib/logistics/directory';
import { getHeldCarriers } from '@/lib/logistics/publishing-holds';
import { getCarrierRatings } from '@/lib/ratings/queries';
import { withParams } from '@/lib/pagination';
import { logisticsDirectoryCompanyPath, paths } from '@/lib/routing';

const c = logisticsDirectoryCopy;

export const metadata: Metadata = { title: c.title };

/**
 * Directorio (L8): the clients and carriers with their verification and
 * numbers. The page reads one RPC (never a table) that checks the caller in
 * Postgres and writes the consult to the audit log; the filters live in the
 * URL, so a view can be shared and the back button works.
 */
export default async function LogisticsDirectoryPage({
  searchParams,
}: PageProps<'/logistica/directorio'>) {
  const { supabase, access } = await logisticsContext(paths.logisticsDirectory, ['directory']);
  const canVerify = canVerifyDirectory(access);
  const canInvite = canInviteToDirectory(access);
  // The list needs `directory.view`; an employee who only verifies or invites
  // starts at their own section.
  if (!canViewDirectory(access)) {
    redirect(canVerify ? paths.logisticsVerification : paths.logisticsCompanyInvitations);
  }
  const filters = parseDirectoryFilters(await searchParams);
  const current = {
    tipo: filters.kind ?? undefined,
    estado: filters.status ?? undefined,
    q: filters.search || undefined,
    vencidos: filters.expiredOnly ? '1' : undefined,
  };
  const result = await listDirectory(supabase, filters).then(
    (value) => ({ ok: true as const, ...value }),
    () => ({ ok: false as const }),
  );
  // N7: the stars of the carriers of this page and which of them get no new loads.
  const carrierIds = result.ok
    ? result.rows.filter((row) => row.type === 'carrier').map((row) => row.id)
    : [];
  const [ratings, held] = await Promise.all([
    getCarrierRatings(supabase, carrierIds),
    getHeldCarriers(supabase, carrierIds),
  ]);
  const filtered = Boolean(filters.kind ?? filters.status ?? filters.search) || filters.expiredOnly;

  return (
    <>
      <PageHeader title={c.title} description={c.description} />
      <DirectoryNav current="companies" canView canVerify={canVerify} canInvite={canInvite} />
      <div className="mb-6 space-y-4">
        <Segmented
          label={c.filters.kind}
          value={filters.kind ?? 'all'}
          items={[
            {
              value: 'all',
              label: c.filters.allKinds,
              href: withParams(
                paths.logisticsDirectory,
                { ...current, tipo: undefined },
                { p: undefined },
              ),
            },
            {
              value: 'shipper',
              label: c.kinds.shipper,
              href: withParams(paths.logisticsDirectory, current, {
                tipo: 'shipper',
                p: undefined,
              }),
            },
            {
              value: 'carrier',
              label: c.kinds.carrier,
              href: withParams(paths.logisticsDirectory, current, {
                tipo: 'carrier',
                p: undefined,
              }),
            },
          ]}
        />
        <form
          key={`${filters.kind}|${filters.status}|${filters.search}|${filters.expiredOnly}`}
          className="flex flex-wrap items-end gap-x-4 gap-y-3"
          role="search"
        >
          {filters.kind && <input type="hidden" name="tipo" value={filters.kind} />}
          <div className="w-full max-w-md space-y-1.5">
            <Label htmlFor="directory-q">{c.searchLabel}</Label>
            <Search
              id="directory-q"
              name="q"
              defaultValue={filters.search}
              placeholder={c.searchPlaceholder}
              maxLength={100}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="directory-status">{c.filters.status}</Label>
            <Select
              id="directory-status"
              name="estado"
              defaultValue={filters.status ?? ''}
              className="min-w-44"
            >
              <option value="">{c.filters.all}</option>
              {VERIFICATION_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {verificationStatusLabels[status]}
                </option>
              ))}
            </Select>
          </div>
          <label className="flex h-control items-center gap-2 text-subhead text-text">
            <input
              type="checkbox"
              name="vencidos"
              value="1"
              defaultChecked={filters.expiredOnly}
              className="size-4 accent-[var(--color-accent)]"
            />
            {c.filters.expired}
          </label>
          <Button type="submit" variant="secondary">
            {c.search}
          </Button>
          {filtered && (
            <Link href={paths.logisticsDirectory} className={buttonVariants({ variant: 'plain' })}>
              {c.filters.clear}
            </Link>
          )}
          {result.ok && !(result.rows.length === 0 && filters.page > 1) && (
            <p className="text-footnote text-text-dim tabular-nums sm:ml-auto">
              {c.count(result.total)}
            </p>
          )}
        </form>
      </div>

      {!result.ok ? (
        <Notice tone="error">{c.loadFailed}</Notice>
      ) : result.rows.length === 0 ? (
        <div className="space-y-4">
          <Empty title={c.empty} description={c.emptyHelp} />
          <Pager
            page={filters.page}
            pageSize={DIRECTORY_PAGE_SIZE}
            shown={0}
            total={0}
            href={(n) => withParams(paths.logisticsDirectory, current, { p: n })}
          />
        </div>
      ) : (
        <div className="space-y-4">
          <Table
            cards
            headers={[
              c.columns.company,
              c.columns.verification,
              ratingsCopy.logistics.column,
              c.columns.trips,
              c.columns.incidents,
              c.columns.fleet,
              c.columns.compliance,
              { label: uiCopy.actions, srOnly: true },
            ]}
          >
            {result.rows.map((row) => {
              const { stats } = row;
              const compliance = directoryCompliance(stats);
              const attention = directoryAttention(stats);
              return (
                <TableRow key={row.id}>
                  <TableCell primary>
                    <div className="min-w-0">
                      <span className="block">{row.legalName}</span>
                      <span className="block text-footnote font-normal text-text-dim">
                        {companyTypeLabels[row.type]} · {row.rfc}
                      </span>
                      {(attention.length > 0 || held.has(row.id)) && (
                        <span className="mt-1 flex flex-wrap gap-1.5">
                          {held.has(row.id) && <Pill tone="problem">{ratingsCopy.hold.mark}</Pill>}
                          {attention.map((reason) => (
                            <Pill
                              key={reason}
                              tone={reason === 'missing_documents' ? 'pending' : 'problem'}
                            >
                              {c.attention[reason]}
                            </Pill>
                          ))}
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell label={c.columns.verification}>
                    <StatusBadge state={row.status} kind="verification" />
                  </TableCell>
                  <TableCell label={ratingsCopy.logistics.column}>
                    {row.type === 'carrier' ? (
                      <RatingBadge summary={ratings.get(row.id)} />
                    ) : (
                      c.none
                    )}
                  </TableCell>
                  <TableCell label={c.columns.trips} className="whitespace-nowrap tabular-nums">
                    {c.tripsCell(stats.tripsTotal, stats.tripsActive)}
                  </TableCell>
                  <TableCell label={c.columns.incidents} className="whitespace-nowrap tabular-nums">
                    {c.incidentsCell(stats.incidentsTotal, stats.incidentsOpen)}
                  </TableCell>
                  <TableCell label={c.columns.fleet} className="whitespace-nowrap tabular-nums">
                    {row.type === 'carrier'
                      ? c.fleetCell(stats.fleetCount, stats.availableCount)
                      : c.none}
                  </TableCell>
                  <TableCell
                    label={c.columns.compliance}
                    className="whitespace-nowrap tabular-nums"
                  >
                    {compliance
                      ? c.complianceCell(compliance.met, compliance.required, compliance.percent)
                      : c.noRequirements}
                  </TableCell>
                  <TableCell action>
                    <Link
                      href={logisticsDirectoryCompanyPath(row.id)}
                      className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                    >
                      {c.open}
                    </Link>
                  </TableCell>
                </TableRow>
              );
            })}
          </Table>
          <Pager
            page={filters.page}
            pageSize={DIRECTORY_PAGE_SIZE}
            shown={result.rows.length}
            total={result.total}
            href={(n) => withParams(paths.logisticsDirectory, current, { p: n })}
          />
        </div>
      )}
    </>
  );
}
