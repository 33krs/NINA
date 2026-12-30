'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import {
  PATIENT_SEARCH_MAX_LENGTH,
  listSearch,
  pageSummary,
  patientIdentification,
  patientListParams,
  patientsPath,
  type Patient,
} from '@/lib/patients';
import { LIVE_SEARCH_MIN_LENGTH, liveQuery } from '@/lib/live-search';
import { patientSheetHref } from '@/lib/patient-record';
import {
  DEFAULT_PATIENT_LIST_STATUS,
  PATIENT_STATUS_FILTERS,
  canRecordFor,
  type PatientListStatus,
} from '@/lib/patient-status';
import { queryKeys } from '@/lib/query-keys';
import { useLiveSearch } from '@/lib/use-live-search';
import { usePatientStore } from '@/stores/patient-store';
import { PatientCreateForm } from './patient-create-form';
import { Pager } from './pager';
import { useKeptPage } from './use-kept-page';

const VIEWS = [
  { id: 'add', label: 'Agregar paciente' },
  { id: 'find', label: 'Buscar paciente' },
] as const;

/**
 * Two tasks, one at a time: register a patient, which comes first, and find one.
 * The hidden one stays as it was left, so nothing typed is lost.
 */
export function PatientsScreen() {
  const [view, setView] = useState<(typeof VIEWS)[number]['id']>('add');
  const activePatientId = usePatientStore((state) => state.activePatientId);
  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <h1 className="text-2xl font-bold">Pacientes</h1>
      <ActivePatient id={activePatientId} />
      <div className="flex flex-wrap gap-2">
        {VIEWS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={view === id}
            onClick={() => setView(id)}
            className="btn-secondary"
          >
            {label}
          </button>
        ))}
      </div>
      <div hidden={view !== 'add'}>
        <PatientCreateForm />
      </div>
      <div hidden={view !== 'find'}>
        <PatientSearch activePatientId={activePatientId} />
      </div>
    </section>
  );
}

/**
 * Lists the patients by surname, narrows them while a RUT or a name is typed,
 * and picks the active one.
 */
function PatientSearch({
  activePatientId,
}: Readonly<{ activePatientId: string | null }>) {
  const [text, setText] = useState('');
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<PatientListStatus>(
    DEFAULT_PATIENT_LIST_STATUS,
  );
  const search = listSearch(text, useLiveSearch(text));
  // Blank is the whole list, not a search.
  const searching = search !== '';
  const selectPatient = usePatientStore((state) => state.selectPatient);

  const params = patientListParams(search ?? '', page, status);
  const list = useQuery({
    queryKey: queryKeys.patients.list(params),
    queryFn: () => getApiClient().getPage<Patient>(patientsPath(params)),
    enabled: search !== null,
    placeholderData: keepPreviousData,
  });
  // The scope is the first page of this search and status, so the patients
  // found by another search are never shown under this one.
  const kept = useKeptPage(
    search === null ? undefined : list.data,
    list.isPlaceholderData,
    JSON.stringify(
      queryKeys.patients.list(patientListParams(search ?? '', 1, status)),
    ),
  );
  const shown = search === null ? null : kept;
  const summary = shown ? pageSummary(shown.meta, shown.items.length) : null;

  return (
    <div className="card flex flex-col gap-4">
      <form
        role="search"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => event.preventDefault()}
      >
        <label className="flex flex-col gap-1">
          Buscar por RUT o nombre
          <input
            type="search"
            name="search"
            value={text}
            maxLength={PATIENT_SEARCH_MAX_LENGTH}
            onChange={(event) => {
              setText(event.target.value);
              setPage(1);
            }}
            className="rounded border px-3 py-2"
          />
        </label>
        <label className="flex flex-col gap-1">
          Mostrar
          <select
            name="status"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as PatientListStatus);
              setPage(1);
            }}
            className="rounded border px-3 py-2"
          >
            {PATIENT_STATUS_FILTERS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </form>

      {text.trim() !== '' && liveQuery(text) === null && (
        <p>
          Escribe al menos {LIVE_SEARCH_MIN_LENGTH} letras o números para
          filtrar.
        </p>
      )}
      {!shown && !list.isError && (
        <p>{searching ? 'Buscando pacientes…' : 'Cargando pacientes…'}</p>
      )}
      {search !== null && list.isError && !list.data && (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-red-700">No se pudieron cargar los pacientes.</p>
          <button
            type="button"
            onClick={() => void list.refetch()}
            className="btn-secondary"
          >
            Reintentar
          </button>
        </div>
      )}
      {shown && summary && (
        <div
          className="flex flex-col gap-3"
          aria-busy={list.isPlaceholderData || list.isPending}
        >
          {shown.items.length === 0 ? (
            <p>
              {searching
                ? 'No hay pacientes que coincidan con la búsqueda.'
                : 'No hay pacientes en esta lista.'}
            </p>
          ) : (
            <ul className="flex flex-col divide-y rounded border">
              {shown.items.map((patient) => {
                const active = patient.id === activePatientId;
                return (
                  <li
                    key={patient.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-3 py-2"
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="flex items-center gap-2">
                        <span className="font-medium">
                          {patient.lastName}, {patient.firstName}
                        </span>
                        {!canRecordFor(patient) && (
                          <span className="rounded bg-gray-200 px-2 text-sm text-gray-800">
                            Pasivo
                          </span>
                        )}
                      </span>
                      <span className="text-sm text-gray-600">
                        {patientIdentification(patient)}
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      <a
                        href={patientSheetHref(patient.id)}
                        className="btn-secondary px-3 py-1"
                      >
                        Abrir ficha
                      </a>
                      <button
                        type="button"
                        aria-pressed={active}
                        onClick={() => selectPatient(patient.id)}
                        className="btn-secondary px-3 py-1"
                      >
                        {active ? 'Seleccionado' : 'Seleccionar'}
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <Pager
            summary={summary}
            // The page asked for is the one that failed: ask for it again.
            onPage={(target) =>
              target === page ? void list.refetch() : setPage(target)
            }
          />
        </div>
      )}
    </div>
  );
}

/** The patient the other screens work on, read from the API by id. */
function ActivePatient({ id }: Readonly<{ id: string | null }>) {
  const clearPatient = usePatientStore((state) => state.clearPatient);
  const patient = useQuery({
    queryKey: queryKeys.patients.detail(id ?? ''),
    queryFn: () => getApiClient().get<Patient>(`/patients/${id}`),
    enabled: id !== null,
  });
  if (id === null)
    return <p className="text-gray-600">Ningún paciente seleccionado.</p>;
  return (
    <p
      className="flex flex-wrap items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 px-5 py-3"
      aria-live="polite"
    >
      <span>
        Paciente activo:{' '}
        {patient.data ? (
          <strong>
            {patient.data.lastName}, {patient.data.firstName} ·{' '}
            {patientIdentification(patient.data)}
            {!canRecordFor(patient.data) && ' · Pasivo'}
          </strong>
        ) : patient.isError ? (
          'no se pudo cargar'
        ) : (
          'cargando…'
        )}
      </span>
      <button
        type="button"
        onClick={clearPatient}
        className="btn-secondary px-3 py-1"
      >
        Quitar selección
      </button>
    </p>
  );
}
