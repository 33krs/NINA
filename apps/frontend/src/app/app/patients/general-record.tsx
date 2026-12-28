'use client';

import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { getApiClient } from '@/lib/api';
import {
  patientHealthProblemsPath,
  problemLabel,
  splitProblems,
  type HealthProblem,
} from '@/lib/health-problems';
import {
  BACKGROUND_FIELDS,
  familyHistoryLabel,
  patientBackgroundPath,
  type PatientBackground,
} from '@/lib/patient-background';
import { pageParams } from '@/lib/patient-record';
import { queryKeys } from '@/lib/query-keys';
import { LoadError } from '../pharmacy/load-error';

const FIRST_PAGE = pageParams(1);

/** The background and the problems everyone who attends the patient shares. */
export function useGeneralRecord(patientId: string) {
  const background = useQuery({
    queryKey: queryKeys.background(patientId),
    queryFn: () =>
      getApiClient().get<PatientBackground>(patientBackgroundPath(patientId)),
  });
  const problems = useQuery({
    queryKey: queryKeys.healthProblems.forPatient(patientId, FIRST_PAGE),
    queryFn: () =>
      getApiClient().getPage<HealthProblem>(
        patientHealthProblemsPath(patientId, FIRST_PAGE),
      ),
  });
  const activeProblems = splitProblems(problems.data?.items ?? [])
    .active.map(problemLabel)
    .join('\n');
  return { background, problems, activeProblems };
}

/** Nothing read is never told as nothing recorded. */
export function RecordRow({
  label,
  query,
  value,
}: Readonly<{ label: string; query: { data?: unknown }; value: ReactNode }>) {
  return (
    <div>
      <dt className="font-medium">{label}</dt>
      <dd className="whitespace-pre-line [overflow-wrap:anywhere]">
        {query.data === undefined ? '…' : value || 'Sin registro'}
      </dd>
    </div>
  );
}

/** The general record of the patient, in view while a control is filled in. */
export function GeneralRecord({ patientId }: Readonly<{ patientId: string }>) {
  const { background, problems, activeProblems } = useGeneralRecord(patientId);
  return (
    <section
      aria-label="Información de la ficha general"
      className="flex flex-col gap-2 rounded border bg-slate-50 p-3"
    >
      <h3 className="font-medium">Información de la ficha general</h3>
      {(background.isError || problems.isError) && (
        <LoadError
          message="No se pudo cargar toda la información de la ficha."
          onRetry={() => {
            if (background.isError) void background.refetch();
            if (problems.isError) void problems.refetch();
          }}
        />
      )}
      <dl className="grid gap-2 sm:grid-cols-2">
        {BACKGROUND_FIELDS.map(({ name, label }) => (
          <RecordRow
            key={name}
            label={label}
            query={background}
            value={background.data?.[name]}
          />
        ))}
        <RecordRow
          label="Antecedentes familiares"
          query={background}
          value={background.data?.familyHistory
            .map(familyHistoryLabel)
            .join('\n')}
        />
        <RecordRow
          label="Patologías activas"
          query={problems}
          value={activeProblems}
        />
      </dl>
    </section>
  );
}
