'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import {
  articleLabel,
  STOCK_PATH,
  articleKindLabel,
  calendarDate,
  filterStock,
  lotStatus,
  stockAlert,
  type StockEntry,
} from '@/lib/pharmacy';
import { historyHref } from '@/lib/article-history';
import { queryKeys } from '@/lib/query-keys';
import { DepletedAlert } from './depleted-alert';
import { LoadError } from './load-error';

export function StockView() {
  const [search, setSearch] = useState('');
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const stock = useQuery({
    queryKey: queryKeys.pharmacy.stock(),
    queryFn: () => getApiClient().get<StockEntry[]>(STOCK_PATH),
  });
  const found = stock.data && filterStock(stock.data, search);
  const entries = onlyAlerts ? found?.filter(stockAlert) : found;

  return (
    <>
      <DepletedAlert />
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Stock por artículo</h2>
        <div className="filters">
          <label className="flex w-full max-w-sm flex-col gap-1">
            Buscar por nombre o código
            <input
              name="stockSearch"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="rounded border px-3 py-2"
            />
          </label>
          <label className="flex items-center gap-2 py-2">
            <input
              type="checkbox"
              name="stockAlertsOnly"
              checked={onlyAlerts}
              onChange={(event) => setOnlyAlerts(event.target.checked)}
            />
            Solo críticos o bajo el mínimo
          </label>
        </div>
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
  const alert = stockAlert(entry);
  const levels = [
    ['Mínimo', article.minimumStock],
    ['Crítico', article.criticalStock],
  ]
    .filter(([, level]) => level !== null)
    .map(([name, level]) => `${name}: ${level}`)
    .join(' · ');
  return (
    <li className="card flex flex-col gap-2">
      <h3 className="font-semibold">{articleLabel(article)}</h3>
      <p className="text-sm">
        {article.code} · {articleKindLabel(article.kind)}
        {!article.isActive && ' · Inactivo'}
      </p>
      <p>
        Disponible: {available} · Reservado: {reserved} · Entregable: {eligible}{' '}
        · Total: {total}
      </p>
      {levels && <p className="text-sm">{levels}</p>}
      <a
        href={historyHref(article.id)}
        aria-label={`Ver el historial de ${articleLabel(article)}`}
        className="link self-start text-sm"
      >
        Ver historial
      </a>
      {alert && <p className="font-semibold text-red-700">{alert}</p>}
      {batches.length === 0 ? (
        <p>Sin stock.</p>
      ) : (
        <div className="table-box">
          <table className="data-table">
            <caption className="sr-only">
              Lotes de {articleLabel(article)}
            </caption>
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
