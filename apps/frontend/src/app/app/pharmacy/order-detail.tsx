'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { getApiClient } from '@/lib/api';
import {
  ORDER_ANNULMENT_REASONS,
  ORDER_PRIORITIES,
  ORDER_REASONS,
  ORDER_STATUSES,
  orderAnnulmentPath,
  orderFailureMessage,
  orderPath,
  orderSubmissionPath,
  type Order,
  type OrderAnnulmentReason,
} from '@/lib/orders';
import { formatDateTime } from '@/lib/patient-record';
import { articleKindLabel, optionLabel } from '@/lib/pharmacy';
import { queryKeys } from '@/lib/query-keys';
import { FilterSelect } from './filter-select';
import { LoadError } from './load-error';

/** One order and what its state still allows: edit, send or annul. */
export function OrderDetail({
  id,
  onEdit,
  onClose,
}: Readonly<{
  id: string;
  onEdit: (order: Order) => void;
  onClose: () => void;
}>) {
  const order = useQuery({
    queryKey: queryKeys.pharmacy.orders.detail(id),
    queryFn: () => getApiClient().get<Order>(orderPath(id)),
  });
  const data = order.data;

  return (
    <section
      aria-label="Detalle del pedido"
      className="flex flex-col gap-2 rounded border p-3"
    >
      {order.isError && (
        <LoadError
          message="No se pudo cargar el pedido."
          onRetry={() => void order.refetch()}
        />
      )}
      {order.isPending && <p>Cargando…</p>}
      {data && (
        <>
          <h3 className="font-medium">
            Pedido N.º {data.number} ·{' '}
            {optionLabel(ORDER_STATUSES, data.status)}
          </h3>
          <p>
            Razón: {optionLabel(ORDER_REASONS, data.reason)} · Prioridad:{' '}
            {optionLabel(ORDER_PRIORITIES, data.priority)}
          </p>
          <p>
            Bodega: {data.warehouse.name} · Tipo de artículo:{' '}
            {articleKindLabel(data.articleKind)}
          </p>
          <p>
            Responsable: {data.createdBy.username} ·{' '}
            {formatDateTime(data.createdAt)}
          </p>
          {data.note && <p>Observación: {data.note}</p>}
          {data.sentAt && (
            <p>
              Enviado el {formatDateTime(data.sentAt)} por{' '}
              {data.sentBy?.username}
            </p>
          )}
          <Lines lines={data.lines} />
          {data.status === 'ANNULLED' && data.annulledAt && (
            <p role="status" className="font-semibold text-red-700">
              Anulado el {formatDateTime(data.annulledAt)} por{' '}
              {data.annulledBy?.username}. Motivo:{' '}
              {data.annulmentReason &&
                optionLabel(ORDER_ANNULMENT_REASONS, data.annulmentReason)}
              {data.annulmentNote && ` · ${data.annulmentNote}`}
            </p>
          )}
          {data.status !== 'ANNULLED' && (
            <Actions order={data} onEdit={onEdit} />
          )}
        </>
      )}
      <button
        type="button"
        onClick={onClose}
        className="self-start rounded border px-3 py-1"
      >
        Cerrar
      </button>
    </section>
  );
}

function Lines({ lines }: Readonly<{ lines: Order['lines'] }>) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Artículos pedidos</caption>
        <thead>
          <tr>
            <th scope="col">Artículo</th>
            <th scope="col">Código</th>
            <th scope="col">Cantidad</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.id} className="border-t">
              <td>{line.medication.name}</td>
              <td>{line.medication.code}</td>
              <td>{line.quantity}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Actions({
  order,
  onEdit,
}: Readonly<{ order: Order; onEdit: (order: Order) => void }>) {
  const [asked, setAsked] = useState<'send' | 'annul'>();
  const button = 'rounded border px-3 py-1';

  // Once sent, the question about sending it has nothing left to ask.
  if (asked === 'send' && order.status === 'NEW')
    return <Submission order={order} onCancel={() => setAsked(undefined)} />;
  if (asked === 'annul')
    return <Annulment order={order} onCancel={() => setAsked(undefined)} />;
  return (
    <div className="flex flex-wrap gap-2">
      {order.status === 'NEW' && (
        <>
          <button
            type="button"
            onClick={() => onEdit(order)}
            className={button}
          >
            Editar pedido
          </button>
          <button
            type="button"
            onClick={() => setAsked('send')}
            className="rounded bg-blue-700 px-3 py-1 text-white"
          >
            Enviar solicitud
          </button>
        </>
      )}
      <button
        type="button"
        onClick={() => setAsked('annul')}
        className={button}
      >
        Anular pedido
      </button>
    </div>
  );
}

/** A change of the order that was on screen when it was asked for. */
function useOrderChange<T>(send: (body: T) => Promise<Order>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.pharmacy.orders.all,
      }),
  });
}

function Submission({
  order,
  onCancel,
}: Readonly<{ order: Order; onCancel: () => void }>) {
  const [version] = useState(order.version);
  const submit = useOrderChange((body: { version: number }) =>
    getApiClient().post<Order>(orderSubmissionPath(order.id), body),
  );

  return (
    <div className="flex flex-col gap-2">
      <p>
        El pedido queda en espera de despacho y ya no se puede editar, solo
        anular.
      </p>
      {submit.isError && (
        <p role="alert" className="text-red-700">
          {orderFailureMessage(submit.error)}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={submit.isPending}
          onClick={() => submit.mutate({ version })}
          className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
        >
          {submit.isPending ? 'Enviando…' : 'Confirmar envío'}
        </button>
        <button
          type="button"
          disabled={submit.isPending}
          onClick={onCancel}
          className="rounded border px-3 py-2 disabled:opacity-60"
        >
          No enviar
        </button>
      </div>
    </div>
  );
}

function Annulment({
  order,
  onCancel,
}: Readonly<{ order: Order; onCancel: () => void }>) {
  const [version] = useState(order.version);
  const [reason, setReason] = useState<OrderAnnulmentReason | ''>('');
  const [note, setNote] = useState('');
  const [invalid, setInvalid] = useState('');
  const annul = useOrderChange(
    (body: { version: number; reason: OrderAnnulmentReason; note?: string }) =>
      getApiClient().post<Order>(orderAnnulmentPath(order.id), body),
  );
  const changed = () => {
    setInvalid('');
    annul.reset();
  };
  const confirm = (event: FormEvent) => {
    event.preventDefault();
    setInvalid(reason ? '' : 'Elige el motivo de la anulación.');
    const text = note.trim();
    if (reason)
      annul.mutate({ version, reason, ...(text ? { note: text } : {}) });
  };

  return (
    <form
      noValidate
      aria-label="Anular pedido"
      onSubmit={confirm}
      className="flex flex-col gap-2"
    >
      <p>La anulación no se puede deshacer.</p>
      <fieldset
        disabled={annul.isPending}
        className="flex min-w-0 flex-col gap-2"
      >
        <legend className="sr-only">Motivo y observación</legend>
        <FilterSelect
          label="Motivo de la anulación"
          name="annulmentReason"
          value={reason}
          all="Elige un motivo"
          options={ORDER_ANNULMENT_REASONS}
          onChange={(value) => {
            changed();
            setReason(value as OrderAnnulmentReason | '');
          }}
        />
        <label className="flex flex-col gap-1">
          Observación (opcional)
          <input
            name="annulmentNote"
            value={note}
            maxLength={500}
            onChange={(event) => {
              changed();
              setNote(event.target.value);
            }}
            className="rounded border px-2 py-1"
          />
        </label>
      </fieldset>
      {(invalid || annul.isError) && (
        <p role="alert" className="text-red-700">
          {invalid || orderFailureMessage(annul.error)}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={annul.isPending}
          className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
        >
          {annul.isPending ? 'Anulando…' : 'Confirmar anulación'}
        </button>
        <button
          type="button"
          disabled={annul.isPending}
          onClick={onCancel}
          className="rounded border px-3 py-2 disabled:opacity-60"
        >
          No anular
        </button>
      </div>
    </form>
  );
}
