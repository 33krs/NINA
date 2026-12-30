'use client';

import { useState, type FormEvent } from 'react';
import { getApiClient } from '@/lib/api';
import {
  orderFailureMessage,
  orderReceptionPath,
  receiptInput,
  type Order,
  type ReceiptDraft,
  type ReceiptInput,
} from '@/lib/orders';
import {
  articleLabel,
  calendarDate,
  DOCUMENT_TYPES,
  RECEPTION_REASONS,
  type ReceptionReason,
} from '@/lib/pharmacy';
import { queryKeys } from '@/lib/query-keys';
import { Choice } from './choice';
import { FilterSelect } from './filter-select';
import { ReceptionLinesTable } from './reception-lines-table';
import { useOrderChange } from './use-order-change';

/**
 * The reception of a dispatched order: the form comes filled with what was
 * sent, and only its document and reason are chosen.
 */
export function ReceiveOrder({
  order,
  onClose,
}: Readonly<{ order: Order; onClose: () => void }>) {
  const [version] = useState(order.version);
  const [draft, setDraft] = useState<ReceiptDraft>({
    documentType: 'DISPATCH_GUIDE',
    documentNumber: '',
    reason: '',
  });
  const [invalid, setInvalid] = useState('');
  const receive = useOrderChange(
    (body: ReceiptInput & { version: number }) =>
      getApiClient().post<Order>(orderReceptionPath(order.id), body),
    [
      queryKeys.pharmacy.receptions.all,
      queryKeys.pharmacy.stock(),
      queryKeys.medications.depleted(),
    ],
  );
  const change = (part: Partial<ReceiptDraft>) => {
    setInvalid('');
    receive.reset();
    setDraft({ ...draft, ...part });
  };
  const confirm = (event: FormEvent) => {
    event.preventDefault();
    const result = receiptInput(draft);
    setInvalid(result.ok ? '' : result.error);
    if (result.ok)
      receive.mutate({ version, ...result.input }, { onSuccess: onClose });
  };

  return (
    <form
      noValidate
      aria-label="Recepcionar pedido"
      onSubmit={confirm}
      className="flex flex-col gap-2"
    >
      <p>
        Bodega: {order.warehouse.name} · Origen: Bodega Central. Las unidades
        entran al stock y la recepción no se puede deshacer.
      </p>
      <ReceptionLinesTable
        caption="Artículos a recibir"
        lines={order.dispatchLines.map((line) => ({
          key: line.id,
          article: articleLabel(line.medication),
          lotNumber: line.lotNumber,
          expiration: calendarDate(line.expirationDate),
          quantity: line.quantity,
          unitPrice: line.unitPrice,
        }))}
      />
      <fieldset
        disabled={receive.isPending}
        className="flex min-w-0 flex-wrap items-end gap-3"
      >
        <legend className="sr-only">Documento y motivo</legend>
        <Choice
          label="Tipo de documento"
          name="documentType"
          value={draft.documentType}
          options={DOCUMENT_TYPES}
          onChange={(documentType) => change({ documentType })}
        />
        {draft.documentType !== 'NONE' && (
          <label className="flex flex-col gap-1">
            Número de documento
            <input
              name="documentNumber"
              value={draft.documentNumber}
              onChange={(event) =>
                change({ documentNumber: event.target.value })
              }
              className="rounded border px-3 py-2"
            />
          </label>
        )}
        <FilterSelect
          label="Motivo"
          name="reason"
          value={draft.reason}
          all="Elige un motivo"
          options={RECEPTION_REASONS}
          onChange={(reason) =>
            change({ reason: reason as ReceptionReason | '' })
          }
        />
      </fieldset>
      {(invalid || receive.isError) && (
        <p role="alert" className="text-red-700">
          {invalid || orderFailureMessage(receive.error)}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={receive.isPending}
          className="btn-primary"
        >
          {receive.isPending ? 'Recepcionando…' : 'Confirmar recepción'}
        </button>
        <button
          type="button"
          disabled={receive.isPending}
          onClick={onClose}
          className="btn-secondary"
        >
          No recepcionar
        </button>
      </div>
    </form>
  );
}
