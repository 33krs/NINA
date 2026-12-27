'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { getApiClient } from '@/lib/api';
import {
  dayLabel,
  reserveFailureMessage,
  reserveInput,
  slotIsPast,
  slotLabel,
  type AgendaAppointment,
  type Slot,
} from '@/lib/agenda';
import { queryKeys } from '@/lib/query-keys';
import { useRevealed } from '@/lib/use-revealed';
import { PatientPicker } from './patient-picker';

/**
 * Reserves a slot for a patient the user finds by RUT or name. Only the first
 * page of a search is offered: a longer list asks for a narrower search.
 */
export function ReserveForm({
  professionalId,
  day,
  slot,
  taken,
  closed,
  onDone,
}: Readonly<{
  professionalId: string;
  day: string;
  slot: Slot;
  /** Whether the week now shows the slot filled, so it cannot be reserved. */
  taken: boolean;
  /** Whether the institutional calendar now shuts the day. */
  closed: boolean;
  onDone: () => void;
}>) {
  const queryClient = useQueryClient();
  const [patientId, setPatientId] = useState<string | null>(null);
  // A reservation can finish after this form is gone (another slot was chosen
  // meanwhile). Closing then would discard that other form, so only a form that
  // is still on screen may close itself.
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  const reserve = useMutation({
    mutationFn: (id: string) =>
      getApiClient().post<AgendaAppointment>(
        '/appointments',
        reserveInput(id, professionalId, slot),
      ),
    // Whatever the answer, the week is read again: a refused reservation, a
    // taken slot or a closed day, means the week on screen is stale.
    onSettled: () =>
      Promise.all(
        [queryKeys.appointments.all, queryKeys.pharmacy.calendar.all].map(
          (queryKey) => queryClient.invalidateQueries({ queryKey }),
        ),
      ),
    onSuccess: () => {
      if (onScreen.current) onDone();
    },
  });

  const disabled = reserve.isPending || taken || closed;
  // It opens below the week, out of sight.
  const panel = useRevealed();
  // Told, not refused: an attention without an appointment is recorded so.
  const [past] = useState(() => slotIsPast(slot, new Date()));

  return (
    <section
      ref={panel}
      tabIndex={-1}
      aria-label="Reservar horario"
      className="flex flex-col gap-3 rounded border p-3"
    >
      <h2 className="text-lg font-semibold">
        Reservar {dayLabel(day)} {slotLabel(slot)}
      </h2>
      {past && !taken && !closed && (
        <p className="font-medium text-amber-800">
          Este horario ya pasó. Puedes reservarlo igual.
        </p>
      )}
      <PatientPicker
        name="patient"
        selected={patientId}
        onSelect={setPatientId}
        disabled={disabled}
        onSubmit={() => {
          if (patientId !== null && !disabled) reserve.mutate(patientId);
        }}
      >
        {(taken || closed) && !reserve.isError && (
          <p role="alert" className="text-red-700">
            Ese horario ya no está disponible.
          </p>
        )}
        {reserve.isError && (
          <p role="alert" className="text-red-700">
            {reserveFailureMessage(reserve.error)}
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={disabled || patientId === null}
            className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
          >
            {reserve.isPending ? 'Reservando…' : 'Confirmar reserva'}
          </button>
          <button
            type="button"
            disabled={reserve.isPending}
            onClick={onDone}
            className="rounded border px-3 py-2 disabled:opacity-60"
          >
            Cerrar
          </button>
        </div>
      </PatientPicker>
    </section>
  );
}
