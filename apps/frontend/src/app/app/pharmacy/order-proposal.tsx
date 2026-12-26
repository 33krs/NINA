'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import { proposedLines, type OrderLineDraft } from '@/lib/orders';
import { STOCK_PATH, type ArticleKind, type StockEntry } from '@/lib/pharmacy';
import { queryKeys } from '@/lib/query-keys';
import { LoadError } from './load-error';

interface Edit {
  skipped?: boolean;
  quantity?: string;
}

/** RAYEN's "Pedido preliminar": what is under its minimum, to pick from. */
export function OrderProposal({
  kind,
  onAdd,
  onClose,
}: Readonly<{
  kind: ArticleKind;
  onAdd: (lines: OrderLineDraft[]) => void;
  onClose: () => void;
}>) {
  const stock = useQuery({
    queryKey: queryKeys.pharmacy.stock(),
    queryFn: () => getApiClient().get<StockEntry[]>(STOCK_PATH),
    refetchOnMount: 'always',
  });
  // Only what the user changed: the rest follows the stock as it is read.
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const edit = (id: string, part: Edit) =>
    setEdits((current) => ({ ...current, [id]: { ...current[id], ...part } }));
  const rows = stock.data && proposedLines(stock.data, kind);
  const chosen = (rows ?? [])
    .filter((row) => !edits[row.medicationId]?.skipped)
    .map((row) => ({
      medicationId: row.medicationId,
      quantity: edits[row.medicationId]?.quantity ?? String(row.need),
    }));

  return (
    <section
      aria-label="Pedido preliminar"
      className="flex flex-col gap-2 rounded border p-3"
      // This sits inside the order form: Enter in one of its fields would save
      // the order without what is still being picked.
      onKeyDown={(event) => {
        if (
          event.key === 'Enter' &&
          event.target instanceof globalThis.HTMLInputElement
        )
          event.preventDefault();
      }}
    >
      <h4 className="font-medium">Pedido preliminar</h4>
      {stock.isError && (
        <LoadError
          message="No se pudo cargar el stock."
          onRetry={() => void stock.refetch()}
        />
      )}
      {stock.isFetching && <p>Cargando…</p>}
      {rows?.length === 0 && <p>No hay artículos bajo su stock mínimo.</p>}
      {!!rows?.length && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Artículos bajo el mínimo</caption>
            <thead>
              <tr>
                <th scope="col">Pedir</th>
                <th scope="col">Artículo</th>
                <th scope="col">Stock mínimo</th>
                <th scope="col">Stock crítico</th>
                <th scope="col">Stock disponible</th>
                <th scope="col">Necesidad</th>
                <th scope="col">Cantidad a solicitar</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.medicationId} className="border-t">
                  <td>
                    <input
                      type="checkbox"
                      name={`proposed-${row.medicationId}`}
                      aria-label={`Pedir ${row.name}`}
                      checked={!edits[row.medicationId]?.skipped}
                      onChange={(event) =>
                        edit(row.medicationId, {
                          skipped: !event.target.checked,
                        })
                      }
                    />
                  </td>
                  <td>{row.name}</td>
                  <td>{row.minimumStock}</td>
                  <td>{row.criticalStock ?? '—'}</td>
                  <td>{row.available}</td>
                  <td>{row.need}</td>
                  <td>
                    <input
                      name={`proposedQuantity-${row.medicationId}`}
                      aria-label={`Cantidad a solicitar de ${row.name}`}
                      inputMode="numeric"
                      value={
                        edits[row.medicationId]?.quantity ?? String(row.need)
                      }
                      onChange={(event) =>
                        edit(row.medicationId, {
                          quantity: event.target.value,
                        })
                      }
                      className="w-28 rounded border px-2 py-1"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex gap-2">
        {chosen.length > 0 && !stock.isFetching && (
          <button
            type="button"
            onClick={() => onAdd(chosen)}
            className="rounded bg-blue-700 px-3 py-1 text-white"
          >
            Añadir al pedido
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className="rounded border px-3 py-1"
        >
          Cerrar el preliminar
        </button>
      </div>
    </section>
  );
}
