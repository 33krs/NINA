'use client';

import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { getApiClient } from '@/lib/api';
import {
  SHORTAGE_REASONS,
  lotText,
  readUpcoming,
  unitsText,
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

/** The deliveries already made of a prescription, with their lots; the undone too. */
export function DispatchHistory({
  dispatches,
  names,
  actions,
}: Readonly<{
  dispatches: readonly Dispatch[];
  names: Readonly<Record<string, string>>;
  /** What can be done with each, if anything. */
  actions: (dispatch: Dispatch) => ReactNode;
}>) {
  return (
    <section aria-label="Despachos anteriores" className="flex flex-col gap-2">
      <h4 className="font-semibold">Despachos anteriores</h4>
      {dispatches.length === 0 && <p>Sin despachos anteriores.</p>}
      <ul className="flex flex-col gap-2">
        {dispatches.map((dispatch) => (
          <li key={dispatch.id} className="flex flex-col gap-1">
            <p>
              <strong>{formatDateTime(dispatch.dispensedAt)}</strong> ·{' '}
              {dispatch.dispensedBy?.username ?? 'Sin registrar'}
              {dispatch.warehouse && ` · ${dispatch.warehouse.name}`}
              {dispatch.reversal && ' · Deshecho'}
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
            {dispatch.pickedUpByPatient && <p>Retiró: el mismo paciente</p>}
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
            {dispatch.reversal && (
              <p className="[overflow-wrap:anywhere]">
                Deshecho el {formatDateTime(dispatch.reversal.createdAt)} por{' '}
                {dispatch.reversal.reversedBy.username}. Motivo:{' '}
                {dispatch.reversal.reason}
              </p>
            )}
            {actions(dispatch)}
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
    queryKey: queryKeys.appointments.upcoming(patientId),
    queryFn: () =>
      readUpcoming(
        (page) =>
          getApiClient().getPage<Appointment>(
            patientAppointmentsPath(patientId, { page }),
          ),
        new Date(),
      ),
  });
  const read = appointments.data;

  return (
    <section aria-label="Citas futuras" className="flex flex-col gap-2">
      <h4 className="font-semibold">Citas futuras</h4>
      {appointments.isError && (
        <LoadError
          message="No se pudieron cargar las citas."
          onRetry={() => void appointments.refetch()}
        />
      )}
      {appointments.isPending && <p>Cargando…</p>}
      {read?.appointments.length === 0 && <p>Sin citas futuras.</p>}
      <ul>
        {read?.appointments.map((appointment) => (
          <li key={appointment.id}>
            {formatDateTime(appointment.startTime)} ·{' '}
            {appointmentStatusLabel(appointment.status)}
          </li>
        ))}
      </ul>
      {read?.more && <p>Hay más citas futuras en la ficha del paciente.</p>}
    </section>
  );
}
