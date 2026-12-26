'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { getApiClient } from '@/lib/api';
import { formatDateTime } from '@/lib/patient-record';
import { pageSummary } from '@/lib/patients';
import {
  documentText,
  formatPesos,
  receptionsPath,
  type ReceptionSummary,
} from '@/lib/pharmacy';
import { queryKeys } from '@/lib/query-keys';
import { Pager } from '../patients/pager';
import { useKeptPage } from '../patients/use-kept-page';
import { LoadError } from './load-error';
import { ReceptionDetail } from './reception-detail';
import { ReceptionForm } from './reception-form';

export function ReceptionsView() {
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [registered, setRegistered] = useState<number>();
  // Events sent and not confirmed; kept while the form is closed.
  const sent = useRef(new Map<string, string>());
  const receptions = useQuery({
    queryKey: queryKeys.pharmacy.receptions.list(page),
    queryFn: () =>
      getApiClient().getPage<ReceptionSummary>(receptionsPath(page)),
    placeholderData: keepPreviousData,
  });
  const shown = useKeptPage(
    receptions.data,
    receptions.isPlaceholderData,
    'receptions',
  );

  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-semibold">Recepciones de artículos</h2>
      {registered !== undefined && (
        <p role="status">Recepción N.º {registered} registrada.</p>
      )}
      {creating ? (
        <ReceptionForm
          sent={sent}
          onClose={() => setCreating(false)}
          onRegistered={(number) => {
            setCreating(false);
            setRegistered(number);
            setPage(1);
          }}
        />
      ) : (
        <button
          type="button"
          onClick={() => {
            setRegistered(undefined);
            setCreating(true);
          }}
          className="self-start rounded bg-blue-700 px-3 py-2 text-white"
        >
          Nueva recepción
        </button>
      )}
      {receptions.isError && (
        <LoadError
          message="No se pudieron cargar las recepciones."
          onRetry={() => void receptions.refetch()}
        />
      )}
      {!shown && receptions.isPending && <p>Cargando…</p>}
      {shown?.items.length === 0 && <p>Todavía no hay recepciones.</p>}
      {!!shown?.items.length && (
        <div className="relative overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Recepciones registradas</caption>
            <thead>
              <tr>
                <th scope="col">N.º</th>
                <th scope="col">Fecha</th>
                <th scope="col">Bodega</th>
                <th scope="col">Origen</th>
                <th scope="col">Documento</th>
                <th scope="col">Artículos</th>
                <th scope="col">Total</th>
                <th scope="col">
                  <span className="sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.items.map((reception) => (
                <tr key={reception.id} className="border-t">
                  <td>{reception.number}</td>
                  <td>{formatDateTime(reception.createdAt)}</td>
                  <td>{reception.warehouse.name}</td>
                  <td>{reception.originName}</td>
                  <td>
                    {documentText(
                      reception.documentType,
                      reception.documentNumber,
                    )}
                  </td>
                  <td>{reception.lineCount}</td>
                  <td>{formatPesos(reception.totalPrice)}</td>
                  <td>
                    <button
                      type="button"
                      aria-label={`Ver la recepción ${reception.number}`}
                      onClick={() => setOpenId(reception.id)}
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
      )}
      {shown && (
        <Pager
          summary={pageSummary(shown.meta, shown.items.length)}
          onPage={setPage}
        />
      )}
      {openId && (
        <ReceptionDetail id={openId} onClose={() => setOpenId(undefined)} />
      )}
    </section>
  );
}
