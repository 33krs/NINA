'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { getApiClient } from '@/lib/api';
import {
  dayLabel,
  reserveFailureMessage,
  reserveInput,
  slotLabel,
  type AgendaAppointment,
  type Slot,
} from '@/lib/agenda';
import {
  PATIENT_SEARCH_MAX_LENGTH,
  patientIdentification,
  patientListParams,
  patientsPath,
  type Patient,
} from '@/lib/patients';
import { queryKeys } from '@/lib/query-keys';

/**
 * Reserves a slot for a patient the user finds by RUT or name. Only the first
 * page of a search is offered: a longer list asks for a narrower search.
 */
export function ReserveForm({
  professionalId,
  day,
  slot,
  taken,
  onDone,
}: Readonly<{
  professionalId: string;
  day: string;
  slot: Slot;
  /** Whether the week now shows the slot filled, so it cannot be reserved. */
  taken: boolean;
  onDone: () => void;
}>) {
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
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

  const params = patientListParams(search, 1);
  const patients = useQuery({
    queryKey: queryKeys.patients.list(params),
    queryFn: () => getApiClient().getPage<Patient>(patientsPath(params)),
  });

  const reserve = useMutation({
    mutationFn: (id: string) =>
      getApiClient().post<AgendaAppointment>(
        '/appointments',
        reserveInput(id, professionalId, slot),
      ),
    // Whatever the answer, the week is read again: a refused reservation, a
    // taken slot above all, means the week on screen is stale.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.appointments.all }),
    onSuccess: () => {
      if (onScreen.current) onDone();
    },
  });

  const disabled = reserve.isPending || taken;
  const found = patients.data;

  return (
    <section
      aria-label="Reservar horario"
      className="flex flex-col gap-3 rounded border p-3"
    >
      <h2 className="text-lg font-semibold">
        Reservar {dayLabel(day)} {slotLabel(slot)}
      </h2>
      <form
        role="search"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(text);
          setPatientId(null);
        }}
      >
        <label className="flex flex-col gap-1">
          Buscar paciente por RUT o nombre
          <input
            type="search"
            name="patientSearch"
            value={text}
            maxLength={PATIENT_SEARCH_MAX_LENGTH}
            onChange={(event) => setText(event.target.value)}
            className="rounded border px-3 py-2"
          />
        </label>
        <button type="submit" className="rounded border px-3 py-2">
          Buscar
        </button>
      </form>

      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (patientId !== null && !disabled) reserve.mutate(patientId);
        }}
      >
        {patients.isPending && <p>Cargando pacientes…</p>}
        {patients.isError && (
          <div role="alert" className="flex flex-col items-start gap-2">
            <p className="text-red-700">No se pudieron cargar los pacientes.</p>
            <button
              type="button"
              onClick={() => void patients.refetch()}
              className="rounded border px-3 py-2"
            >
              Reintentar
            </button>
          </div>
        )}
        {found &&
          (found.items.length === 0 ? (
            <p>No hay pacientes que coincidan con la búsqueda.</p>
          ) : (
            <fieldset className="flex flex-col gap-1">
              <legend>Paciente</legend>
              {found.items.map((patient) => (
                <label key={patient.id} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="patient"
                    value={patient.id}
                    checked={patientId === patient.id}
                    disabled={disabled}
                    onChange={() => setPatientId(patient.id)}
                  />
                  {patient.lastName}, {patient.firstName} ·{' '}
                  {patientIdentification(patient)}
                </label>
              ))}
              {found.meta.total > found.items.length && (
                <p className="text-sm text-gray-600">
                  Se muestran los primeros {found.items.length} de{' '}
                  {found.meta.total}: afina la búsqueda.
                </p>
              )}
            </fieldset>
          ))}
        {taken && !reserve.isError && (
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
      </form>
    </section>
  );
}
