'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { getApiClient } from '@/lib/api';
import {
  deliveryEventId,
  deliveryQuantity,
  dispenseFailureMessage,
  dispensingPath,
  type Prescription,
} from '@/lib/prescriptions';
import { queryKeys } from '@/lib/query-keys';

/** Delivers what is pending of one line, all of it or a part. */
export function DeliveryForm({
  patientId,
  prescriptionId,
  itemId,
  medication,
  pending,
}: Readonly<{
  patientId: string;
  prescriptionId: string;
  itemId: string;
  medication: string;
  pending: number;
}>) {
  const queryClient = useQueryClient();
  // Events already sent and not confirmed; kept when the form is closed.
  const sent = useRef(new Map<string, string>());
  const [draft, setDraft] = useState<string>();
  const [invalid, setInvalid] = useState('');
  const deliver = useMutation({
    mutationFn: (body: { quantity: number; eventId: string }) =>
      getApiClient().post<Prescription>(
        dispensingPath(patientId, prescriptionId, itemId),
        body,
      ),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.prescriptions.all(patientId),
      }),
    onSuccess: () => {
      sent.current.clear();
      setDraft(undefined);
    },
  });
  const close = () => {
    setDraft(undefined);
    setInvalid('');
    deliver.reset();
  };

  if (draft === undefined)
    return (
      <button
        type="button"
        aria-label={`Entregar ${medication}`}
        onClick={() => setDraft(String(pending))}
        className="self-start rounded border px-3 py-1"
      >
        Entregar
      </button>
    );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const result = deliveryQuantity(draft, pending);
    setInvalid(result.ok ? '' : result.error);
    if (result.ok)
      deliver.mutate({
        quantity: result.quantity,
        eventId: deliveryEventId(sent.current, result.quantity, pending, () =>
          globalThis.crypto.randomUUID(),
        ),
      });
  };
  const error =
    invalid || (deliver.isError ? dispenseFailureMessage(deliver.error) : '');

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded border p-3">
      <label className="flex flex-col gap-1">
        Cantidad a entregar de {medication}
        <input
          name="deliveryQuantity"
          inputMode="numeric"
          value={draft}
          disabled={deliver.isPending}
          onChange={(event) => setDraft(event.target.value)}
          className="w-32 rounded border px-2 py-1"
        />
      </label>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={deliver.isPending}
          className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
        >
          {deliver.isPending ? 'Entregando…' : 'Confirmar entrega'}
        </button>
        <button
          type="button"
          disabled={deliver.isPending}
          onClick={close}
          className="rounded border px-3 py-2 disabled:opacity-60"
        >
          Volver
        </button>
      </div>
    </form>
  );
}
