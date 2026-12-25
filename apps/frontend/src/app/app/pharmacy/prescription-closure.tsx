'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { getApiClient } from '@/lib/api';
import {
  MAX_CLOSURE_REASON,
  canReject,
  closureFailureMessage,
  closurePath,
  closureReason,
  type ClosureKind,
  type PrescriptionDetail,
} from '@/lib/dispatch';
import type { Prescription } from '@/lib/prescriptions';
import { refreshDispatched } from './refresh-dispatched';

const WORDS: Record<
  ClosureKind,
  { action: string; reason: string; confirm: string; done: string }
> = {
  close: {
    action: 'Cerrar receta',
    reason: 'Motivo del cierre',
    confirm: 'Confirmar cierre',
    done: 'Receta cerrada.',
  },
  reject: {
    action: 'Rechazar receta',
    reason: 'Motivo del rechazo',
    confirm: 'Confirmar rechazo',
    done: 'Receta rechazada.',
  },
};

/** Ends an issued prescription without delivering the rest. */
export function PrescriptionClosure({
  prescription,
  onDone,
}: Readonly<{
  prescription: PrescriptionDetail;
  onDone: (message: string) => void;
}>) {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<ClosureKind>();
  const [text, setText] = useState('');
  const [invalid, setInvalid] = useState('');
  const end = useMutation({
    mutationFn: ({ chosen, reason }: { chosen: ClosureKind; reason: string }) =>
      getApiClient().post<Prescription>(
        closurePath(prescription.patientId, prescription.id, chosen),
        { reason },
      ),
    onSuccess: (_answer, { chosen }) => onDone(WORDS[chosen].done),
    onSettled: () => refreshDispatched(queryClient, prescription.patientId),
  });
  const choose = (chosen?: ClosureKind) => {
    setKind(chosen);
    setText('');
    setInvalid('');
    end.reset();
    onDone('');
  };

  if (!kind)
    return (
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => choose('close')}
          className="rounded border px-3 py-1"
        >
          {WORDS.close.action}
        </button>
        {canReject(prescription, false) && (
          <button
            type="button"
            onClick={() => choose('reject')}
            className="rounded border px-3 py-1"
          >
            {WORDS.reject.action}
          </button>
        )}
      </div>
    );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const result = closureReason(text, kind);
    setInvalid(result.ok ? '' : result.error);
    if (result.ok) end.mutate({ chosen: kind, reason: result.reason });
  };
  const error =
    invalid || (end.isError ? closureFailureMessage(end.error, kind) : '');

  return (
    <form
      noValidate
      aria-label={WORDS[kind].action}
      onSubmit={submit}
      className="flex flex-col gap-2 rounded border p-3"
    >
      <label className="flex flex-col gap-1">
        {WORDS[kind].reason}
        <textarea
          name="closureReason"
          value={text}
          maxLength={MAX_CLOSURE_REASON}
          disabled={end.isPending}
          onChange={(event) => setText(event.target.value)}
          className="rounded border px-2 py-1"
        />
      </label>
      <p>Se liberará el stock reservado. No se puede deshacer.</p>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={end.isPending}
          className="rounded bg-red-700 px-3 py-2 text-white disabled:opacity-60"
        >
          {end.isPending ? 'Guardando…' : WORDS[kind].confirm}
        </button>
        <button
          type="button"
          disabled={end.isPending}
          onClick={() => choose()}
          className="rounded border px-3 py-2 disabled:opacity-60"
        >
          Volver
        </button>
      </div>
    </form>
  );
}
