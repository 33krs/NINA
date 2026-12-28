'use client';

import { useQuery } from '@tanstack/react-query';
import { getApiClient } from '@/lib/api';
import { chileDay } from '@/lib/agenda';
import { diagnosisSummary } from '@/lib/diagnoses';
import {
  formatDateTime,
  pageParams,
  patientEncountersPath,
  type Encounter,
} from '@/lib/patient-record';
import { ageText } from '@/lib/patients';
import { queryKeys } from '@/lib/query-keys';
import { RecordRow, useGeneralRecord } from '../patients/general-record';
import { LoadError } from './load-error';

const FIRST_PAGE = pageParams(1);

/** What to look at in the record of the patient before delivering. */
export function DispatchRecord({
  patientId,
  dateOfBirth,
}: Readonly<{ patientId: string; dateOfBirth: string }>) {
  const { background, problems, activeProblems } = useGeneralRecord(patientId);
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
        <RecordRow
          label="Edad"
          query={{ data: true }}
          value={ageText(dateOfBirth, chileDay(new Date()))}
        />
        <RecordRow
          label="Alergias"
          query={background}
          value={background.data?.allergies}
        />
        <RecordRow
          label="Medicamentos habituales"
          query={background}
          value={background.data?.regularMedications}
        />
        <RecordRow
          label="Patologías activas"
          query={problems}
          value={activeProblems}
        />
        <RecordRow
          label="Diagnósticos de la última atención"
          query={encounters}
          value={
            last &&
            `${formatDateTime(last.date)}\n${diagnosisSummary(last.diagnoses) || 'Sin diagnósticos'}`
          }
        />
      </dl>
    </section>
  );
}
