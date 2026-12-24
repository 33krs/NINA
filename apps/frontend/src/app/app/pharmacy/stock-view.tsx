'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import {
  STOCK_PATH,
  articleKindLabel,
  calendarDate,
  filterStock,
  lotStatus,
  type StockEntry,
} from '@/lib/pharmacy';
import { queryKeys } from '@/lib/query-keys';
import { DepletedAlert } from './depleted-alert';
import { LoadError } from './load-error';

export function StockView() {
  const [search, setSearch] = useState('');
  const stock = useQuery({
    queryKey: queryKeys.pharmacy.stock(),
    queryFn: () => getApiClient().get<StockEntry[]>(STOCK_PATH),
  });
  const entries = stock.data && filterStock(stock.data, search);

  return (
    <>
      <DepletedAlert />
      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">Stock por artículo</h2>
        <label className="flex max-w-sm flex-col gap-1">
          Buscar por nombre o código
          <input
            name="stockSearch"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="rounded border px-2 py-1"
          />
        </label>
        {stock.isError && (
          <LoadError
            message="No se pudo cargar el stock."
            onRetry={() => void stock.refetch()}
          />
        )}
        {stock.isPending && <p>Cargando…</p>}
        {entries?.length === 0 && <p>Sin resultados.</p>}
        <ul className="flex flex-col gap-4">
          {entries?.map((entry) => (
            <StockItem key={entry.article.id} entry={entry} />
          ))}
        </ul>
      </section>
    </>
  );
}

function StockItem({ entry }: Readonly<{ entry: StockEntry }>) {
  const { article, available, reserved, eligible, total, batches } = entry;
  return (
    <li className="flex flex-col gap-2 rounded border p-3">
      <h3 className="font-semibold">{article.name}</h3>
      <p className="text-sm">
        {article.code} · {articleKindLabel(article.kind)}
        {!article.isActive && ' · Inactivo'}
      </p>
      <p>
        Disponible: {available} · Reservado: {reserved} · Entregable: {eligible}{' '}
        · Total: {total}
      </p>
      {batches.length === 0 ? (
        <p>Sin stock.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Lotes de {article.name}</caption>
            <thead>
              <tr>
                <th scope="col">Bodega</th>
                <th scope="col">Lote</th>
                <th scope="col">Vencimiento</th>
                <th scope="col">Unidades</th>
                <th scope="col">Estado</th>
              </tr>
            </thead>
            <tbody>
              {batches.map((lot) => (
                <tr key={lot.id} className="border-t">
                  <td>{lot.warehouse.name}</td>
                  <td>{lot.lotNumber}</td>
                  <td>{calendarDate(lot.expirationDate)}</td>
                  <td>{lot.stock}</td>
                  <td>{lotStatus(lot)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </li>
  );
}
