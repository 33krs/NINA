'use client';

import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { getApiClient } from '@/lib/api';
import { chileDay } from '@/lib/agenda';
import { diagnosisSummary } from '@/lib/diagnoses';
import {
  patientHealthProblemsPath,
  problemLabel,
  splitProblems,
  type HealthProblem,
} from '@/lib/health-problems';
import {
  patientBackgroundPath,
  type PatientBackground,
} from '@/lib/patient-background';
import {
  formatDateTime,
  pageParams,
  patientEncountersPath,
  type Encounter,
} from '@/lib/patient-record';
import { ageText } from '@/lib/patients';
import { queryKeys } from '@/lib/query-keys';
import { LoadError } from './load-error';

const FIRST_PAGE = pageParams(1);

/** What to look at in the record of the patient before delivering. */
export function DispatchRecord({
  patientId,
  dateOfBirth,
}: Readonly<{ patientId: string; dateOfBirth: string }>) {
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
  const encounters = useQuery({
    queryKey: queryKeys.encounters.forPatient(patientId, FIRST_PAGE),
    queryFn: () =>
      getApiClient().getPage<Encounter>(
        patientEncountersPath(patientId, FIRST_PAGE),
      ),
  });
  const queries = [background, problems, encounters];
  // The latest first: the last one that took place.
  const last = encounters.data?.items.find(
    ({ status }) => status === 'IN_PROGRESS' || status === 'COMPLETED',
  );
  /** Nothing read is never told as nothing recorded. */
  const row = (label: string, query: { data?: unknown }, value: ReactNode) => (
    <div>
      <dt className="font-medium">{label}</dt>
      <dd className="whitespace-pre-line [overflow-wrap:anywhere]">
        {query.data === undefined ? '…' : value || 'Sin registro'}
      </dd>
    </div>
  );

  return (
    <section
      aria-label="Datos de la ficha"
      className="flex flex-col gap-2 rounded border bg-slate-50 p-3"
    >
      <h5 className="font-semibold">Datos de la ficha</h5>
      {queries.some(({ isError }) => isError) && (
        <LoadError
          message="No se pudieron cargar todos los datos de la ficha."
          onRetry={() => {
            for (const query of queries)
              if (query.isError) void query.refetch();
          }}
        />
      )}
      <dl className="grid gap-2 sm:grid-cols-2">
        {row(
          'Edad',
          { data: true },
          ageText(dateOfBirth, chileDay(new Date())),
        )}
        {row('Alergias', background, background.data?.allergies)}
        {row(
          'Medicamentos habituales',
          background,
          background.data?.regularMedications,
        )}
        {row(
          'Patologías activas',
          problems,
          splitProblems(problems.data?.items ?? [])
            .active.map(problemLabel)
            .join('\n'),
        )}
        {row(
          'Diagnósticos de la última atención',
          encounters,
          last &&
            `${formatDateTime(last.date)}\n${diagnosisSummary(last.diagnoses) || 'Sin diagnósticos'}`,
        )}
      </dl>
    </section>
  );
}
