'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type RefObject } from 'react';
import { getApiClient } from '@/lib/api';
import {
  MAX_MOVEMENT_LINES,
  MOVEMENTS_PATH,
  MOVEMENT_TYPES,
  UNCONFIRMED_MOVEMENT,
  destinationOf,
  emptyMovementDraft,
  emptyMovementLine,
  loweredQuantity,
  movementFailureMessage,
  movementInput,
  offeredLots,
  reasonsOf,
  submissionOutcome,
  withType,
  type Movement,
  type MovementDraft,
  type MovementInput,
  type MovementLineDraft,
  type MovementReason,
  type MovementType,
  type OfferedLot,
} from '@/lib/movements';
import {
  STOCK_PATH,
  WAREHOUSES_PATH,
  calendarDate,
  forgetSubmissionEvent,
  optionLabel,
  submissionEventId,
  type StockEntry,
  type Warehouse,
} from '@/lib/pharmacy';
import { queryKeys } from '@/lib/query-keys';
import { LoadError } from './load-error';
import { MovementLinesTable } from './movement-lines-table';
import { refreshMovedStock } from './refresh-moved-stock';

/** What is confirmed, as it read when it was reviewed. */
export interface Reviewed {
  input: MovementInput;
  origin: string;
  destination: string;
  lines: Parameters<typeof MovementLinesTable>[0]['lines'];
}

const field = 'rounded border px-2 py-1';

/**
 * General data, then the lots, then a confirmation, as RAYEN does. A movement
 * sent and not known to be recorded can only be sent again as it was, or
 * discarded: typed anew, with fewer units left, it would be a second one.
 */
export function MovementForm({
  sent,
  pending,
  onPending,
  onClose,
  onRegistered,
}: Readonly<{
  sent: RefObject<Map<string, string>>;
  pending: Reviewed | undefined;
  onPending: (pending: Reviewed | undefined) => void;
  onClose: () => void;
  onRegistered: (number: number) => void;
}>) {
  const queryClient = useQueryClient();
  const warehouses = useQuery({
    queryKey: queryKeys.pharmacy.warehouses(),
    queryFn: () => getApiClient().get<Warehouse[]>(WAREHOUSES_PATH),
  });
  const stock = useQuery({
    queryKey: queryKeys.pharmacy.stock(),
    queryFn: () => getApiClient().get<StockEntry[]>(STOCK_PATH),
  });
  const [draft, setDraft] = useState<MovementDraft>(emptyMovementDraft);
  const [reviewed, setReviewed] = useState(pending);
  const [invalid, setInvalid] = useState('');
  const save = useMutation({
    mutationFn: ({
      sending,
      eventId,
    }: {
      sending: Reviewed;
      eventId: string;
    }) =>
      getApiClient().post<Movement>(MOVEMENTS_PATH, {
        ...sending.input,
        eventId,
      }),
    onSettled: () => refreshMovedStock(queryClient),
    onSuccess: (movement, { sending }) => {
      forgetSubmissionEvent(sent.current, sending.input);
      onPending(undefined);
      onRegistered(movement.number);
    },
    onError: (error, { sending }) => {
      const outcome = submissionOutcome(error);
      if (outcome === 'unconfirmed') onPending(sending);
      if (outcome === 'refused') onPending(undefined);
    },
  });

  if (reviewed) {
    const { input } = reviewed;
    const unconfirmed = pending !== undefined;
    const discard = () => {
      forgetSubmissionEvent(sent.current, input);
      onPending(undefined);
      setReviewed(undefined);
      save.reset();
    };
    return (
      <section
        aria-label="Confirmar movimiento"
        className="flex flex-col gap-2 rounded border p-3"
      >
        <h3 className="font-medium">Revisa antes de confirmar</h3>
        <p>
          Tipo: {optionLabel(MOVEMENT_TYPES, input.type)}
          {input.reason &&
            ` · Motivo: ${optionLabel(reasonsOf(input.type), input.reason)}`}
        </p>
        <p>
          Origen: {reviewed.origin} · Destino: {reviewed.destination}
        </p>
        {input.note && <p>Observación: {input.note}</p>}
        <MovementLinesTable lines={reviewed.lines} />
        <p>
          Un movimiento no se puede editar. Si hay un error, un administrador o
          instructor puede anularlo.
        </p>
        {(unconfirmed || save.isError) && (
          <p role="alert" className="text-red-700">
            {unconfirmed
              ? `${UNCONFIRMED_MOVEMENT} Si prefieres descartarlo, revisa antes en la lista si quedó registrado.`
              : movementFailureMessage(save.error)}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={save.isPending}
            onClick={() =>
              save.mutate({
                sending: reviewed,
                eventId: submissionEventId(sent.current, input, () =>
                  globalThis.crypto.randomUUID(),
                ),
              })
            }
            className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
          >
            {save.isPending ? 'Registrando…' : 'Confirmar movimiento'}
          </button>
          {unconfirmed ? (
            <>
              <button
                type="button"
                disabled={save.isPending}
                onClick={onClose}
                className="rounded border px-3 py-2 disabled:opacity-60"
              >
                Cerrar
              </button>
              <button
                type="button"
                disabled={save.isPending}
                onClick={discard}
                className="rounded border px-3 py-2 disabled:opacity-60"
              >
                Descartar este envío
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={save.isPending}
              onClick={() => setReviewed(undefined)}
              className="rounded border px-3 py-2 disabled:opacity-60"
            >
              Volver a editar
            </button>
          )}
        </div>
      </section>
    );
  }

  if (
    (warehouses.isError && !warehouses.data) ||
    (stock.isError && !stock.data)
  )
    return (
      <LoadError
        message="No se pudieron cargar las bodegas y el stock."
        onRetry={() => {
          void warehouses.refetch();
          void stock.refetch();
        }}
      />
    );
  if (!warehouses.data || !stock.data) return <p>Cargando…</p>;

  const destination = destinationOf(draft.type);
  const reasons = reasonsOf(draft.type);
  const offered = offeredLots(stock.data, draft.originWarehouseId, draft.type);
  const warehouseName = (id: string) =>
    warehouses.data.find((warehouse) => warehouse.id === id)?.name ?? '';
  const lotOf = (id: string) => offered.find((lot) => lot.batchId === id);
  const destinations = warehouses.data.filter(
    (warehouse) =>
      warehouse.isActive && warehouse.id !== draft.originWarehouseId,
  );

  const change = (part: Partial<MovementDraft>) => {
    setInvalid('');
    setDraft((current) => ({ ...current, ...part }));
  };
  const changeType = (type: MovementType) => {
    const still = offeredLots(stock.data, draft.originWarehouseId, type);
    change({
      ...withType(draft, type),
      // A lot the new type cannot take is asked for again.
      lines: draft.lines.map((line) =>
        still.some((lot) => lot.batchId === line.batchId)
          ? line
          : { ...line, batchId: '' },
      ),
    });
  };
  const changeLine = (index: number, part: Partial<MovementLineDraft>) =>
    change({
      lines: draft.lines.map((line, at) => {
        if (at !== index) return line;
        const next = { ...line, ...part };
        return {
          ...next,
          quantity: loweredQuantity(next.quantity, lotOf(next.batchId)?.stock),
        };
      }),
    });
  const review = (event: FormEvent) => {
    event.preventDefault();
    // A destination deactivated meanwhile shows as not chosen.
    const chosen = destinations.some(
      ({ id }) => id === draft.destinationWarehouseId,
    );
    const result = movementInput(
      chosen ? draft : { ...draft, destinationWarehouseId: '' },
      offered,
    );
    setInvalid(result.ok ? '' : result.error);
    if (!result.ok) return;
    const { input } = result;
    save.reset();
    setReviewed({
      input,
      origin: warehouseName(input.originWarehouseId),
      destination: input.destinationWarehouseId
        ? warehouseName(input.destinationWarehouseId)
        : (input.destinationName ?? '—'),
      lines: input.lines.map(({ batchId, quantity }) => {
        const lot = lotOf(batchId)!;
        return {
          key: batchId,
          article: lot.article,
          lotNumber: lot.lotNumber,
          expiration: calendarDate(lot.expirationDate),
          quantity,
        };
      }),
    });
  };

  return (
    <form
      noValidate
      aria-label="Nuevo movimiento"
      onSubmit={review}
      className="flex flex-col gap-3 rounded border p-3"
    >
      <h3 className="font-medium">Datos generales</h3>
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col gap-1">
          Tipo de movimiento
          <select
            name="movementType"
            value={draft.type}
            onChange={(event) => changeType(event.target.value as MovementType)}
            className={field}
          >
            {MOVEMENT_TYPES.map(([type, label]) => (
              <option key={type} value={type}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {reasons.length > 0 && (
          <label className="flex flex-col gap-1">
            Motivo
            <select
              name="movementReason"
              value={draft.reason}
              onChange={(event) =>
                change({ reason: event.target.value as MovementReason | '' })
              }
              className={field}
            >
              <option value="">Elige un motivo</option>
              {reasons.map(([reason, label]) => (
                <option key={reason} value={reason}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="flex flex-col gap-1">
          Bodega de origen
          <select
            name="originWarehouseId"
            value={draft.originWarehouseId}
            onChange={(event) =>
              change({
                originWarehouseId: event.target.value,
                destinationWarehouseId: '',
                lines: [emptyMovementLine()],
              })
            }
            className={field}
          >
            <option value="">Elige una bodega</option>
            {warehouses.data.map((warehouse) => (
              <option key={warehouse.id} value={warehouse.id}>
                {warehouse.name}
                {!warehouse.isActive && ' (inactiva)'}
              </option>
            ))}
          </select>
        </label>
        {destination === 'warehouse' && (
          <label className="flex flex-col gap-1">
            Bodega de destino
            <select
              name="destinationWarehouseId"
              value={draft.destinationWarehouseId}
              onChange={(event) =>
                change({ destinationWarehouseId: event.target.value })
              }
              className={field}
            >
              <option value="">Elige una bodega</option>
              {destinations.map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>
                  {warehouse.name}
                  {warehouse.storageOnly && ' (solo almacenamiento)'}
                </option>
              ))}
            </select>
          </label>
        )}
        {destination === 'receiver' && (
          <label className="flex flex-col gap-1">
            Quién recibe
            <input
              name="destinationName"
              value={draft.destinationName}
              onChange={(event) =>
                change({ destinationName: event.target.value })
              }
              className={field}
            />
          </label>
        )}
        <label className="flex flex-col gap-1">
          Observación (opcional)
          <input
            name="movementNote"
            value={draft.note}
            onChange={(event) => change({ note: event.target.value })}
            className={field}
          />
        </label>
      </div>

      <h3 className="font-medium">Artículos por lote</h3>
      {!draft.originWarehouseId && (
        <p>Elige la bodega de origen para ver sus lotes.</p>
      )}
      {draft.originWarehouseId && offered.length === 0 && (
        <p>Esa bodega no tiene lotes para este tipo de movimiento.</p>
      )}
      {draft.lines.map((line, index) => (
        <LineFields
          key={index}
          index={index}
          line={line}
          offered={offered}
          onChange={(part) => changeLine(index, part)}
          onRemove={
            draft.lines.length > 1
              ? () =>
                  change({
                    lines: draft.lines.filter((_line, at) => at !== index),
                  })
              : undefined
          }
        />
      ))}
      {draft.lines.length < MAX_MOVEMENT_LINES && (
        <button
          type="button"
          onClick={() =>
            change({ lines: [...draft.lines, emptyMovementLine()] })
          }
          className="self-start rounded border px-3 py-1"
        >
          Agregar lote
        </button>
      )}
      {invalid && (
        <p role="alert" className="text-red-700">
          {invalid}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          className="rounded bg-blue-700 px-3 py-2 text-white"
        >
          Revisar movimiento
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded border px-3 py-2"
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}

/** One lot of the origin warehouse and how many of its units leave. */
function LineFields({
  index,
  line,
  offered,
  onChange,
  onRemove,
}: Readonly<{
  index: number;
  line: MovementLineDraft;
  offered: readonly OfferedLot[];
  onChange: (part: Partial<MovementLineDraft>) => void;
  onRemove?: () => void;
}>) {
  const chosen = offered.find((lot) => lot.batchId === line.batchId);
  return (
    <fieldset className="flex min-w-0 flex-wrap items-end gap-3">
      <legend className="sr-only">Lote {index + 1}</legend>
      <label className="flex max-w-full min-w-0 flex-col gap-1">
        Lote {index + 1}
        <select
          name={`batchId-${index}`}
          value={line.batchId}
          onChange={(event) => onChange({ batchId: event.target.value })}
          className={`${field} max-w-full`}
        >
          <option value="">Elige un lote</option>
          {offered.map((lot) => (
            <option key={lot.batchId} value={lot.batchId}>
              {lot.article} · Lote {lot.lotNumber} · vence{' '}
              {calendarDate(lot.expirationDate)} · {lot.stock} unidades
              {lot.expired && ' · Vencido'}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        Cantidad{chosen && ` (máximo ${chosen.stock})`}
        <input
          name={`movementQuantity-${index}`}
          inputMode="numeric"
          value={line.quantity}
          onChange={(event) => onChange({ quantity: event.target.value })}
          className={`${field} w-32`}
        />
      </label>
      {onRemove && (
        <button
          type="button"
          aria-label={`Quitar el lote ${index + 1}`}
          onClick={onRemove}
          className="rounded border px-3 py-1"
        >
          Quitar
        </button>
      )}
    </fieldset>
  );
}
