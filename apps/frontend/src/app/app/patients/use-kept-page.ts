import { useState } from 'react';
import type { Page } from '@/lib/api-client';
import { pageShown } from '@/lib/patients';

/**
 * The page a paged list shows. A page that cannot be read must not take the
 * page already read off the screen, pager included: the query only keeps the
 * previous page while the new one loads, not once it fails. So the last page
 * read is kept here, tied to the `scope` it came from (the list: its resource,
 * its patient or its search), and shown until the page asked for arrives. Rows
 * read for one list never show under another.
 */
export function useKeptPage<T>(
  data: Page<T> | undefined,
  isPlaceholderData: boolean,
  scope: string,
): Page<T> | null {
  const [lastRead, setLastRead] = useState<{
    scope: string;
    page: Page<T>;
  } | null>(null);
  if (data && !isPlaceholderData && data !== lastRead?.page)
    setLastRead({ scope, page: data });
  return pageShown(data, lastRead, scope);
}
