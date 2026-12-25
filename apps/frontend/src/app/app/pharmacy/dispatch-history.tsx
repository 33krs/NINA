'use client';

import { useQuery } from '@tanstack/react-query';
import { getApiClient } from '@/lib/api';
import {
  SHORTAGE_REASONS,
  lotText,
  unitsText,
  upcomingAppointments,
  type Dispatch,
} from '@/lib/dispatch';
import {
  appointmentStatusLabel,
  formatDateTime,
  patientAppointmentsPath,
  type Appointment,
} from '@/lib/patient-record';
import { queryKeys } from '@/lib/query-keys';
import { LoadError } from './load-error';

/** The deliveries already made of a prescription, with their lots. */
export function DispatchHistory({
  dispatches,
  names,
}: Readonly<{
  dispatches: readonly Dispatch[];
  names: Readonly<Record<string, string>>;
}>) {
  return (
    <section aria-label="Despachos anteriores" className="flex flex-col gap-2">
      <h4 className="font-medium">Despachos anteriores</h4>
      {dispatches.length === 0 && <p>Sin despachos anteriores.</p>}
      <ul className="flex flex-col gap-2">
        {dispatches.map((dispatch) => (
          <li key={dispatch.id}>
            <p>
              <strong>{formatDateTime(dispatch.dispensedAt)}</strong> ·{' '}
              {dispatch.dispensedBy?.username ?? 'Sin registrar'}
              {dispatch.warehouse && ` · ${dispatch.warehouse.name}`}
            </p>
            <ul>
              {dispatch.lines.map((line) => (
                <li key={`${line.itemId}-${line.batchId}`}>
                  {names[line.itemId]}: {unitsText(line.quantity)} ·{' '}
                  {lotText(line)}
                </li>
              ))}
              {dispatch.shortages.map(({ itemId, reason }) => (
                <li key={itemId}>
                  {names[itemId]}: entrega incompleta ·{' '}
                  {SHORTAGE_REASONS.find(([key]) => key === reason)?.[1]}
                </li>
              ))}
            </ul>
            {dispatch.recipient && (
              <p>
                Retiró: {dispatch.recipient.name} · RUN {dispatch.recipient.rut}{' '}
                · {dispatch.recipient.relationship}
              </p>
            )}
            {dispatch.homeDelivery && (
              <p>
                Entrega a domicilio: {dispatch.homeDelivery.responsible} ·{' '}
                {formatDateTime(dispatch.homeDelivery.at)}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The appointments the patient still has, as the dispatch screen of RAYEN. */
export function UpcomingAppointments({
  patientId,
}: Readonly<{ patientId: string }>) {
  const appointments = useQuery({
    queryKey: queryKeys.appointments.forPatient(patientId, {}),
    queryFn: () =>
      getApiClient().getPage<Appointment>(
        patientAppointmentsPath(patientId, {}),
      ),
  });
  const page = appointments.data;
  const now = new Date(appointments.dataUpdatedAt);
  const upcoming = page ? upcomingAppointments(page.items, now) : [];
  // They come latest first: a page that ends in the future leaves some out.
  const last = page?.items.at(-1);
  const more =
    !!page &&
    !!last &&
    page.items.length < page.meta.total &&
    Date.parse(last.startTime) > now.getTime();

  return (
    <section aria-label="Citas futuras" className="flex flex-col gap-2">
      <h4 className="font-medium">Citas futuras</h4>
      {appointments.isError && (
        <LoadError
          message="No se pudieron cargar las citas."
          onRetry={() => void appointments.refetch()}
        />
      )}
      {appointments.isPending && <p>Cargando…</p>}
      {page && upcoming.length === 0 && !more && <p>Sin citas futuras.</p>}
      <ul>
        {upcoming.map((appointment) => (
          <li key={appointment.id}>
            {formatDateTime(appointment.startTime)} ·{' '}
            {appointmentStatusLabel(appointment.status)}
          </li>
        ))}
      </ul>
      {more && <p>Hay más citas futuras en la ficha del paciente.</p>}
    </section>
  );
}
