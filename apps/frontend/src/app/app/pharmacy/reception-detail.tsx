'use client';

import { useQuery } from '@tanstack/react-query';
import { getApiClient } from '@/lib/api';
import { formatDateTime } from '@/lib/patient-record';
import {
  articleLabel,
  ORIGIN_TYPES,
  RECEPTION_REASONS,
  calendarDate,
  documentText,
  formatPesos,
  optionLabel,
  receptionPath,
  type Reception,
} from '@/lib/pharmacy';
import { receptionDocument } from '@/lib/printing';
import { queryKeys } from '@/lib/query-keys';
import { PrintButton } from '../print-button';
import { LoadError } from './load-error';
import { ReceptionLinesTable } from './reception-lines-table';

/** One reception as it was recorded; it is never edited. */
export function ReceptionDetail({
  id,
  onClose,
}: Readonly<{ id: string; onClose: () => void }>) {
  const reception = useQuery({
    queryKey: queryKeys.pharmacy.receptions.detail(id),
    queryFn: () => getApiClient().get<Reception>(receptionPath(id)),
  });
  const data = reception.data;

  return (
    <section
      aria-label="Detalle de la recepción"
      className="flex flex-col gap-2 rounded border p-3"
    >
      {reception.isError && (
        <LoadError
          message="No se pudo cargar la recepción."
          onRetry={() => void reception.refetch()}
        />
      )}
      {reception.isPending && <p>Cargando…</p>}
      {data && (
        <>
          <h3 className="font-medium">
            Recepción N.º {data.number} · {formatDateTime(data.createdAt)}
          </h3>
          <p>
            Bodega: {data.warehouse.name} · Motivo:{' '}
            {optionLabel(RECEPTION_REASONS, data.reason)}
          </p>
          <p>
            Origen: {optionLabel(ORIGIN_TYPES, data.originType)},{' '}
            {data.originName}
            {data.originRut && ` (${data.originRut})`} ·{' '}
            {documentText(data.documentType, data.documentNumber)}
          </p>
          <ReceptionLinesTable
            lines={data.lines.map((line) => ({
              key: line.id,
              article: articleLabel(line.medication),
              lotNumber: line.lotNumber,
              expiration: calendarDate(line.expirationDate),
              quantity: line.quantity,
              unitPrice: line.unitPrice,
            }))}
          />
          <p className="font-medium">Total: {formatPesos(data.totalPrice)}</p>
          <PrintButton
            label="Imprimir recepción"
            documents={() => [receptionDocument(data)]}
          />
        </>
      )}
      <button
        type="button"
        onClick={onClose}
        className="btn-secondary self-start px-3 py-1"
      >
        Cerrar
      </button>
    </section>
  );
}
