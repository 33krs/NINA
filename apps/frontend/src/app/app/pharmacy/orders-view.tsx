'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import { ignoredDates } from '@/lib/movements';
import {
  ORDER_PRIORITIES,
  ORDER_REASONS,
  ORDER_STATUSES,
  emptyOrderFilters,
  ordersPath,
  type Order,
  type OrderFilters,
  type OrderReason,
  type OrderStatus,
  type OrderSummary,
} from '@/lib/orders';
import { formatDateTime } from '@/lib/patient-record';
import { pageSummary } from '@/lib/patients';
import { optionLabel } from '@/lib/pharmacy';
import { queryKeys } from '@/lib/query-keys';
import { Pager } from '../patients/pager';
import { useKeptPage } from '../patients/use-kept-page';
import { FilterSelect } from './filter-select';
import { LoadError } from './load-error';
import { OrderDetail } from './order-detail';
import { OrderForm } from './order-form';

export function OrdersView() {
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState(emptyOrderFilters);
  const [openId, setOpenId] = useState<string>();
  // The order being written: a new one, or a saved one being changed.
  const [writing, setWriting] = useState<{ order?: Order }>();
  const [saved, setSaved] = useState<number>();
  const path = ordersPath(filters, page);
  const orders = useQuery({
    queryKey: queryKeys.pharmacy.orders.list(path),
    queryFn: () => getApiClient().getPage<OrderSummary>(path),
  });
  // Rows of one search never show under another; a page of the same search
  // stays while the next one loads.
  const shown = useKeptPage(orders.data, false, ordersPath(filters, 1));
  const filtered = Object.values(filters).some(Boolean);
  const search = (next: OrderFilters) => {
    setFilters(next);
    setPage(1);
    setOpenId(undefined);
  };
  const write = (order?: Order) => {
    setSaved(undefined);
    setWriting({ order });
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-semibold">Pedidos a Bodega Central</h2>
      {saved !== undefined && <p role="status">Pedido N.º {saved} guardado.</p>}
      {writing ? (
        <OrderForm
          key={writing.order?.id ?? 'new'}
          order={writing.order}
          onClose={() => setWriting(undefined)}
          onSaved={(order) => {
            setWriting(undefined);
            setSaved(order.number);
            search(emptyOrderFilters());
            setOpenId(order.id);
          }}
        />
      ) : (
        <button
          type="button"
          onClick={() => write()}
          className="self-start rounded bg-blue-700 px-3 py-2 text-white"
        >
          Nuevo pedido
        </button>
      )}
      <Filters filters={filters} onChange={search} />
      {orders.isError && (
        <LoadError
          message="No se pudieron cargar los pedidos."
          onRetry={() => void orders.refetch()}
        />
      )}
      {!shown && orders.isPending && <p>Cargando…</p>}
      {shown?.items.length === 0 && (
        <p>
          {filtered
            ? 'No hay pedidos con esos filtros.'
            : 'Todavía no hay pedidos.'}
        </p>
      )}
      {!!shown?.items.length && (
        <OrdersTable orders={shown.items} onOpen={setOpenId} />
      )}
      {shown && (
        <Pager
          summary={pageSummary(shown.meta, shown.items.length)}
          onPage={setPage}
        />
      )}
      {openId && !writing && (
        <OrderDetail
          key={openId}
          id={openId}
          onEdit={write}
          onClose={() => setOpenId(undefined)}
        />
      )}
    </section>
  );
}

function OrdersTable({
  orders,
  onOpen,
}: Readonly<{
  orders: readonly OrderSummary[];
  onOpen: (id: string) => void;
}>) {
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Pedidos registrados</caption>
        <thead>
          <tr>
            <th scope="col">N.º</th>
            <th scope="col">Fecha</th>
            <th scope="col">Razón</th>
            <th scope="col">Prioridad</th>
            <th scope="col">Bodega</th>
            <th scope="col">Artículos</th>
            <th scope="col">Unidades</th>
            <th scope="col">Estado</th>
            <th scope="col">Responsable</th>
            <th scope="col">
              <span className="sr-only">Acciones</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => (
            <tr key={order.id} className="border-t">
              <td>{order.number}</td>
              <td>{formatDateTime(order.createdAt)}</td>
              <td>{optionLabel(ORDER_REASONS, order.reason)}</td>
              <td>{optionLabel(ORDER_PRIORITIES, order.priority)}</td>
              <td>{order.warehouse.name}</td>
              <td>{order.lineCount}</td>
              <td>{order.totalQuantity}</td>
              <td>{optionLabel(ORDER_STATUSES, order.status)}</td>
              <td>{order.createdBy.username}</td>
              <td>
                <button
                  type="button"
                  aria-label={`Ver el pedido ${order.number}`}
                  onClick={() => onOpen(order.id)}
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

function Filters({
  filters,
  onChange,
}: Readonly<{
  filters: OrderFilters;
  onChange: (filters: OrderFilters) => void;
}>) {
  const set = (part: Partial<OrderFilters>) =>
    onChange({ ...filters, ...part });
  const field = 'rounded border px-2 py-1';
  const ignored = ignoredDates(filters);

  return (
    <fieldset className="flex flex-wrap items-end gap-3">
      <legend className="font-medium">Filtros</legend>
      <FilterSelect
        label="Estado"
        name="filterStatus"
        value={filters.status}
        all="Todos"
        options={ORDER_STATUSES}
        onChange={(status) => set({ status: status as OrderStatus | '' })}
      />
      <FilterSelect
        label="Razón"
        name="filterReason"
        value={filters.reason}
        all="Todas"
        options={ORDER_REASONS}
        onChange={(reason) => set({ reason: reason as OrderReason | '' })}
      />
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
