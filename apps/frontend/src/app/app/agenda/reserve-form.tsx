'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { getApiClient } from '@/lib/api';
import {
  appointmentsPath,
  dayLabel,
  overlaps,
  patientClash,
  reserveFailureMessage,
  reserveInput,
  slotIsPast,
  slotLabel,
  type AgendaAppointment,
  type Slot,
} from '@/lib/agenda';
import { professionalLabel, type Professional } from '@/lib/professionals';
import { queryKeys } from '@/lib/query-keys';
import { useRevealed } from '@/lib/use-revealed';
import { PatientPicker } from './patient-picker';

/**
 * Reserves a slot with a professional for a patient the user finds by RUT or
 * name. Two professionals may see patients at once; one never sees two.
 */
export function ReserveForm({
  professionals,
  day,
  slot,
  closed,
  onDone,
}: Readonly<{
  /** Who can be chosen; when it is only one, it already is. */
  professionals: readonly Professional[];
  day: string;
  slot: Slot;
  /** Whether the institutional calendar now shuts the day. */
  closed: boolean;
  onDone: () => void;
}>) {
  const queryClient = useQueryClient();
  const [patientId, setPatientId] = useState<string | null>(null);
  const [picked, setPicked] = useState('');
  const only =
    professionals.length === 1 && picked === '' ? professionals[0] : undefined;
  // One picked who stopped attending meanwhile is no longer chosen.
  const professionalId =
    only?.id ?? professionals.find(({ id }) => id === picked)?.id ?? '';
  // Everyone's appointments at this time: who is busy, and whether the patient
  // already has one. Nothing is confirmed while it is being read; if it cannot
  // be, that is said, and the API still refuses a taken slot.
  const range = { from: slot.start, to: slot.end };
  const sameTime = useQuery({
    queryKey: queryKeys.appointments.range(range),
    queryFn: () =>
      getApiClient().get<AgendaAppointment[]>(appointmentsPath(range)),
  });
  const booked = sameTime.data ?? [];
  const busy = (id: string) =>
    booked.some(
      (appointment) =>
        appointment.professionalId === id && overlaps(appointment, slot),
    );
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
        [
          queryKeys.appointments.all,
          queryKeys.pharmacy.calendar.all,
          queryKeys.professionals.all,
        ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      ),
    onSuccess: () => {
      if (onScreen.current) onDone();
    },
  });

  // While it is being saved, the slot read again already holds this one.
  const settled = !reserve.isPending && !reserve.isSuccess;
  const taken = settled && busy(professionalId);
  const clash = settled ? patientClash(booked, patientId, slot) : undefined;
  const disabled = !settled || closed || taken;
  const ready =
    !disabled &&
    !sameTime.isPending &&
    patientId !== null &&
    professionalId !== '';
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
      {only ? (
        <p>
          Profesional: <strong>{professionalLabel(only)}</strong>
        </p>
      ) : (
        <label className="flex max-w-md flex-col gap-1">
          Profesional
          <select
            name="reserveProfessional"
            value={professionalId}
            disabled={!settled || closed}
            onChange={(event) => {
              reserve.reset();
              setPicked(event.target.value);
            }}
            className="rounded border px-2 py-2"
          >
            <option value="">Elige quién atiende</option>
            {professionals.map((professional) => (
              <option
                key={professional.id}
                value={professional.id}
                disabled={busy(professional.id)}
              >
                {professionalLabel(professional)}
                {busy(professional.id) ? ' (ocupado a esa hora)' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      <PatientPicker
        name="patient"
        selected={patientId}
        onSelect={setPatientId}
        disabled={!settled || closed || (taken && only !== undefined)}
        onSubmit={() => {
          if (patientId !== null && ready) reserve.mutate(patientId);
        }}
      >
        {sameTime.isError && settled && (
          <p className="font-medium text-amber-800">
            No se pudo revisar si el paciente ya tiene otra cita a esa hora.
          </p>
        )}
        {clash && !taken && (
          <p className="font-medium text-amber-800">
            El paciente ya tiene una cita a esa hora con{' '}
            {clash.professional.name}. Puedes reservar igual.
          </p>
        )}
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
          <button type="submit" disabled={!ready} className="btn-primary">
            {reserve.isPending ? 'Reservando…' : 'Confirmar reserva'}
          </button>
          <button
            type="button"
            disabled={reserve.isPending}
            onClick={onDone}
            className="btn-secondary"
          >
            Cerrar
          </button>
        </div>
      </PatientPicker>
    </section>
  );
}
