'use client';

import { useQuery } from '@tanstack/react-query';
import { getApiClient } from '@/lib/api';
import type { Patient } from '@/lib/patients';
import { queryKeys } from '@/lib/query-keys';

/**
 * A patient as "Last, First", read by id. It shares the cache of the patient's
 * record, so many appointments of one patient cost one request. While it loads,
 * or when it cannot be read, the appointment still reads as taken.
 */
export function PatientName({ id }: Readonly<{ id: string }>) {
  const patient = useQuery({
    queryKey: queryKeys.patients.detail(id),
    queryFn: () => getApiClient().get<Patient>(`/patients/${id}`),
  });
  return (
    <span className="font-medium">
      {patient.data
        ? `${patient.data.lastName}, ${patient.data.firstName}`
        : 'Reservado'}
    </span>
  );
}
