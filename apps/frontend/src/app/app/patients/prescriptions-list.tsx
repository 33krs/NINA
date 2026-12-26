'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type ComponentProps } from 'react';
import { getApiClient } from '@/lib/api';
import { dispatchHref } from '@/lib/dispatch';
import { paperLines, prescriptionDate } from '@/lib/paper-prescription';
import {
  canCancelPrescription,
  cancelPrescriptionFailureMessage,
  cancelPrescriptionPath,
  hasPendingDelivery,
  deliveryLine,
  nextDispatchLine,
  posologyLine,
  prescriptionItemLine,
  prescriptionStatusLabel,
  prescriptionTypeLine,
  type Prescription,
} from '@/lib/prescriptions';
import { queryKeys } from '@/lib/query-keys';
import { PrescriptionPrint } from '../prescription-print';
import { RenalNotice } from '../renal-notice';

/**
 * The prescriptions of one page; an issued one is cancelled here and delivered
 * at the pharmacy.
 */
export function PrescriptionsList({
  patientId,
  patient,
  items,
  passive,
}: Readonly<{
  patientId: string;
  /** Who the printed voucher and labels are for. */
  patient: ComponentProps<typeof PrescriptionPrint>['patient'];
  items: Prescription[];
  passive: boolean;
}>) {
  return (
    <ul className="flex flex-col gap-3">
      {items.map((prescription) => (
        <PrescriptionEntry
          key={prescription.id}
          patientId={patientId}
          patient={patient}
          prescription={prescription}
          passive={passive}
        />
      ))}
    </ul>
  );
}

function PrescriptionEntry({
  patientId,
  patient,
  prescription,
  passive,
}: Readonly<{
  patientId: string;
  patient: ComponentProps<typeof PrescriptionPrint>['patient'];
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
  const date = prescriptionDate(prescription);
  const typeLine = prescriptionTypeLine(prescription);

  return (
    <li className="flex flex-col gap-1">
      <p className="flex flex-wrap items-center gap-3">
        <strong>{date}</strong>
        <span>{prescriptionStatusLabel(prescription)}</span>
        {hasPendingDelivery(prescription, passive) && (
          <a
            href={dispatchHref(prescription.id)}
            aria-label={`Entregar la receta del ${date}`}
            className="rounded border px-3 py-1"
          >
            Entregar
          </a>
        )}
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
      {prescription.external && (
        <p>Receta externa: el paciente la compra fuera.</p>
      )}
      {typeLine && <p>{typeLine}</p>}
      <RenalNotice prescription={prescription} />
      {paperLines(prescription).map((line) => (
        <p key={line} className="[overflow-wrap:anywhere]">
          {line}
        </p>
      ))}
      {nextDispatchLine(prescription) && (
        <p>{nextDispatchLine(prescription)}</p>
      )}
      <ul>
        {prescription.items.map((item) => (
          <li key={item.id}>
            {prescriptionItemLine(item)}
            {posologyLine(item) && (
              <p className="[overflow-wrap:anywhere]">{posologyLine(item)}</p>
            )}
            {deliveryLine(item.deliveryQuantity) && (
              <p>{deliveryLine(item.deliveryQuantity)}</p>
            )}
          </li>
        ))}
      </ul>
      {prescription.closureReason && (
        <p>Motivo: {prescription.closureReason}</p>
      )}
      <PrescriptionPrint
        prescription={prescription}
        patient={patient}
        of={`la receta del ${date}`}
      />
      {cancel.isError && (
        <p role="alert" className="text-red-700">
          {cancelPrescriptionFailureMessage(cancel.error)}
        </p>
      )}
      {cancellable && confirming && (
        <div className="flex flex-col gap-2 rounded border p-3">
          <p>
            {prescription.external
              ? 'Se anulará la receta. No se puede deshacer.'
              : 'Se anulará la receta y se liberará su stock reservado. No se puede deshacer.'}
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
