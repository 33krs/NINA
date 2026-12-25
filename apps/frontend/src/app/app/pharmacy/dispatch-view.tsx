'use client';

import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { getApiClient } from '@/lib/api';
import {
  PRESCRIPTION_STATES,
  emptyQueueFilters,
  ignoredQueueFilters,
  prescriptionIdFromSearch,
  prescriptionStateLabel,
  queueIdentification,
  queuePath,
  type QueueFilters,
  type QueuedPrescription,
} from '@/lib/dispatch';
import { formatDateTime } from '@/lib/patient-record';
import {
  pageSummary,
  patientIdentification,
  patientListParams,
  patientsPath,
  type Patient,
} from '@/lib/patients';
import { ARTICLES_PATH, type Article } from '@/lib/pharmacy';
import {
  isOpenPrescription,
  prescriptionTypeLine,
  type PrescriptionState,
} from '@/lib/prescriptions';
import { queryKeys } from '@/lib/query-keys';
import { Pager } from '../patients/pager';
import { useKeptPage } from '../patients/use-kept-page';
import { DispatchDetail, type Refusal } from './dispatch-detail';
import type { ReviewedDispatch } from './dispatch-form';
import { LoadError } from './load-error';

const field = 'rounded border px-2 py-1';

/** The record with the key set, or without it when there is no value. */
function withEntry<T>(
  record: Record<string, T>,
  key: string,
  value: T | undefined,
): Record<string, T> {
  const next = { ...record };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
}

/** The prescriptions waiting at the pharmacy, and the one being dispatched. */
export function DispatchView() {
  // The sheet of a patient links here with the prescription to deliver.
  const asked = prescriptionIdFromSearch(useSearchParams().get('prescription'));
  const [openId, setOpenId] = useState(asked ?? undefined);
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState(emptyQueueFilters);
  const [patientName, setPatientName] = useState('');
  // Events sent and not confirmed; kept while a prescription is closed.
  const sent = useRef(new Map<string, string>());
  // Sent and not known to be recorded, by prescription.
  const [pending, setPending] = useState<Record<string, ReviewedDispatch>>({});
  // Why the API refused the last send, by prescription.
  const [refused, setRefused] = useState<Record<string, Refusal>>({});
  // A refusal shown on the open prescription is read: leaving forgets it.
  const show = (id?: string) => {
    if (openId) setRefused((current) => withEntry(current, openId, undefined));
    setOpenId(id);
  };
  const path = queuePath(filters, page);
  const queue = useQuery({
    queryKey: queryKeys.pharmacy.dispatch.queue(path),
    queryFn: () => getApiClient().getPage<QueuedPrescription>(path),
  });
  // Rows of one search never show under another.
  const shown = useKeptPage(queue.data, false, queuePath(filters, 1));
  const search = (next: QueueFilters) => {
    setFilters(next);
    setPage(1);
  };
  const unresolved = Object.entries(pending).filter(([id]) => id !== openId);
  const untold = Object.entries(refused).filter(([id]) => id !== openId);

  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-semibold">Despacho de medicamentos</h2>
      {unresolved.map(([id, { number }]) => (
        <div key={id} role="alert" className="flex flex-wrap gap-3">
          <p className="text-red-700">
            Receta N.º {number}: hay un despacho enviado sin confirmar si quedó
            registrado.
          </p>
          <button
            type="button"
            onClick={() => show(id)}
            className="rounded border px-3 py-1"
          >
            Revisar
          </button>
        </div>
      ))}
      {untold.map(([id, { number, message }]) => (
        <div key={id} role="alert" className="flex flex-wrap gap-3">
          <p className="text-red-700">
            Receta N.º {number}: el despacho no se registró. {message}
          </p>
          <button
            type="button"
            onClick={() => show(id)}
            className="rounded border px-3 py-1"
          >
            Revisar
          </button>
        </div>
      ))}
      {openId ? (
        <DispatchDetail
          key={openId}
          id={openId}
          sent={sent}
          pending={pending[openId]}
          onPending={(reviewed) =>
            setPending((current) => withEntry(current, openId, reviewed))
          }
          refused={refused[openId]}
          onRefused={(refusal) =>
            setRefused((current) => withEntry(current, openId, refusal))
          }
          onClose={() => show()}
        />
      ) : (
        <>
          <Filters
            filters={filters}
            patientName={patientName}
            onPatient={(patient) => {
              setPatientName(patient?.name ?? '');
              search({ ...filters, patientId: patient?.id ?? '' });
            }}
            onChange={search}
          />
          {queue.isError && (
            <LoadError
              message="No se pudieron cargar las recetas."
              onRetry={() => void queue.refetch()}
            />
          )}
          {!shown && queue.isPending && <p>Cargando…</p>}
          {shown?.items.length === 0 && (
            <p>
              {Object.values(filters).some(Boolean)
                ? 'No hay recetas con esos filtros.'
                : 'Todavía no hay recetas.'}
            </p>
          )}
          {!!shown?.items.length && (
            <QueueTable prescriptions={shown.items} onOpen={setOpenId} />
          )}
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

function QueueTable({
  prescriptions,
  onOpen,
}: Readonly<{
  prescriptions: readonly QueuedPrescription[];
  onOpen: (id: string) => void;
}>) {
  // Positioned, so the hidden text of a column does not escape the scroll.
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full text-left text-sm [&_td]:py-1 [&_td]:pr-3 [&_th]:pr-3">
        <caption className="sr-only">Recetas de la farmacia</caption>
        <thead>
          <tr>
            <th scope="col">N.º</th>
            <th scope="col">Fecha</th>
            <th scope="col">Tipo</th>
            <th scope="col">Paciente</th>
            <th scope="col">Identificación</th>
            <th scope="col">Artículos</th>
            <th scope="col">Estado</th>
            <th scope="col">
              <span className="sr-only">Acciones</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {prescriptions.map((prescription) => {
            const { patient } = prescription;
            const deliverable =
              isOpenPrescription(prescription) && patient.status === 'ACTIVE';
            return (
              <tr key={prescription.id} className="border-t">
                <td>{prescription.number}</td>
                <td className="whitespace-nowrap">
                  {formatDateTime(prescription.date)}
                </td>
                <td>{prescriptionTypeLine(prescription) ?? '—'}</td>
                <td>
                  {patient.lastName}, {patient.firstName}
                  {patient.status === 'PASSIVE' && ' (pasivo)'}
                </td>
                <td>{queueIdentification(patient)}</td>
                <td>
                  {prescription.items
                    .map((item) => item.medication.name)
                    .join(', ')}
                </td>
                <td className="whitespace-nowrap">
                  {prescriptionStateLabel(prescription.state)}
                </td>
                <td>
                  <button
                    type="button"
                    aria-label={`${deliverable ? 'Despachar' : 'Ver'} la receta ${prescription.number}`}
                    onClick={() => onOpen(prescription.id)}
                    className="rounded border px-3 py-1"
                  >
                    {deliverable ? 'Despachar' : 'Ver'}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The filters of RAYEN's search that this simulation has data for. */
function Filters({
  filters,
  patientName,
  onPatient,
  onChange,
}: Readonly<{
  filters: QueueFilters;
  patientName: string;
  onPatient: (patient?: { id: string; name: string }) => void;
  onChange: (filters: QueueFilters) => void;
}>) {
  const articles = useQuery({
    queryKey: queryKeys.pharmacy.articles(),
    queryFn: () => getApiClient().get<Article[]>(ARTICLES_PATH),
  });
  const set = (part: Partial<QueueFilters>) =>
    onChange({ ...filters, ...part });
  const ignored = ignoredQueueFilters(filters);

  return (
    <fieldset className="flex min-w-0 flex-wrap items-end gap-3">
      <legend className="font-semibold">Filtros</legend>
      {filters.patientId ? (
        <p className="flex items-center gap-2">
          Paciente: {patientName}
          <button
            type="button"
            onClick={() => onPatient()}
            className="rounded border px-3 py-1"
          >
            Quitar paciente
          </button>
        </p>
      ) : (
        <PatientSearch onChoose={onPatient} />
      )}
      <label className="flex flex-col gap-1">
        N.º de receta
        <input
          name="filterNumber"
          inputMode="numeric"
          value={filters.number}
          onChange={(event) => set({ number: event.target.value })}
          className={`${field} w-32`}
        />
      </label>
      <label className="flex max-w-full min-w-0 flex-col gap-1">
        Artículo
        <select
          name="filterArticle"
          value={filters.medicationId}
          onChange={(event) => set({ medicationId: event.target.value })}
          className={`${field} max-w-full`}
        >
          <option value="">Todos</option>
          {(articles.data ?? [])
            .filter((article) => article.kind === 'MEDICATION')
            .map((article) => (
              <option key={article.id} value={article.id}>
                {article.name}
              </option>
            ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        Estado
        <select
          name="filterState"
          value={filters.state}
          onChange={(event) =>
            set({ state: event.target.value as PrescriptionState | '' })
          }
          className={field}
        >
          <option value="">Todos</option>
          {PRESCRIPTION_STATES.map(([state, label]) => (
            <option key={state} value={state}>
              {label}
            </option>
          ))}
        </select>
      </label>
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
          {ignored.join(' y ')}: el filtro no se está usando. El número lleva
          solo dígitos y las fechas un año entre 1000 y 2999.
        </p>
      )}
    </fieldset>
  );
}

/** Finds the patient whose prescriptions are wanted, passive ones included. */
function PatientSearch({
  onChoose,
}: Readonly<{ onChoose: (patient: { id: string; name: string }) => void }>) {
  const [text, setText] = useState('');
  const [search, setSearch] = useState<string | null>(null);
  const params = patientListParams(search ?? '', 1, 'ALL');
  const found = useQuery({
    queryKey: queryKeys.patients.list(params),
    queryFn: () => getApiClient().getPage<Patient>(patientsPath(params)),
    enabled: search !== null,
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSearch(text.trim() || null);
  };

  return (
    <div className="flex flex-col gap-1">
      <form onSubmit={submit} className="flex items-end gap-2">
        <label className="flex flex-col gap-1">
          Paciente (nombre o RUT)
          <input
            name="filterPatient"
            value={text}
            onChange={(event) => setText(event.target.value)}
            className={field}
          />
        </label>
        <button type="submit" className="rounded border px-3 py-1">
          Buscar paciente
        </button>
      </form>
      {search !== null && found.isError && (
        <p role="alert" className="text-red-700">
          No se pudieron buscar pacientes.
        </p>
      )}
      {search !== null && found.data?.items.length === 0 && (
        <p>No se encontraron pacientes.</p>
      )}
      {search !== null && !!found.data?.items.length && (
        <ul className="flex flex-col gap-1">
          {found.data.items.map((patient) => {
            const name = `${patient.lastName}, ${patient.firstName}`;
            return (
              <li key={patient.id}>
                <button
                  type="button"
                  onClick={() => onChoose({ id: patient.id, name })}
                  className="underline"
                >
                  {name} · {patientIdentification(patient)}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
