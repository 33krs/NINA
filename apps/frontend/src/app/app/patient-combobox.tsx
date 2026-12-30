'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import type { PatientListStatus } from '@/lib/patient-status';
import {
  PATIENT_SEARCH_MAX_LENGTH,
  patientLabel,
  patientListParams,
  patientsPath,
  type Patient,
} from '@/lib/patients';
import { queryKeys } from '@/lib/query-keys';
import { useLiveSearch } from '@/lib/use-live-search';
import { SearchCombobox } from './search-combobox';

/** Finds a patient by RUT or name while it is typed; choosing empties the box. */
export function PatientCombobox({
  label,
  name,
  status,
  disabled,
  onChoose,
}: Readonly<{
  label: string;
  name: string;
  status: PatientListStatus;
  disabled?: boolean;
  onChoose: (patient: Patient) => void;
}>) {
  const [text, setText] = useState('');
  const search = useLiveSearch(text);
  const params = patientListParams(search ?? '', 1, status);
  const found = useQuery({
    queryKey: queryKeys.patients.list(params),
    queryFn: () => getApiClient().getPage<Patient>(patientsPath(params)),
    enabled: search !== null,
  });
  const page = search === null ? undefined : found.data;
  return (
    <SearchCombobox
      label={label}
      name={name}
      text={text}
      maxLength={PATIENT_SEARCH_MAX_LENGTH}
      disabled={disabled}
      options={page?.items.map((patient) => ({
        key: patient.id,
        label: patientLabel(patient),
      }))}
      searching={search === null || found.isPending}
      failed={search !== null && found.isError}
      onRetry={() => void found.refetch()}
      empty="No hay pacientes que coincidan con la búsqueda."
      more={
        page &&
        page.meta.total > page.items.length &&
        `Se muestran los primeros ${page.items.length} de ${page.meta.total}: afina la búsqueda.`
      }
      onText={setText}
      onChoose={(id) => {
        const patient = page?.items.find((item) => item.id === id);
        if (!patient) return;
        setText('');
        onChoose(patient);
      }}
    />
  );
}
