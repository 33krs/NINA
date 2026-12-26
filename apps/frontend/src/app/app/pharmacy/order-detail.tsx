'use client';

import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { getApiClient } from '@/lib/api';
import {
  ORDER_ANNULMENT_REASONS,
  ORDER_PRIORITIES,
  ORDER_REASONS,
  ORDER_STATUSES,
  canSupplyOrders,
  orderAnnulmentPath,
  orderFailureMessage,
  orderPath,
  orderSubmissionPath,
  type Order,
  type OrderAnnulmentReason,
} from '@/lib/orders';
import { formatDateTime } from '@/lib/patient-record';
import {
  articleKindLabel,
  calendarDate,
  documentText,
  optionLabel,
  RECEPTION_REASONS,
} from '@/lib/pharmacy';
import { dispatchGuideDocument, orderRequestDocument } from '@/lib/printing';
import { queryKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/stores/auth-store';
import { PrintButton } from '../print-button';
import { FilterSelect } from './filter-select';
import { LoadError } from './load-error';
import { ReceiveOrder } from './order-reception';
import { DispatchOrder, RejectOrder } from './order-supply';
import { ReceptionLinesTable } from './reception-lines-table';
import { useOrderChange } from './use-order-change';

/** What can still be done with an order in each of these states. */
const OPEN = ['NEW', 'AWAITING_DISPATCH', 'DISPATCHED', 'PARTIALLY_DISPATCHED'];

/** One order and what its state still allows. */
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
  // What is being asked of the order; its form lasts until it is done or
  // closed, so a refusal is told even if the order has moved on meanwhile.
  const [asked, setAsked] = useState<Asked>();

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
          <Lines order={data} />
          <Supply order={data} hideLots={asked === 'receive'} />
          <div className="flex flex-wrap gap-2">
            <PrintButton
              label="Imprimir solicitud"
              documents={() => [orderRequestDocument(data)]}
            />
            {data.dispatchedAt && (
              <PrintButton
                label="Imprimir guía de despacho"
                documents={() => [dispatchGuideDocument(data)]}
              />
            )}
          </div>
          {data.status === 'ANNULLED' && data.annulledAt && (
            <p role="status" className="font-semibold text-red-700">
              Anulado el {formatDateTime(data.annulledAt)} por{' '}
              {data.annulledBy?.username}. Motivo:{' '}
              {data.annulmentReason &&
                optionLabel(ORDER_ANNULMENT_REASONS, data.annulmentReason)}
              {data.annulmentNote && ` · ${data.annulmentNote}`}
            </p>
          )}
          <Actions
            order={data}
            asked={asked}
            onAsk={setAsked}
            onEdit={onEdit}
          />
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

function Lines({ order }: Readonly<{ order: Order }>) {
  const dispatched = order.dispatchedAt !== null;
  const sent = (medicationId: string) =>
    order.dispatchLines
      .filter((lot) => lot.medication.id === medicationId)
      .reduce((sum, lot) => sum + lot.quantity, 0);

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Artículos pedidos</caption>
        <thead>
          <tr>
            <th scope="col">Artículo</th>
            <th scope="col">Código</th>
            <th scope="col">Cantidad</th>
            {dispatched && <th scope="col">Despachado</th>}
          </tr>
        </thead>
        <tbody>
          {order.lines.map((line) => (
            <tr key={line.id} className="border-t">
              <td>{line.medication.name}</td>
              <td>{line.medication.code}</td>
              <td>{line.quantity}</td>
              {dispatched && <td>{sent(line.medication.id)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** What the central warehouse answered, and what was received of it. */
function Supply({
  order,
  hideLots,
}: Readonly<{ order: Order; hideLots: boolean }>) {
  return (
    <>
      {order.dispatchedAt && (
        <>
          <p>
            Despachado el {formatDateTime(order.dispatchedAt)} por{' '}
            {order.dispatchedBy?.username}
          </p>
          {/* The reception form lists them itself. */}
          {!hideLots && (
            <ReceptionLinesTable
              caption="Lotes despachados"
              lines={order.dispatchLines.map((line) => ({
                key: line.id,
                article: line.medication.name,
                lotNumber: line.lotNumber,
                expiration: calendarDate(line.expirationDate),
                quantity: line.quantity,
                unitPrice: line.unitPrice,
              }))}
            />
          )}
        </>
      )}
      {order.rejectedAt && (
        <p role="status" className="font-semibold text-red-700">
          Rechazado el {formatDateTime(order.rejectedAt)} por{' '}
          {order.rejectedBy?.username}. Motivo: {order.rejectionReason}
        </p>
      )}
      {order.reception && (
        <p role="status" className="font-semibold">
          Recepción N.º {order.reception.number} ·{' '}
          {formatDateTime(order.reception.createdAt)} ·{' '}
          {order.reception.receivedBy.username} ·{' '}
          {documentText(
            order.reception.documentType,
            order.reception.documentNumber,
          )}{' '}
          · Motivo: {optionLabel(RECEPTION_REASONS, order.reception.reason)}
        </p>
      )}
    </>
  );
}

type Asked = 'send' | 'annul' | 'dispatch' | 'reject' | 'receive';

function Actions({
  order,
  asked,
  onAsk,
  onEdit,
}: Readonly<{
  order: Order;
  asked: Asked | undefined;
  onAsk: (asked: Asked | undefined) => void;
  onEdit: (order: Order) => void;
}>) {
  const role = useAuthStore((state) => state.account?.role);
  const close = () => onAsk(undefined);
  const button = 'rounded border px-3 py-1';
  const primary = 'rounded bg-blue-700 px-3 py-1 text-white';
  const waiting = order.status === 'AWAITING_DISPATCH';
  const dispatched =
    order.status === 'DISPATCHED' || order.status === 'PARTIALLY_DISPATCHED';

  if (asked === 'send') return <Submission order={order} onClose={close} />;
  if (asked === 'annul') return <Annulment order={order} onClose={close} />;
  if (asked === 'dispatch')
    return <DispatchOrder order={order} onClose={close} />;
  if (asked === 'reject') return <RejectOrder order={order} onClose={close} />;
  if (asked === 'receive')
    return <ReceiveOrder order={order} onClose={close} />;
  if (!OPEN.includes(order.status)) return null;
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
            onClick={() => onAsk('send')}
            className={primary}
          >
            Enviar solicitud
          </button>
        </>
      )}
      {waiting && canSupplyOrders(role) && (
        <>
          <button
            type="button"
            onClick={() => onAsk('dispatch')}
            className={primary}
          >
            Despachar pedido
          </button>
          <button
            type="button"
            onClick={() => onAsk('reject')}
            className={button}
          >
            Rechazar solicitud
          </button>
        </>
      )}
      {dispatched && (
        <button
          type="button"
          onClick={() => onAsk('receive')}
          className={primary}
        >
          Recepcionar pedido
        </button>
      )}
      {(order.status === 'NEW' || waiting) && (
        <button type="button" onClick={() => onAsk('annul')} className={button}>
          Anular pedido
        </button>
      )}
    </div>
  );
}

function Submission({
  order,
  onClose,
}: Readonly<{ order: Order; onClose: () => void }>) {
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
          onClick={() => submit.mutate({ version }, { onSuccess: onClose })}
          className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
        >
          {submit.isPending ? 'Enviando…' : 'Confirmar envío'}
        </button>
        <button
          type="button"
          disabled={submit.isPending}
          onClick={onClose}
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
  onClose,
}: Readonly<{ order: Order; onClose: () => void }>) {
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
      annul.mutate(
        { version, reason, ...(text ? { note: text } : {}) },
        { onSuccess: onClose },
      );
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
          onClick={onClose}
          className="rounded border px-3 py-2 disabled:opacity-60"
        >
          No anular
        </button>
      </div>
    </form>
  );
}
