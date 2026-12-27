'use client';

import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { getApiClient } from '@/lib/api';
import { canRecordFor } from '@/lib/patient-status';
import { patientLabel, type Patient } from '@/lib/patients';
import { queryKeys } from '@/lib/query-keys';
import { usePatientStore } from '@/stores/patient-store';
import { PatientCombobox } from '../patient-combobox';

/**
 * Finds a patient by RUT or name and picks one, inside the form that acts on
 * it. The active patient is offered beside the search, never chosen by itself;
 * a passive one takes no new records, so it is not offered. `name` keeps two
 * pickers on one page apart.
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
  /** The messages and buttons of the form, after the patient. */
  children: ReactNode;
}>) {
  const [chosen, setChosen] = useState<Patient | null>(null);
  const activeId = usePatientStore((state) => state.activePatientId);
  const active = useQuery({
    queryKey: queryKeys.patients.detail(activeId ?? ''),
    queryFn: () => getApiClient().get<Patient>(`/patients/${activeId}`),
    enabled: activeId !== null,
  });
  const choose = (patient: Patient | null) => {
    setChosen(patient);
    onSelect(patient?.id ?? null);
  };
  const picked = chosen?.id === selected ? chosen : null;

  return (
    <form
      className="flex flex-col items-start gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {picked ? (
        <p className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={disabled}
            onClick={() => choose(null)}
            className="btn-secondary px-3 py-1"
          >
            Cambiar paciente
          </button>
          <span>
            Paciente: <strong>{patientLabel(picked)}</strong>
          </span>
        </p>
      ) : (
        <>
          {active.data && canRecordFor(active.data) && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => choose(active.data)}
              className="btn-secondary px-3 py-1"
            >
              Usar el paciente activo: {patientLabel(active.data)}
            </button>
          )}
          <PatientCombobox
            label="Buscar paciente por RUT o nombre"
            name={`${name}Search`}
            status="ACTIVE"
            disabled={disabled}
            onChoose={choose}
          />
        </>
      )}
      {children}
    </form>
  );
}
