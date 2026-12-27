'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { getApiClient } from '@/lib/api';
import { SubmissionUnconfirmedError } from '@/lib/api-client';
import {
  MAX_CLOSURE_REASON,
  reversalFailureMessage,
  reversalOutcome,
  reversalPath,
  reversalReason,
  type Dispatch,
  type PrescriptionDetail,
} from '@/lib/dispatch';
import { queryKeys } from '@/lib/query-keys';
import { refreshDispatched } from './refresh-dispatched';

/** Undoes a dispatch, or undoes it to deliver it again corrected. */
export function DispatchReversal({
  prescription,
  dispatch,
  correctable,
  discards,
  onStart,
  onUndone,
}: Readonly<{
  prescription: PrescriptionDetail;
  dispatch: Dispatch;
  /** Whether it can be delivered again. */
  correctable: boolean;
  /** Whether a form is open that starts over once this is undone. */
  discards: boolean;
  onStart: () => void;
  /** `left` is the next date the prescription had before the undoing. */
  onUndone: (toCorrect: boolean, left: string | null) => void;
}>) {
  const queryClient = useQueryClient();
  const [correcting, setCorrecting] = useState<boolean>();
  const [text, setText] = useState('');
  const [invalid, setInvalid] = useState('');
  const undo = useMutation({
    mutationFn: ({
      reason,
    }: {
      reason: string;
      toCorrect: boolean;
      left: string | null;
    }) =>
      getApiClient().post<PrescriptionDetail>(
        reversalPath(prescription.patientId, prescription.id, dispatch.id),
        { reason },
      ),
    // Told once what changed is read again: the form starts from it.
    onSettled: async (_answer, error, { toCorrect, left }) => {
      await refreshDispatched(queryClient, prescription.patientId);
      // One whose answer was lost is told by what is read again.
      const read = queryClient.getQueryData<PrescriptionDetail>(
        queryKeys.pharmacy.dispatch.detail(prescription.id),
      );
      if (
        !error ||
        (error instanceof SubmissionUnconfirmedError &&
          read?.dispatches.some(
            ({ id, reversal }) => id === dispatch.id && reversal,
          ))
      )
        onUndone(toCorrect, left);
    },
  });
  const choose = (toCorrect?: boolean) => {
    setCorrecting(toCorrect);
    setText('');
    setInvalid('');
    undo.reset();
    onStart();
  };

  if (correcting === undefined)
    return (
      <div className="flex flex-wrap gap-2">
        {correctable && (
          <button
            type="button"
            onClick={() => choose(true)}
            className="btn-secondary px-3 py-1"
          >
            Modificar
          </button>
        )}
        <button
          type="button"
          onClick={() => choose(false)}
          className="btn-secondary px-3 py-1"
        >
          Deshacer
        </button>
      </div>
    );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const result = reversalReason(text);
    setInvalid(result.ok ? '' : result.error);
    if (result.ok)
      undo.mutate({
        reason: result.reason,
        toCorrect: correcting,
        left: prescription.nextDispatchDate,
      });
  };
  const error =
    invalid || (undo.isError ? reversalFailureMessage(undo.error) : '');

  return (
    <form
      noValidate
      aria-label={correcting ? 'Modificar despacho' : 'Deshacer despacho'}
      onSubmit={submit}
      className="flex flex-col gap-2 rounded border p-3"
    >
      <p>
        {reversalOutcome(correctable)}
        {correcting &&
          ' Después se abre el formulario con los datos de este despacho: si lo dejas a medias, el despacho queda deshecho.'}
        {discards && ' Lo escrito en el formulario de despacho se pierde.'}
      </p>
      <label className="flex flex-col gap-1">
        Motivo
        <textarea
          name="reversalReason"
          value={text}
          maxLength={MAX_CLOSURE_REASON}
          disabled={undo.isPending}
          onChange={(event) => setText(event.target.value)}
          className="rounded border px-2 py-1"
        />
      </label>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={undo.isPending} className="btn-danger">
          {undo.isPending
            ? 'Guardando…'
            : correcting
              ? 'Deshacer y modificar'
              : 'Deshacer despacho'}
        </button>
        <button
          type="button"
          disabled={undo.isPending}
          onClick={() => choose()}
          className="btn-secondary"
        >
          Volver
        </button>
      </div>
    </form>
  );
}
