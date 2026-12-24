'use client';

import { useQuery } from '@tanstack/react-query';
import { chileDay } from '@/lib/agenda';
import { getApiClient } from '@/lib/api';
import { EXPIRY_ALERT_DAYS, expiringLots, expiryText } from '@/lib/movements';
import { STOCK_PATH, calendarDate, type StockEntry } from '@/lib/pharmacy';
import { queryKeys } from '@/lib/query-keys';
import { LoadError } from './load-error';

/** RAYEN's alert of expired lots and those about to expire. */
export function ExpiryAlert() {
  const stock = useQuery({
    queryKey: queryKeys.pharmacy.stock(),
    queryFn: () => getApiClient().get<StockEntry[]>(STOCK_PATH),
  });
  const lots = stock.data && expiringLots(stock.data, chileDay(new Date()));

  return (
    <section
      aria-label="Alerta de vencimientos"
      className="flex flex-col gap-2 rounded border p-3"
    >
      <h3 className="font-medium">Lotes vencidos y por vencer</h3>
      {stock.isError && (
        <LoadError
          message="No se pudo cargar la alerta de vencimientos."
          onRetry={() => void stock.refetch()}
        />
      )}
      {stock.isPending && <p>Cargando…</p>}
      {lots?.length === 0 && (
        <p>
          No hay lotes vencidos ni que venzan en los próximos{' '}
          {EXPIRY_ALERT_DAYS} días.
        </p>
      )}
      {!!lots?.length && (
        <div className="max-h-64 overflow-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Lotes vencidos y por vencer</caption>
            <thead>
              <tr>
                <th scope="col">Bodega</th>
                <th scope="col">Artículo</th>
                <th scope="col">Lote</th>
                <th scope="col">Vencimiento</th>
                <th scope="col">Unidades</th>
                <th scope="col">Estado</th>
              </tr>
            </thead>
            <tbody>
              {lots.map((lot) => (
                <tr key={lot.batchId} className="border-t">
                  <td>{lot.warehouse}</td>
                  <td>{lot.article}</td>
                  <td>{lot.lotNumber}</td>
                  <td>{calendarDate(lot.expirationDate)}</td>
                  <td>{lot.stock}</td>
                  <td className={lot.days < 0 ? 'text-red-700' : undefined}>
                    {expiryText(lot.days)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
