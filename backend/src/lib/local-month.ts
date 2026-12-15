import prisma from "./prisma";

export type LocalBoundary = { start: Date; end: Date };

/**
 * Resolves local-midnight boundaries for a `[startMonth, startMonth + monthSpan)` window in the
 * given IANA time zone. Postgres does the zone math so DST transitions are handled correctly.
 * The month count is cast to int because Prisma binds JS numbers as bigint, and
 * `make_interval` has no bigint overload.
 */
export async function resolveLocalBoundary(
  startMonth: string,
  monthSpan: number,
  timeZone: string
): Promise<LocalBoundary> {
  const rows = await prisma.$queryRaw<LocalBoundary[]>`
    SELECT
      (${`${startMonth}-01`}::timestamp AT TIME ZONE ${timeZone}) AS "start",
      ((${`${startMonth}-01`}::timestamp + make_interval(months => ${monthSpan}::int)) AT TIME ZONE ${timeZone}) AS "end"
  `;
  return rows[0]!;
}
