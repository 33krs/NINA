'use client';

import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import {
  articleIdFromSearch,
  emptyHistoryFilters,
  historyDetail,
  historyPath,
  historyTable,
  historyUnits,
  type HistoryFilters,
  type HistoryLine,
} from '@/lib/article-history';
import { allPages } from '@/lib/csv';
import { dispatchHref } from '@/lib/dispatch';
import { ignoredDates } from '@/lib/movements';
import { formatDateTime } from '@/lib/patient-record';
import { pageSummary } from '@/lib/patients';
import {
  ARTICLES_PATH,
  WAREHOUSES_PATH,
  calendarDate,
  type Article,
  type Warehouse,
} from '@/lib/pharmacy';
import { queryKeys } from '@/lib/query-keys';
import { Pager } from '../patients/pager';
import { useKeptPage } from '../patients/use-kept-page';
import { ExportButton } from '../export-button';
import { FilterSelect } from './filter-select';
import { LoadError } from './load-error';

/** The "Bincard" of one article: what entered and left it, with its balance. */
export function HistoryView() {
  const asked = articleIdFromSearch(useSearchParams().get('article'));
  const [articleId, setArticleId] = useState(asked ?? '');
  const [filters, setFilters] = useState(emptyHistoryFilters);
  const [page, setPage] = useState(1);
  const articles = useQuery({
    queryKey: queryKeys.pharmacy.articles(),
    queryFn: () => getApiClient().get<Article[]>(ARTICLES_PATH),
  });
  const path = historyPath(articleId, filters, page);
  const history = useQuery({
    queryKey: queryKeys.pharmacy.history(path),
    queryFn: () => getApiClient().getPage<HistoryLine>(path),
    enabled: articleId !== '',
  });
  // Lines of one search never show under another.
  const shown = useKeptPage(
    history.data,
    false,
    historyPath(articleId, filters, 1),
  );

  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-semibold">Historial de artículos</h2>
      {articles.isError && (
        <LoadError
          message="No se pudo cargar el catálogo."
          onRetry={() => void articles.refetch()}
        />
      )}
      <div className="flex flex-wrap items-end gap-3">
        <FilterSelect
          label="Artículo"
          name="historyArticle"
          value={articleId}
          all="Elige un artículo"
          options={(articles.data ?? []).map(
            ({ id, code, name, isActive }) =>
              [
                id,
                `${name} (${code})${isActive ? '' : ' · Inactivo'}`,
              ] as const,
          )}
          onChange={(id) => {
            setArticleId(id);
            setPage(1);
          }}
        />
      </div>
      <Filters
        filters={filters}
        onChange={(next) => {
          setFilters(next);
          setPage(1);
        }}
      />
      {articleId === '' ? (
        <p>Elige un artículo para ver su historial.</p>
      ) : (
        <>
          {history.isError && (
            <LoadError
              message="No se pudo cargar el historial."
              onRetry={() => void history.refetch()}
            />
          )}
          {!shown && history.isPending && <p>Cargando…</p>}
          {shown && !!shown.items.length && (
            <ExportButton
              name={`historial-${
                articles.data?.find(({ id }) => id === articleId)?.code ??
                'articulo'
              }`}
              table={async () =>
                historyTable(
                  await allPages((asked) =>
                    getApiClient().getPage<HistoryLine>(
                      historyPath(articleId, filters, asked),
                    ),
                  ),
                )
              }
            />
          )}
          {shown && <HistoryTable lines={shown.items} />}
          {shown && (
            <Pager
              summary={pageSummary(shown.meta, shown.items.length)}
              onPage={setPage}
            />
          )}
        </>
      )}
    </section>
  );
}

function Filters({
  filters,
  onChange,
}: Readonly<{
  filters: HistoryFilters;
  onChange: (filters: HistoryFilters) => void;
}>) {
  const warehouses = useQuery({
    queryKey: queryKeys.pharmacy.warehouses(),
    queryFn: () => getApiClient().get<Warehouse[]>(WAREHOUSES_PATH),
  });
  const set = (part: Partial<HistoryFilters>) =>
    onChange({ ...filters, ...part });
  const field = 'rounded border px-2 py-1';
  const ignored = ignoredDates(filters);

  return (
    <fieldset className="flex flex-wrap items-end gap-3">
      <legend className="font-medium">Filtros</legend>
      <FilterSelect
        label="Bodega"
        name="historyWarehouse"
        value={filters.warehouseId}
        all="Todas"
        options={(warehouses.data ?? []).map(
          ({ id, name }) => [id, name] as const,
        )}
        onChange={(warehouseId) => set({ warehouseId })}
      />
      <label className="flex flex-col gap-1">
        Lote (completo)
        <input
          name="historyLot"
          value={filters.lotNumber}
          maxLength={40}
          onChange={(event) => set({ lotNumber: event.target.value })}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1">
        Desde
        <input
          type="date"
          name="historyFrom"
          value={filters.from}
          onChange={(event) => set({ from: event.target.value })}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1">
        Hasta
        <input
          type="date"
          name="historyTo"
          value={filters.to}
          onChange={(event) => set({ to: event.target.value })}
          className={field}
        />
      </label>
      {ignored.length > 0 && (
        <p role="alert" className="w-full text-red-700">
          {ignored.join(' y ')}: la fecha no se está usando para filtrar.
          Escribe un año entre 1000 y 2999.
        </p>
      )}
    </fieldset>
  );
}

function HistoryTable({ lines }: Readonly<{ lines: readonly HistoryLine[] }>) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Historial del artículo</caption>
        <thead>
          <tr>
            <th scope="col">Fecha</th>
            <th scope="col">Detalle</th>
            <th scope="col">Bodega</th>
            <th scope="col">Lote</th>
            <th scope="col">Vencimiento</th>
            <th scope="col">Entrada</th>
            <th scope="col">Salida</th>
            <th scope="col">Saldo</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => {
            const [entry, exit] = historyUnits(line);
            return (
              <tr key={line.id} className="border-t">
                <td>{line.at ? formatDateTime(line.at) : '—'}</td>
                <td>
                  {line.kind === 'DISPATCH' && line.reference ? (
                    <a
                      href={dispatchHref(line.reference.id)}
                      className="underline"
                    >
                      {historyDetail(line)}
                    </a>
                  ) : (
                    historyDetail(line)
                  )}
                </td>
                <td>{line.warehouse?.name ?? '—'}</td>
                <td>{line.lotNumber ?? '—'}</td>
                <td>
                  {line.expirationDate
                    ? calendarDate(line.expirationDate)
                    : '—'}
                </td>
                <td>{entry}</td>
                <td>{exit}</td>
                <td>{line.balance}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
