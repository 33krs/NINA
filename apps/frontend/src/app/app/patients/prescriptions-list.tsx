'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import { formatDateTime } from '@/lib/patient-record';
import {
  canCancelPrescription,
  cancelPrescriptionFailureMessage,
  cancelPrescriptionPath,
  pendingQuantity,
  prescriptionItemLine,
  prescriptionStatusLabel,
  type Prescription,
} from '@/lib/prescriptions';
import { queryKeys } from '@/lib/query-keys';
import { DeliveryForm } from './delivery-form';

/** The prescriptions of one page; an issued one is delivered or cancelled. */
export function PrescriptionsList({
  patientId,
  items,
  passive,
}: Readonly<{
  patientId: string;
  items: Prescription[];
  passive: boolean;
}>) {
  return (
    <ul className="flex flex-col gap-3">
      {items.map((prescription) => (
        <PrescriptionEntry
          key={prescription.id}
          patientId={patientId}
          prescription={prescription}
          passive={passive}
        />
      ))}
    </ul>
  );
}

function PrescriptionEntry({
  patientId,
  prescription,
  passive,
}: Readonly<{
  patientId: string;
  prescription: Prescription;
  passive: boolean;
}>) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const cancel = useMutation({
    mutationFn: () =>
      getApiClient().post<Prescription>(
        cancelPrescriptionPath(patientId, prescription.id),
        {},
      ),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.prescriptions.all(patientId),
      }),
  });
  const cancellable = canCancelPrescription(prescription, passive);
  const date = formatDateTime(prescription.date);

  return (
    <li className="flex flex-col gap-1">
      <p className="flex flex-wrap items-center gap-3">
        <strong>{date}</strong>
        <span>{prescriptionStatusLabel(prescription.status)}</span>
        {cancellable && !confirming && (
          <button
            type="button"
            aria-label={`Anular receta del ${date}`}
            onClick={() => setConfirming(true)}
            className="rounded border px-3 py-1"
          >
            Anular receta
          </button>
        )}
      </p>
      <ul>
        {prescription.items.map((item) => {
          const pending = pendingQuantity(prescription, item, passive);
          return (
            <li key={item.id} className="flex flex-col gap-1">
              <span>{prescriptionItemLine(item)}</span>
              {pending > 0 && (
                <DeliveryForm
                  patientId={patientId}
                  prescriptionId={prescription.id}
                  itemId={item.id}
                  medication={item.medication.name}
                  pending={pending}
                />
              )}
            </li>
          );
        })}
      </ul>
      {cancel.isError && (
        <p role="alert" className="text-red-700">
          {cancelPrescriptionFailureMessage(cancel.error)}
        </p>
      )}
      {cancellable && confirming && (
        <div className="flex flex-col gap-2 rounded border p-3">
          <p>
            Se anulará la receta y se liberará su stock reservado. No se puede
            deshacer.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={cancel.isPending}
              onClick={() => cancel.mutate()}
              className="rounded bg-red-700 px-3 py-2 text-white disabled:opacity-60"
            >
              {cancel.isPending ? 'Anulando…' : 'Confirmar anulación'}
            </button>
            <button
              type="button"
              disabled={cancel.isPending}
              onClick={() => {
                setConfirming(false);
                cancel.reset();
              }}
              className="rounded border px-3 py-2 disabled:opacity-60"
            >
              Volver
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
