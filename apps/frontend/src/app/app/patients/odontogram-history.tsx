'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import { getApiClient } from '@/lib/api';
import {
  HISTORY_PAGE_SIZE,
  historyPath,
  nextHistoryCursor,
  type OdontogramRevision,
} from '@/lib/odontogram';
import { formatDateTime } from '@/lib/patient-record';
import { queryKeys } from '@/lib/query-keys';

/** The saved versions of an odontogram, newest first, each of which can be looked at. */
export function OdontogramHistory({
  patientId,
  currentVersion,
  viewing,
  onView,
}: Readonly<{
  patientId: string;
  currentVersion: number;
  viewing: number | null;
  onView: (revision: OdontogramRevision) => void;
}>) {
  const history = useInfiniteQuery({
    queryKey: queryKeys.odontogram.history(patientId, {
      limit: HISTORY_PAGE_SIZE,
    }),
    queryFn: ({ pageParam }) =>
      getApiClient().get<OdontogramRevision[]>(
        historyPath(patientId, {
          limit: HISTORY_PAGE_SIZE,
          beforeVersion: pageParam,
        }),
      ),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: nextHistoryCursor,
  });

  const revisions = history.data?.pages.flat() ?? [];
  return (
    <section
      aria-label="Historial de versiones"
      className="flex flex-col gap-2"
    >
      <h3 className="font-medium">Historial de versiones</h3>
      {history.isPending && <p>Cargando historial…</p>}
      {history.isError && (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-red-700">No se pudo cargar el historial.</p>
          <button
            type="button"
            onClick={() => void history.refetch()}
            className="rounded border px-3 py-2"
          >
            Reintentar
          </button>
        </div>
      )}
      {history.data && revisions.length === 0 && (
        <p>Aún no hay versiones guardadas.</p>
      )}
      {revisions.length > 0 && (
        <ul className="flex flex-col divide-y rounded border">
          {revisions.map((revision) => (
            <li
              key={revision.id}
              className="flex flex-wrap items-center justify-between gap-3 px-3 py-2"
            >
              <span>
                Versión {revision.version} ·{' '}
                {formatDateTime(revision.createdAt)}
                {revision.version === currentVersion && ' · actual'}
              </span>
              <button
                type="button"
                aria-pressed={viewing === revision.version}
                aria-label={`Ver versión ${revision.version}`}
                onClick={() => onView(revision)}
                className="rounded border px-3 py-1"
              >
                Ver
              </button>
            </li>
          ))}
        </ul>
      )}
      {history.hasNextPage && (
        <button
          type="button"
          disabled={history.isFetchingNextPage}
          onClick={() => void history.fetchNextPage()}
          className="self-start rounded border px-3 py-2 disabled:opacity-60"
        >
          {history.isFetchingNextPage
            ? 'Cargando…'
            : 'Cargar versiones anteriores'}
        </button>
      )}
    </section>
  );
}
