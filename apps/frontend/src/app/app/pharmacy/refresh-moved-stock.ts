import type { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query-keys';

/** Reads again what a movement or its annulment changes. */
export const refreshMovedStock = (queryClient: QueryClient) =>
  Promise.all(
    [
      queryKeys.pharmacy.movements.all,
      queryKeys.pharmacy.stock(),
      queryKeys.medications.depleted(),
    ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
