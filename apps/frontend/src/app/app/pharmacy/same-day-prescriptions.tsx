'use client';

import { useQuery } from '@tanstack/react-query';
import { getApiClient } from '@/lib/api';
import {
  emptyQueueFilters,
  queuePath,
  type QueuedPrescription,
} from '@/lib/dispatch';
import { formatDateTime } from '@/lib/patient-record';
import { queryKeys } from '@/lib/query-keys';
import { LoadError } from './load-error';
import { articleLabel } from '@/lib/pharmacy';

const TITLE = 'Recetas del paciente con esa fecha';

/**
 * What the patient has with the date of a registration whose answer was lost,
 * to look at before sending it again.
 */
export function SameDayPrescriptions({
  patientId,
  date,
}: Readonly<{ patientId: string; date: string }>) {
  const path = queuePath(
    { ...emptyQueueFilters(), patientId, from: date, to: date },
    1,
  );
  const found = useQuery({
    queryKey: queryKeys.pharmacy.dispatch.queue(path),
    queryFn: () => getApiClient().getPage<QueuedPrescription>(path),
    refetchOnMount: 'always',
  });

  return (
    <section aria-label={TITLE} className="flex flex-col gap-1">
      <h4 className="font-medium">{TITLE}</h4>
      {found.isError && (
        <LoadError
          message="No se pudieron cargar las recetas."
          onRetry={() => void found.refetch()}
        />
      )}
      {found.isFetching && <p>Cargando…</p>}
      {!found.isFetching && found.data?.items.length === 0 && (
        <p>No hay ninguna.</p>
      )}
      {!found.isFetching && !!found.data?.items.length && (
        <ul className="flex flex-col gap-1">
          {found.data.items.map((prescription) => (
            <li key={prescription.id}>
              N.º {prescription.number} ·{' '}
              {prescription.items
                .map((item) => articleLabel(item.medication))
                .join(', ')}{' '}
              · registrada el{' '}
              {formatDateTime(
                prescription.paperRegisteredAt ?? prescription.date,
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
