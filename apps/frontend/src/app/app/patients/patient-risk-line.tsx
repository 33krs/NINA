'use client';

import { useQuery } from '@tanstack/react-query';
import { getApiClient } from '@/lib/api';
import {
  patientRiskPath,
  riskFailureMessage,
  riskSummary,
  type PatientRisk,
} from '@/lib/patient-risk';
import { queryKeys } from '@/lib/query-keys';

/**
 * The risk G0-G3 of a patient, from its active problems. Its key sits under
 * the problems of the patient, so adding or resolving a problem refreshes it.
 */
export function PatientRiskLine({
  patientId,
}: Readonly<{ patientId: string }>) {
  const risk = useQuery({
    queryKey: queryKeys.healthProblems.risk(patientId),
    queryFn: () => getApiClient().get<PatientRisk>(patientRiskPath(patientId)),
  });
  if (risk.data)
    return (
      <p className="font-medium" aria-live="polite">
        {riskSummary(risk.data)}
      </p>
    );
  if (risk.isError)
    return <p className="text-red-700">{riskFailureMessage()}</p>;
  return null;
}
