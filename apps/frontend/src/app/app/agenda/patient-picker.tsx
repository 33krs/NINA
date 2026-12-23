'use client';

import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { getApiClient } from '@/lib/api';
import {
  PATIENT_SEARCH_MAX_LENGTH,
  patientIdentification,
  patientListParams,
  patientsPath,
  type Patient,
} from '@/lib/patients';
import { queryKeys } from '@/lib/query-keys';

/**
 * Finds a patient by RUT or name and picks one, inside the form that acts on
 * it. Only the first page of a search is offered: a longer list asks for a
 * narrower search. `name` keeps two pickers on one page apart.
 */
export function PatientPicker({
  name,
  selected,
  onSelect,
  disabled,
  onSubmit,
  children,
}: Readonly<{
  name: string;
  selected: string | null;
  onSelect: (patientId: string | null) => void;
  disabled: boolean;
  onSubmit: () => void;
  /** The messages and buttons of the form, after the patients. */
  children: ReactNode;
}>) {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const params = patientListParams(search, 1);
  const patients = useQuery({
    queryKey: queryKeys.patients.list(params),
    queryFn: () => getApiClient().getPage<Patient>(patientsPath(params)),
  });
  const found = patients.data;

  return (
    <>
      <form
        role="search"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(text);
          onSelect(null);
        }}
      >
        <label className="flex flex-col gap-1">
          Buscar paciente por RUT o nombre
          <input
            type="search"
            name={`${name}Search`}
            value={text}
            maxLength={PATIENT_SEARCH_MAX_LENGTH}
            onChange={(event) => setText(event.target.value)}
            className="rounded border px-3 py-2"
          />
        </label>
        <button type="submit" className="rounded border px-3 py-2">
          Buscar
        </button>
      </form>

      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        {patients.isPending && <p>Cargando pacientes…</p>}
        {patients.isError && (
          <div role="alert" className="flex flex-col items-start gap-2">
            <p className="text-red-700">No se pudieron cargar los pacientes.</p>
            <button
              type="button"
              onClick={() => void patients.refetch()}
              className="rounded border px-3 py-2"
            >
              Reintentar
            </button>
          </div>
        )}
        {found &&
          (found.items.length === 0 ? (
            <p>No hay pacientes que coincidan con la búsqueda.</p>
          ) : (
            <fieldset className="flex flex-col gap-1">
              <legend>Paciente</legend>
              {found.items.map((patient) => (
                <label key={patient.id} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name={name}
                    value={patient.id}
                    checked={selected === patient.id}
                    disabled={disabled}
                    onChange={() => onSelect(patient.id)}
                  />
                  {patient.lastName}, {patient.firstName} ·{' '}
                  {patientIdentification(patient)}
                </label>
              ))}
              {found.meta.total > found.items.length && (
                <p className="text-sm text-gray-600">
                  Se muestran los primeros {found.items.length} de{' '}
                  {found.meta.total}: afina la búsqueda.
                </p>
              )}
            </fieldset>
          ))}
        {children}
      </form>
    </>
  );
}
