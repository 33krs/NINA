import type { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query-keys';

/**
 * Reads again what a dispatch, a closure, a rejection or a registration
 * changes.
 */
export const refreshDispatched = (
  queryClient: QueryClient,
  patientId: string,
) =>
  Promise.all(
    [
      queryKeys.pharmacy.dispatch.all,
      queryKeys.pharmacy.stock(),
      queryKeys.medications.depleted(),
      queryKeys.prescriptions.all(patientId),
    ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
