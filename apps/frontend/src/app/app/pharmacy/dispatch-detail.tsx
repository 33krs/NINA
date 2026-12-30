'use client';

import { useQuery } from '@tanstack/react-query';
import { useState, type RefObject } from 'react';
import { getApiClient } from '@/lib/api';
import {
  canClose,
  canDeliverAgain,
  nothingDue,
  prescriptionPath,
  prescriptionStateLabel,
  queueIdentification,
  reversibleDispatch,
  type Dispatch,
  type PrescriptionDetail,
} from '@/lib/dispatch';
import { paperLines, prescriptionDate } from '@/lib/paper-prescription';
import { formatDateTime, patientSheetHref } from '@/lib/patient-record';
import { PASSIVE_REFUSAL_MESSAGE, canRecordFor } from '@/lib/patient-status';
import {
  deliveryLine,
  isOpenPrescription,
  nextDispatchLine,
  posologyLine,
  prescriptionTypeLine,
} from '@/lib/prescriptions';
import { queryKeys } from '@/lib/query-keys';
import { DispatchForm, type ReviewedDispatch } from './dispatch-form';
import { DispatchRecord } from './dispatch-record';
import { DispatchReversal } from './dispatch-reversal';
import { DispatchHistory, UpcomingAppointments } from './dispatch-history';
import { PrintButton } from '../print-button';
import { PrescriptionPrint } from '../prescription-print';
import { RenalNotice } from '../renal-notice';
import { LoadError } from './load-error';
import { PrescriptionClosure } from './prescription-closure';
import { articleLabel } from '@/lib/pharmacy';
import { dispatchDocument } from '@/lib/printing';

/** A send the API refused, and the number of its prescription. */
export interface Refusal {
  number: number;
  message: string;
}

/** One prescription: what was prescribed, delivered and still can be done. */
export function DispatchDetail({
  id,
  sent,
  pending,
  onPending,
  refused,
  onRefused,
  onClose,
  onCopy,
}: Readonly<{
  id: string;
  sent: RefObject<Map<string, string>>;
  pending: ReviewedDispatch | undefined;
  onPending: (pending?: ReviewedDispatch) => void;
  refused: Refusal | undefined;
  onRefused: (refusal?: Refusal) => void;
  onClose: () => void;
  onCopy: (prescription: PrescriptionDetail) => void;
}>) {
  const [done, setDone] = useState('');
  // The one undone to correct it, while its form is open.
  const [again, setAgain] = useState<Dispatch>();
  const detail = useQuery({
    queryKey: queryKeys.pharmacy.dispatch.detail(id),
    queryFn: () => getApiClient().get<PrescriptionDetail>(prescriptionPath(id)),
  });
  const back = (
    <button
      type="button"
      onClick={onClose}
      className="btn-secondary self-start px-3 py-1"
    >
      Volver a la cola
    </button>
  );
  const prescription = detail.data;
  if (!prescription)
    return (
      <>
        {back}
        {detail.isError ? (
          <LoadError
            message="No se pudo cargar la receta."
            onRetry={() => void detail.refetch()}
          />
        ) : (
          <p>Cargando…</p>
        )}
      </>
    );

  const { patient, items } = prescription;
  const passive = !canRecordFor(patient);
  const open = canClose(prescription, passive);
  const typeLine = prescriptionTypeLine(prescription);
  const nextLine = nextDispatchLine(prescription);
  const waiting = nothingDue(prescription);
  const dispatching = (open && !waiting) || pending !== undefined;
  // While a send may have been recorded, it is not known which is the latest.
  const reversible = pending
    ? undefined
    : reversibleDispatch(prescription, passive);
  const names = Object.fromEntries(
    items.map((item) => [item.id, articleLabel(item.medication)]),
  );

  return (
    <article className="flex flex-col gap-3">
      {back}
      <h3 className="font-semibold">
        Receta N.º {prescription.number} · {prescriptionDate(prescription)} ·{' '}
        {prescriptionStateLabel(prescription.state)}
      </h3>
      <h4 className="font-semibold">
        {dispatching ? '1. Paciente' : 'Paciente'}
      </h4>
      <p>
        {patient.lastName}, {patient.firstName} · {queueIdentification(patient)}{' '}
        ·{' '}
        <a href={patientSheetHref(patient.id)} className="link">
          Ver ficha
        </a>
      </p>
      <DispatchRecord
        patientId={patient.id}
        dateOfBirth={patient.dateOfBirth}
      />
      <h4 className="font-semibold">Receta</h4>
      {typeLine && <p>{typeLine}</p>}
      <RenalNotice prescription={prescription} />
      {paperLines(prescription).map((line) => (
        <p key={line} className="[overflow-wrap:anywhere]">
          {line}
        </p>
      ))}
      {nextLine && <p>{nextLine}</p>}
      {passive && (
        <p role="alert" className="text-red-700">
          {PASSIVE_REFUSAL_MESSAGE}
        </p>
      )}
      {prescription.closureReason && (
        <p>Motivo: {prescription.closureReason}</p>
      )}
      <div className="table-box">
        <table className="data-table">
          <caption className="sr-only">Artículos de la receta</caption>
          <thead>
            <tr>
              <th scope="col">Artículo</th>
              <th scope="col">Recetado</th>
              <th scope="col">Entregado</th>
              <th scope="col">Pendiente</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-t">
                <td>
                  {articleLabel(item.medication)}
                  {posologyLine(item) && (
                    <p className="[overflow-wrap:anywhere]">
                      {posologyLine(item)}
                    </p>
                  )}
                  {deliveryLine(item.deliveryQuantity) && (
                    <p>{deliveryLine(item.deliveryQuantity)}</p>
                  )}
                </td>
                <td>{item.quantity}</td>
                <td>{item.deliveredQuantity}</td>
                <td>
                  {isOpenPrescription(prescription)
                    ? item.quantity - item.deliveredQuantity
                    : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {done && <p role="status">{done}</p>}
      {detail.isError && (
        <LoadError
          message="No se pudo actualizar la receta: lo que ves puede estar desactualizado."
          onRetry={() => void detail.refetch()}
        />
      )}
      {open && !pending && waiting && <p>{waiting}</p>}
      {dispatching && (
        <DispatchForm
          // Starts over after an undoing: the lots and what is due changed.
          key={prescription.dispatches.filter((d) => d.reversal).length}
          again={again}
          prescription={prescription}
          names={names}
          sent={sent}
          pending={pending}
          onPending={onPending}
          onRefused={(message) =>
            onRefused(
              message ? { number: prescription.number, message } : undefined,
            )
          }
          onStart={() => setDone('')}
          onDispatched={() => {
            setAgain(undefined);
            setDone('Despacho registrado.');
          }}
        />
      )}
      {refused && (
        <p role="alert" className="text-red-700">
          {refused.message}
        </p>
      )}
      {open && !pending && (
        <PrescriptionClosure prescription={prescription} onDone={setDone} />
      )}
      <DispatchHistory
        dispatches={prescription.dispatches}
        names={names}
        actions={(dispatch) => (
          <>
            <PrintButton
              label="Imprimir despacho"
              name={`Imprimir despacho del ${formatDateTime(dispatch.dispensedAt)}`}
              documents={() => [
                dispatchDocument(prescription, patient, dispatch),
              ]}
            />
            {dispatch === reversible && (
              <DispatchReversal
                prescription={prescription}
                dispatch={dispatch}
                correctable={canDeliverAgain(prescription, new Date())}
                discards={dispatching}
                onStart={() => setDone('')}
                onUndone={(toCorrect, left) => {
                  // Correcting a record does not move the schedule: the form
                  // keeps the next date it had left, while that can be chosen.
                  setAgain(
                    toCorrect
                      ? { ...dispatch, nextDispatchDate: left }
                      : undefined,
                  );
                  setDone(toCorrect ? '' : 'Despacho deshecho.');
                }}
              />
            )}
          </>
        )}
      />
      <UpcomingAppointments patientId={patient.id} />
      <div className="flex flex-wrap items-start gap-3">
        <PrescriptionPrint
          prescription={prescription}
          patient={patient}
          of={`la receta N.º ${prescription.number}`}
        />
        {/* A passive patient's record is frozen. */}
        {!passive && (
          <button
            type="button"
            onClick={() => onCopy(prescription)}
            className="btn-secondary self-start px-3 py-1"
          >
            Copiar receta
          </button>
        )}
      </div>
    </article>
  );
}
