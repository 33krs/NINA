import {
  useMutation,
  useQueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import type { Order } from '@/lib/orders';
import { queryKeys } from '@/lib/query-keys';

/**
 * A change of the order that was on screen when it was asked for. `alsoStale`
 * names what it changes besides the orders.
 */
export function useOrderChange<T>(
  send: (body: T) => Promise<Order>,
  alsoStale: readonly QueryKey[] = [],
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSettled: () =>
      Promise.all(
        [queryKeys.pharmacy.orders.all, ...alsoStale].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      ),
  });
}
