'use client';

import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { getApiClient } from '@/lib/api';
import {
  MOVEMENT_TYPES,
  emptyMovementFilters,
  ignoredDates,
  movementDestination,
  movementsPath,
  type MovementFilters,
  type MovementSummary,
  type MovementType,
} from '@/lib/movements';
import { formatDateTime } from '@/lib/patient-record';
import { pageSummary } from '@/lib/patients';
import {
  ARTICLES_PATH,
  WAREHOUSES_PATH,
  optionLabel,
  type Article,
  type Warehouse,
} from '@/lib/pharmacy';
import { queryKeys } from '@/lib/query-keys';
import { Pager } from '../patients/pager';
import { useKeptPage } from '../patients/use-kept-page';
import { ExpiryAlert } from './expiry-alert';
import { LoadError } from './load-error';
import { MovementDetail } from './movement-detail';
import { MovementForm, type Reviewed } from './movement-form';

export function MovementsView() {
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState(emptyMovementFilters);
  const [openId, setOpenId] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [registered, setRegistered] = useState<number>();
  // Events sent and not confirmed; kept while the form is closed.
  const sent = useRef(new Map<string, string>());
  // Sent and not known to be recorded; asked about before another movement.
  const [pending, setPending] = useState<Reviewed>();
  const path = movementsPath(filters, page);
  const movements = useQuery({
    queryKey: queryKeys.pharmacy.movements.list(path),
    queryFn: () => getApiClient().getPage<MovementSummary>(path),
  });
  // Rows of one search never show under another; a page of the same search
  // stays while the next one loads.
  const shown = useKeptPage(movements.data, false, movementsPath(filters, 1));
  const filtered = Object.values(filters).some(Boolean);
  const search = (next: MovementFilters) => {
    setFilters(next);
    setPage(1);
    setOpenId(undefined);
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-semibold">Movimientos de artículos</h2>
      <ExpiryAlert />
      {registered !== undefined && (
        <p role="status">Movimiento N.º {registered} registrado.</p>
      )}
      {creating ? (
        <MovementForm
          sent={sent}
          pending={pending}
          onPending={setPending}
          onClose={() => setCreating(false)}
          onRegistered={(number) => {
            setCreating(false);
            setRegistered(number);
            search(emptyMovementFilters());
          }}
        />
      ) : (
        <>
          {pending && (
            <p role="alert" className="text-red-700">
              Hay un movimiento enviado sin confirmar si quedó registrado.
            </p>
          )}
          <button
            type="button"
            onClick={() => {
              setRegistered(undefined);
              setCreating(true);
            }}
            className="self-start rounded bg-blue-700 px-3 py-2 text-white"
          >
            {pending
              ? 'Revisar el movimiento sin confirmar'
              : 'Nuevo movimiento'}
          </button>
        </>
      )}
      <Filters filters={filters} onChange={search} />
      {movements.isError && (
        <LoadError
          message="No se pudieron cargar los movimientos."
          onRetry={() => void movements.refetch()}
        />
      )}
      {!shown && movements.isPending && <p>Cargando…</p>}
      {shown?.items.length === 0 && (
        <p>
          {filtered
            ? 'No hay movimientos con esos filtros.'
            : 'Todavía no hay movimientos.'}
        </p>
      )}
      {!!shown?.items.length && (
        <MovementsTable movements={shown.items} onOpen={setOpenId} />
      )}
      {shown && (
        <Pager
          summary={pageSummary(shown.meta, shown.items.length)}
          onPage={setPage}
        />
      )}
      {openId && (
        <MovementDetail
          key={openId}
          id={openId}
          onClose={() => setOpenId(undefined)}
        />
      )}
    </section>
  );
}

function MovementsTable({
  movements,
  onOpen,
}: Readonly<{
  movements: readonly MovementSummary[];
  onOpen: (id: string) => void;
}>) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Movimientos registrados</caption>
        <thead>
          <tr>
            <th scope="col">N.º</th>
            <th scope="col">Fecha</th>
            <th scope="col">Tipo</th>
            <th scope="col">Origen</th>
            <th scope="col">Destino</th>
            <th scope="col">Lotes</th>
            <th scope="col">Unidades</th>
            <th scope="col">Estado</th>
            <th scope="col">
              <span className="sr-only">Acciones</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {movements.map((movement) => (
            <tr key={movement.id} className="border-t">
              <td>{movement.number}</td>
              <td>{formatDateTime(movement.createdAt)}</td>
              <td>{optionLabel(MOVEMENT_TYPES, movement.type)}</td>
              <td>{movement.origin.name}</td>
              <td>{movementDestination(movement)}</td>
              <td>{movement.lineCount}</td>
              <td>{movement.totalQuantity}</td>
              <td>{movement.annulledAt ? 'Anulado' : 'Vigente'}</td>
              <td>
                <button
                  type="button"
                  aria-label={`Ver el movimiento ${movement.number}`}
                  onClick={() => onOpen(movement.id)}
                  className="rounded border px-3 py-1"
                >
                  Ver
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The filters of RAYEN's search that this simulation has data for. */
function Filters({
  filters,
  onChange,
}: Readonly<{
  filters: MovementFilters;
  onChange: (filters: MovementFilters) => void;
}>) {
  const warehouses = useQuery({
    queryKey: queryKeys.pharmacy.warehouses(),
    queryFn: () => getApiClient().get<Warehouse[]>(WAREHOUSES_PATH),
  });
  const articles = useQuery({
    queryKey: queryKeys.pharmacy.articles(),
    queryFn: () => getApiClient().get<Article[]>(ARTICLES_PATH),
  });
  const set = (part: Partial<MovementFilters>) =>
    onChange({ ...filters, ...part });
  const field = 'rounded border px-2 py-1';
  const choice = (
    label: string,
    name: string,
    value: string,
    all: string,
    options: readonly (readonly [string, string])[],
    pick: (value: string) => void,
  ) => (
    <label className="flex flex-col gap-1">
      {label}
      <select
        name={name}
        value={value}
        onChange={(event) => pick(event.target.value)}
        className={field}
      >
        <option value="">{all}</option>
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
  const ignored = ignoredDates(filters);
  const places = (warehouses.data ?? []).map(
    ({ id, name }) => [id, name] as const,
  );

  return (
    <fieldset className="flex flex-wrap items-end gap-3">
      <legend className="font-medium">Filtros</legend>
      {choice(
        'Tipo',
        'filterType',
        filters.type,
        'Todos',
        MOVEMENT_TYPES,
        (type) => set({ type: type as MovementType | '' }),
      )}
      {choice(
        'Bodega de origen',
        'filterOrigin',
        filters.originWarehouseId,
        'Todas',
        places,
        (originWarehouseId) => set({ originWarehouseId }),
      )}
      {choice(
        'Bodega de destino',
        'filterDestination',
        filters.destinationWarehouseId,
        'Todas',
        places,
        (destinationWarehouseId) => set({ destinationWarehouseId }),
      )}
      {choice(
        'Artículo',
        'filterArticle',
        filters.medicationId,
        'Todos',
        (articles.data ?? []).map(({ id, name }) => [id, name] as const),
        (medicationId) => set({ medicationId }),
      )}
      <label className="flex flex-col gap-1">
        Desde
        <input
          type="date"
          name="filterFrom"
          value={filters.from}
          onChange={(event) => set({ from: event.target.value })}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1">
        Hasta
        <input
          type="date"
          name="filterTo"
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
