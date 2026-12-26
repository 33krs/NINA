'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import { allPages, type Table } from '@/lib/csv';
import { MOVEMENT_TYPES, type MovementType } from '@/lib/movements';
import {
  STOCK_PATH,
  WAREHOUSES_PATH,
  type StockEntry,
  type Warehouse,
} from '@/lib/pharmacy';
import { queryKeys } from '@/lib/query-keys';
import {
  REPORTS,
  belowStockTable,
  consumptionTable,
  defaultPeriod,
  dispatchedPath,
  dispatchedTable,
  hasPeriod,
  isStockReport,
  movementsReportPath,
  movementsTable,
  pendingPath,
  pendingTable,
  periodProblem,
  reportDocument,
  reportFileName,
  type DispatchedArticle,
  type MovementReportLine,
  type PendingPrescription,
  type Period,
  type ReportId,
} from '@/lib/reports';
import { ExportButton } from '../export-button';
import { PrintButton } from '../print-button';
import { FilterSelect } from './filter-select';
import { LoadError } from './load-error';

/** Reads everything a report is made of. */
async function readReport(
  report: ReportId,
  period: Period,
  type: MovementType | '',
  warehouseId: string,
): Promise<Table> {
  const client = getApiClient();
  const stock = () => client.get<StockEntry[]>(STOCK_PATH);
  const dispatched = () =>
    client.get<DispatchedArticle[]>(dispatchedPath(period));
  const movements = (of: MovementType | '') =>
    client.get<MovementReportLine[]>(movementsReportPath(period, of));
  switch (report) {
    case 'critical':
    case 'minimum':
      return belowStockTable(await stock(), report, warehouseId);
    case 'dispatched':
      return dispatchedTable(await dispatched());
    case 'movements':
      return movementsTable(await movements(type));
    case 'pending':
      return pendingTable(
        await allPages((page) =>
          client.getPage<PendingPrescription>(pendingPath(page)),
        ),
      );
    case 'consumption':
      return consumptionTable(
        ...(await Promise.all([
          stock(),
          dispatched(),
          movements('INTERNAL_UNIT'),
        ])),
      );
  }
}

/** The pharmacy reports: each is shown, exported and printed the same way. */
export function ReportsView() {
  const [report, setReport] = useState<ReportId>('critical');
  const [period, setPeriod] = useState(defaultPeriod);
  const [type, setType] = useState<MovementType | ''>('');
  const [warehouseId, setWarehouseId] = useState('');
  const byWarehouse = isStockReport(report);
  const warehouses = useQuery({
    queryKey: queryKeys.pharmacy.warehouses(),
    queryFn: () => getApiClient().get<Warehouse[]>(WAREHOUSES_PATH),
    enabled: byWarehouse,
  });
  const warehouse = warehouses.data?.find(({ id }) => id === warehouseId)?.name;
  const dated = hasPeriod(report);
  const problem = dated ? periodProblem(period) : '';
  const table = useQuery({
    queryKey: queryKeys.pharmacy.report(
      JSON.stringify([
        report,
        dated && period,
        report === 'movements' && type,
        byWarehouse && warehouseId,
      ]),
    ),
    queryFn: () => readReport(report, period, type, warehouseId),
    enabled: !problem,
    refetchOnMount: 'always',
  });
  const shown = problem ? undefined : table.data;
  const title = REPORTS.find(([id]) => id === report)![1];
  const field = 'rounded border px-2 py-1';

  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-semibold">Informes</h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          Tipo de informe
          <select
            name="reportType"
            value={report}
            onChange={(event) => setReport(event.target.value as ReportId)}
            className={field}
          >
            {REPORTS.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {dated && (
          <>
            <label className="flex flex-col gap-1">
              Desde
              <input
                type="date"
                name="reportFrom"
                value={period.from}
                onChange={(event) =>
                  setPeriod({ ...period, from: event.target.value })
                }
                className={field}
              />
            </label>
            <label className="flex flex-col gap-1">
              Hasta
              <input
                type="date"
                name="reportTo"
                value={period.to}
                onChange={(event) =>
                  setPeriod({ ...period, to: event.target.value })
                }
                className={field}
              />
            </label>
          </>
        )}
        {byWarehouse && (
          <FilterSelect
            label="Bodega"
            name="reportWarehouse"
            value={warehouseId}
            all="Todas"
            options={(warehouses.data ?? []).map(
              ({ id, name }) => [id, name] as const,
            )}
            onChange={setWarehouseId}
          />
        )}
        {report === 'movements' && (
          <FilterSelect
            label="Tipo de movimiento"
            name="reportMovementType"
            value={type}
            all="Todos"
            options={MOVEMENT_TYPES}
            onChange={(next) => setType(next as MovementType | '')}
          />
        )}
      </div>
      {problem && (
        <p role="alert" className="text-red-700">
          {problem}
        </p>
      )}
      {!problem && table.isError && (
        <LoadError
          message="No se pudo cargar el informe."
          onRetry={() => void table.refetch()}
        />
      )}
      {!problem && table.isPending && <p>Cargando…</p>}
      {shown?.rows.length === 0 && <p>No hay nada que informar.</p>}
      {!!shown?.rows.length && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <ExportButton name={reportFileName(report)} table={() => shown} />
            <PrintButton
              label="Imprimir informe"
              documents={() => [
                reportDocument(report, period, type, shown, warehouse),
              ]}
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{title}</caption>
              <thead>
                <tr>
                  {shown.columns.map((column) => (
                    <th key={column} scope="col" className="pr-3">
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.rows.map((row, index) => (
                  <tr key={index} className="border-t align-top">
                    {row.map((cell, at) => (
                      <td key={shown.columns[at]} className="pr-3">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
