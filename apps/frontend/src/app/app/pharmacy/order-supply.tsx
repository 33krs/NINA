'use client';

import { useState, type FormEvent } from 'react';
import { chileDay } from '@/lib/agenda';
import { getApiClient } from '@/lib/api';
import {
  dispatchDraft,
  dispatchInput,
  isShortDispatch,
  orderDispatchPath,
  orderFailureMessage,
  orderRejectionPath,
  rejectionInput,
  type Order,
} from '@/lib/orders';
import {
  calendarDate,
  type ReceptionInput,
  type ReceptionLineDraft,
} from '@/lib/pharmacy';
import { ReceptionLinesTable } from './reception-lines-table';
import { useOrderChange } from './use-order-change';

const field = 'rounded border px-2 py-1';
const primary = 'rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60';
const secondary = 'rounded border px-3 py-2 disabled:opacity-60';

type Lots = ReceptionInput['lines'];

/** What the central warehouse sends for a waiting order, lot by lot. */
export function DispatchOrder({
  order,
  onClose,
}: Readonly<{ order: Order; onClose: () => void }>) {
  const [version] = useState(order.version);
  const [rows, setRows] = useState(() => dispatchDraft(order.lines));
  const [reviewed, setReviewed] = useState<Lots>();
  const [invalid, setInvalid] = useState('');
  const dispatch = useOrderChange((body: { version: number; lines: Lots }) =>
    getApiClient().post<Order>(orderDispatchPath(order.id), body),
  );
  const articleName = (id: string) =>
    order.lines.find((line) => line.medication.id === id)?.medication.name ??
    id;
  const change = (next: ReceptionLineDraft[]) => {
    setInvalid('');
    setRows(next);
  };
  const review = (event: FormEvent) => {
    event.preventDefault();
    const result = dispatchInput(rows, articleName, chileDay(new Date()));
    setInvalid(result.ok ? '' : result.error);
    if (result.ok) {
      dispatch.reset();
      setReviewed(result.lines);
    }
  };

  if (reviewed)
    return (
      <section aria-label="Confirmar despacho" className="flex flex-col gap-2">
        <p>
          Quedará como{' '}
          <strong>
            {isShortDispatch(order.lines, reviewed)
              ? 'Despacho parcial'
              : 'Despacho completado'}
          </strong>
          . El despacho no se puede deshacer.
        </p>
        <ReceptionLinesTable
          caption="Lotes a despachar"
          lines={reviewed.map((line, index) => ({
            key: String(index),
            article: articleName(line.medicationId),
            lotNumber: line.lotNumber,
            expiration: calendarDate(line.expirationDate),
            quantity: line.quantity,
            unitPrice: line.unitPrice,
          }))}
        />
        {dispatch.isError && (
          <p role="alert" className="text-red-700">
            {orderFailureMessage(dispatch.error)}
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            disabled={dispatch.isPending}
            onClick={() =>
              dispatch.mutate(
                { version, lines: reviewed },
                { onSuccess: onClose },
              )
            }
            className={primary}
          >
            {dispatch.isPending ? 'Despachando…' : 'Confirmar despacho'}
          </button>
          <button
            type="button"
            disabled={dispatch.isPending}
            onClick={() => setReviewed(undefined)}
            className={secondary}
          >
            Corregir
          </button>
        </div>
      </section>
    );

  return (
    <form
      noValidate
      aria-label="Despachar pedido"
      onSubmit={review}
      className="flex flex-col gap-3"
    >
      {order.lines.map((line) => {
        const name = line.medication.name;
        const lots = rows.flatMap((row, index) =>
          row.medicationId === line.medication.id ? [{ row, index }] : [],
        );
        const set = (index: number, part: Partial<ReceptionLineDraft>) =>
          change(
            rows.map((row, at) => (at === index ? { ...row, ...part } : row)),
          );
        return (
          <fieldset key={line.id} className="flex min-w-0 flex-col gap-2">
            <legend className="font-medium">
              {name} — pedido: {line.quantity}
            </legend>
            {lots.map(({ row, index }, at) => (
              <div key={index} className="flex flex-wrap items-end gap-3">
                <label className="flex flex-col gap-1">
                  Lote
                  <input
                    name={`lotNumber-${index}`}
                    value={row.lotNumber}
                    onChange={(event) =>
                      set(index, { lotNumber: event.target.value })
                    }
                    className={field}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  Vencimiento
                  <input
                    type="date"
                    name={`expirationDate-${index}`}
                    value={row.expirationDate}
                    onChange={(event) =>
                      set(index, { expirationDate: event.target.value })
                    }
                    className={field}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  Cantidad
                  <input
                    name={`quantity-${index}`}
                    inputMode="numeric"
                    value={row.quantity}
                    onChange={(event) =>
                      set(index, { quantity: event.target.value })
                    }
                    className={field}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  Precio unitario
                  <input
                    name={`unitPrice-${index}`}
                    inputMode="numeric"
                    value={row.unitPrice}
                    onChange={(event) =>
                      set(index, { unitPrice: event.target.value })
                    }
                    className={field}
                  />
                </label>
                <button
                  type="button"
                  aria-label={`Quitar el lote ${at + 1} de ${name}`}
                  onClick={() => change(rows.filter((_row, i) => i !== index))}
                  className="rounded border px-3 py-1"
                >
                  Quitar
                </button>
              </div>
            ))}
            {lots.length === 0 && <p>No se despacha.</p>}
            <button
              type="button"
              aria-label={`Añadir lote de ${name}`}
              onClick={() =>
                change([
                  ...rows,
                  ...dispatchDraft([line]).map((row) => ({
                    ...row,
                    quantity: '',
                  })),
                ])
              }
              className="self-start rounded border px-3 py-1"
            >
              Añadir lote
            </button>
          </fieldset>
        );
      })}
      {invalid && (
        <p role="alert" className="text-red-700">
          {invalid}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" className={primary}>
          Revisar despacho
        </button>
        <button type="button" onClick={onClose} className={secondary}>
          No despachar
        </button>
      </div>
    </form>
  );
}

/** The central warehouse refuses a waiting order, saying why. */
export function RejectOrder({
  order,
  onClose,
}: Readonly<{ order: Order; onClose: () => void }>) {
  const [version] = useState(order.version);
  const [text, setText] = useState('');
  const [invalid, setInvalid] = useState('');
  const reject = useOrderChange((body: { version: number; reason: string }) =>
    getApiClient().post<Order>(orderRejectionPath(order.id), body),
  );
  const confirm = (event: FormEvent) => {
    event.preventDefault();
    const result = rejectionInput(text);
    setInvalid(result.ok ? '' : result.error);
    if (result.ok)
      reject.mutate({ version, reason: result.reason }, { onSuccess: onClose });
  };

  return (
    <form
      noValidate
      aria-label="Rechazar solicitud"
      onSubmit={confirm}
      className="flex flex-col gap-2"
    >
      <p>El rechazo no se puede deshacer.</p>
      <label className="flex flex-col gap-1">
        Motivo del rechazo
        <input
          name="rejectionReason"
          value={text}
          maxLength={500}
          disabled={reject.isPending}
          onChange={(event) => {
            setInvalid('');
            reject.reset();
            setText(event.target.value);
          }}
          className={field}
        />
      </label>
      {(invalid || reject.isError) && (
        <p role="alert" className="text-red-700">
          {invalid || orderFailureMessage(reject.error)}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={reject.isPending} className={primary}>
          {reject.isPending ? 'Rechazando…' : 'Confirmar rechazo'}
        </button>
        <button
          type="button"
          disabled={reject.isPending}
          onClick={onClose}
          className={secondary}
        >
          No rechazar
        </button>
      </div>
    </form>
  );
}
