'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { getApiClient } from '@/lib/api';
import { cancelFailureMessage, type AgendaAppointment } from '@/lib/agenda';
import { formatDateTime } from '@/lib/patient-record';
import { queryKeys } from '@/lib/query-keys';
import { useRevealed } from '@/lib/use-revealed';
import { PatientName } from './patient-name';

/** Asks before cancelling an appointment, and cancels it when the user confirms. */
export function CancelConfirm({
  appointment,
  onCancelled,
  onDone,
}: Readonly<{
  appointment: AgendaAppointment;
  /** The appointment was cancelled: its slot is free. */
  onCancelled: () => void;
  onDone: () => void;
}>) {
  const queryClient = useQueryClient();
  // A cancellation can finish after this panel is gone (another appointment was
  // chosen meanwhile). Closing then would discard that other panel, so only a
  // panel that is still on screen may close itself.
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  const cancel = useMutation({
    mutationFn: () =>
      getApiClient().patch<AgendaAppointment>(
        `/appointments/${encodeURIComponent(appointment.id)}/cancel`,
        // The API admits a state change only as JSON, even with nothing to say.
        {},
      ),
    // Whatever the answer, the week is read again: a refusal means it is stale.
    // The waitlist too: it names who can take the freed slot, and someone may
    // have joined it elsewhere.
    onSettled: () =>
      Promise.all(
        [queryKeys.appointments.all, queryKeys.waitlist.all].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      ),
    // A panel that is gone says nothing: its week or choice was left behind.
    onSuccess: () => {
      if (!onScreen.current) return;
      onCancelled();
      onDone();
    },
  });

  // It opens below the week, out of sight.
  const panel = useRevealed();

  return (
    <section
      ref={panel}
      tabIndex={-1}
      aria-label="Confirmar cancelación"
      className="flex flex-col gap-3 rounded border p-3"
    >
      <p>
        ¿Cancelar la cita de <PatientName id={appointment.patientId} /> del{' '}
        {formatDateTime(appointment.startTime)}?
      </p>
      {cancel.isError && (
        <p role="alert" className="text-red-700">
          {cancelFailureMessage(cancel.error)}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={cancel.isPending}
          onClick={() => cancel.mutate()}
          className="rounded bg-red-700 px-3 py-2 text-white disabled:opacity-60"
        >
          {cancel.isPending ? 'Cancelando…' : 'Sí, cancelar la cita'}
        </button>
        <button
          type="button"
          disabled={cancel.isPending}
          onClick={onDone}
          className="rounded border px-3 py-2 disabled:opacity-60"
        >
          No, volver
        </button>
      </div>
    </section>
  );
}
