import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getApiClient } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';

/**
 * Creates or edits an article or a warehouse. Both change what has stock and
 * what can be prescribed, so those are read again too.
 */
export function useCatalogChange(list: readonly string[], onSaved: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      method,
      path,
      body,
    }: {
      method: 'post' | 'patch';
      path: string;
      body: unknown;
    }) => getApiClient()[method](path, body),
    onSettled: () =>
      Promise.all(
        [list, queryKeys.pharmacy.stock(), queryKeys.medications.catalog()].map(
          (queryKey) => queryClient.invalidateQueries({ queryKey }),
        ),
      ),
    onSuccess: onSaved,
  });
}
