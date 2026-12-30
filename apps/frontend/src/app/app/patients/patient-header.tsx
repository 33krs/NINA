'use client';

import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { getApiClient } from '@/lib/api';
import { chileDay } from '@/lib/agenda';
import {
  patientBackgroundPath,
  type PatientBackground,
} from '@/lib/patient-background';
import { insuranceLabel } from '@/lib/patient-insurance';
import type { PatientDetail } from '@/lib/patient-record';
import {
  patientRiskPath,
  riskSummary,
  type PatientRisk,
} from '@/lib/patient-risk';
import { ageText, patientIdentification, sexLabel } from '@/lib/patients';
import { queryKeys } from '@/lib/query-keys';

/**
 * Who the patient is and what must not be missed. It stays on screen while the
 * record is scrolled. `children` are the actions on the whole record.
 */
export function PatientHeader({
  patient,
  back,
  children,
}: Readonly<{
  patient: PatientDetail;
  /** The way back to the list of patients. */
  back: ReactNode;
  children?: ReactNode;
}>) {
  return (
    <div
      data-pinned
      className="-mx-4 -mt-6 border-b bg-white px-4 py-3 lg:sticky lg:top-0 lg:z-20 lg:-mx-8 lg:px-8"
    >
      <p className="text-sm">{back}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold [overflow-wrap:anywhere]">
            {patient.lastName}, {patient.firstName}
          </h1>
          <p className="text-gray-600">
            {patientIdentification(patient)} ·{' '}
            {ageText(patient.dateOfBirth.slice(0, 10), chileDay(new Date()))} ·{' '}
            {sexLabel(patient.sex)} · {insuranceLabel(patient)}
          </p>
        </div>
        {patient.status === 'PASSIVE' && (
          <span className="badge badge-neutral">Pasivo</span>
        )}
        <AllergyBadge patientId={patient.id} />
        <RiskBadge patientId={patient.id} />
        <div className="ml-auto">{children}</div>
      </div>
    </div>
  );
}

/** The recorded allergies. Saying nothing would read as "none", so it never does. */
function AllergyBadge({ patientId }: Readonly<{ patientId: string }>) {
  const background = useQuery({
    queryKey: queryKeys.background(patientId),
    queryFn: () =>
      getApiClient().get<PatientBackground>(patientBackgroundPath(patientId)),
  });
  if (background.data)
    return background.data.allergies ? (
      <span className="badge badge-alert max-w-md whitespace-pre-wrap [overflow-wrap:anywhere]">
        Alergias: {background.data.allergies}
      </span>
    ) : (
      <span className="badge badge-neutral">Alergias: sin registrar</span>
    );
  if (background.isError)
    return (
      <span className="badge badge-warn">Alergias: no se pudieron cargar</span>
    );
  return null;
}

/** The level only; "Patologías" says which conditions give it. */
function RiskBadge({ patientId }: Readonly<{ patientId: string }>) {
  const risk = useQuery({
    queryKey: queryKeys.healthProblems.risk(patientId),
    queryFn: () => getApiClient().get<PatientRisk>(patientRiskPath(patientId)),
  });
  if (!risk.data) return null;
  return (
    <span
      title={riskSummary(risk.data)}
      className={`badge ${risk.data.level === 'G0' ? 'badge-neutral' : 'badge-warn'}`}
    >
      Riesgo {risk.data.level}
    </span>
  );
}
