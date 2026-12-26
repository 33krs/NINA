'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { getApiClient } from '@/lib/api';
import {
  MOVEMENT_TYPES,
  annulmentFailureMessage,
  annulmentPath,
  movementDestination,
  movementPath,
  reasonsOf,
  type Movement,
} from '@/lib/movements';
import { formatDateTime } from '@/lib/patient-record';
import { calendarDate, canManageCatalog, optionLabel } from '@/lib/pharmacy';
import { movementDocument } from '@/lib/printing';
import { queryKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/stores/auth-store';
import { PrintButton } from '../print-button';
import { LoadError } from './load-error';
import { MovementLinesTable } from './movement-lines-table';
import { refreshMovedStock } from './refresh-moved-stock';

/** One movement as it was recorded; it is never edited, only annulled. */
export function MovementDetail({
  id,
  onClose,
}: Readonly<{ id: string; onClose: () => void }>) {
  const role = useAuthStore((state) => state.account?.role);
  const movement = useQuery({
    queryKey: queryKeys.pharmacy.movements.detail(id),
    queryFn: () => getApiClient().get<Movement>(movementPath(id)),
  });
  const data = movement.data;

  return (
    <section
      aria-label="Detalle del movimiento"
      className="flex flex-col gap-2 rounded border p-3"
    >
      {movement.isError && (
        <LoadError
          message="No se pudo cargar el movimiento."
          onRetry={() => void movement.refetch()}
        />
      )}
      {movement.isPending && <p>Cargando…</p>}
      {data && (
        <>
          <h3 className="font-medium">
            Movimiento N.º {data.number} · {formatDateTime(data.createdAt)}
          </h3>
          <p>
            Tipo: {optionLabel(MOVEMENT_TYPES, data.type)}
            {data.reason &&
              ` · Motivo: ${optionLabel(reasonsOf(data.type), data.reason)}`}
          </p>
          <p>
            Origen: {data.origin.name} · Destino: {movementDestination(data)}
          </p>
          {data.note && <p>Observación: {data.note}</p>}
          <MovementLinesTable
            lines={data.lines.map((line) => ({
              key: line.id,
              article: line.medication.name,
              lotNumber: line.lotNumber,
              expiration: calendarDate(line.expirationDate),
              quantity: line.quantity,
            }))}
          />
          <PrintButton
            label="Imprimir movimiento"
            documents={() => [movementDocument(data)]}
          />
          {data.annulment ? (
            <p role="status" className="font-semibold text-red-700">
              Anulado el {formatDateTime(data.annulment.createdAt)}. Motivo:{' '}
              {data.annulment.reason}
            </p>
          ) : (
            canManageCatalog(role) && <Annulment key={data.id} id={data.id} />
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

/** Asks why, then annuls; the API decides whether the units can come back. */
function Annulment({ id }: Readonly<{ id: string }>) {
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [invalid, setInvalid] = useState('');
  const annul = useMutation({
    mutationFn: (text: string) =>
      getApiClient().post<Movement>(annulmentPath(id), { reason: text }),
    onSettled: () => refreshMovedStock(queryClient),
  });

  if (!asking)
    return (
      <button
        type="button"
        onClick={() => setAsking(true)}
        className="self-start rounded border px-3 py-1"
      >
        Anular movimiento
      </button>
    );
  const confirm = (event: FormEvent) => {
    event.preventDefault();
    const text = reason.trim();
    setInvalid(text ? '' : 'Escribe el motivo de la anulación.');
    if (text) annul.mutate(text);
  };
  return (
    <form
      noValidate
      aria-label="Anular movimiento"
      onSubmit={confirm}
      className="flex flex-col gap-2"
    >
      <p>
        Las unidades vuelven a los lotes de origen. La anulación no se puede
        deshacer.
      </p>
      <label className="flex flex-col gap-1">
        Motivo de la anulación
        <input
          name="annulmentReason"
          value={reason}
          maxLength={500}
          readOnly={annul.isPending}
          onChange={(event) => {
            setInvalid('');
            annul.reset();
            setReason(event.target.value);
          }}
          className="rounded border px-2 py-1"
        />
      </label>
      {(invalid || annul.isError) && (
        <p role="alert" className="text-red-700">
          {invalid || annulmentFailureMessage(annul.error)}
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
          onClick={() => setAsking(false)}
          className="rounded border px-3 py-2 disabled:opacity-60"
        >
          No anular
        </button>
      </div>
    </form>
  );
}
