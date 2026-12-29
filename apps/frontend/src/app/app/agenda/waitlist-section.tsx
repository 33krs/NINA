'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import {
  WAITLIST_PATH,
  addWaitlistFailureMessage,
  freedSlotNotice,
  removeWaitlistFailureMessage,
  waitingName,
  waitlistPath,
  type WaitlistEntry,
} from '@/lib/waitlist';
import { PatientPicker } from './patient-picker';

/**
 * Who is waiting for a free slot of the professional. After a cancellation it
 * names them; reserving stays a step of its own.
 */
export function WaitlistSection({
  professionalId,
  canAdd,
  freed,
}: Readonly<{
  professionalId: string;
  /** Whether the professional takes new patients. */
  canAdd: boolean;
  /** When the slot just cancelled started, or null. */
  freed: string | null;
}>) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [patientId, setPatientId] = useState<string | null>(null);
  const key = queryKeys.waitlist.of(professionalId);
  const waitlist = useQuery({
    queryKey: key,
    queryFn: () =>
      getApiClient().get<WaitlistEntry[]>(waitlistPath(professionalId)),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });

  const add = useMutation({
    mutationFn: (id: string) =>
      getApiClient().post<WaitlistEntry>(WAITLIST_PATH, {
        patientId: id,
        professionalId,
      }),
    onSettled: refresh,
    onSuccess: () => {
      setAdding(false);
      setPatientId(null);
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      getApiClient().delete(`${WAITLIST_PATH}/${encodeURIComponent(id)}`),
    onSettled: refresh,
  });

  const entries = waitlist.data;
  const notice = freed && entries ? freedSlotNotice(freed, entries) : null;
  const close = () => {
    setAdding(false);
    setPatientId(null);
    add.reset();
  };

  return (
    <section
      aria-label="Lista de espera"
      className="card flex max-w-2xl flex-col items-start gap-3"
    >
      <h2 className="text-lg font-semibold">Lista de espera</h2>
      {notice && (
        <p role="status" className="panel border-blue-600 bg-blue-50">
          {notice}
        </p>
      )}
      {waitlist.isPending && <p>Cargando lista de espera…</p>}
      {waitlist.isError && !entries && (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-red-700">No se pudo cargar la lista de espera.</p>
          <button
            type="button"
            onClick={() => void waitlist.refetch()}
            className="btn-secondary px-3 py-1"
          >
            Reintentar
          </button>
        </div>
      )}
      {entries?.length === 0 && <p>Nadie está en lista de espera.</p>}
      {!!entries?.length && (
        <ol className="flex list-decimal flex-col gap-1 pl-5">
          {entries.map((entry) => (
            <li key={entry.id}>
              <span className="mr-2">{waitingName(entry)}</span>
              <button
                type="button"
                aria-label={`Quitar de la lista a ${waitingName(entry)}`}
                disabled={remove.isPending}
                onClick={() => remove.mutate(entry.id)}
                className="btn-secondary px-2 py-0.5"
              >
                Quitar
              </button>
            </li>
          ))}
        </ol>
      )}
      {remove.isError && (
        <div role="alert" className="flex flex-wrap items-center gap-2">
          <p className="text-red-700">
            {removeWaitlistFailureMessage(remove.error)}
          </p>
          <button
            type="button"
            onClick={() => remove.reset()}
            className="btn-secondary px-2 py-0.5"
          >
            Entendido
          </button>
        </div>
      )}
      {/* One who stopped attending meanwhile takes nobody new. */}
      {adding && canAdd ? (
        <div className="flex w-full flex-col gap-3 border-t pt-3">
          <PatientPicker
            name="waitlistPatient"
            selected={patientId}
            onSelect={(id) => {
              setPatientId(id);
              add.reset();
            }}
            disabled={add.isPending}
            onSubmit={() => {
              if (patientId !== null && !add.isPending) add.mutate(patientId);
            }}
          >
            {add.isError && (
              <p role="alert" className="text-red-700">
                {addWaitlistFailureMessage(add.error)}
              </p>
            )}
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={add.isPending || patientId === null}
                className="btn-primary"
              >
                {add.isPending ? 'Agregando…' : 'Agregar a la lista'}
              </button>
              <button
                type="button"
                disabled={add.isPending}
                onClick={close}
                className="btn-secondary"
              >
                Cerrar
              </button>
            </div>
          </PatientPicker>
        </div>
      ) : (
        canAdd && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="btn-secondary"
          >
            Agregar paciente
          </button>
        )
      )}
    </section>
  );
}
