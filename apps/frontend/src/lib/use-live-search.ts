import { useEffect, useState } from 'react';
import { LIVE_SEARCH_DELAY_MS, liveQuery } from './live-search.ts';

/** What the typed text asks for, once the typing rests; null until then. */
export function useLiveSearch(text: string): string | null {
  const wanted = liveQuery(text);
  const [query, setQuery] = useState(wanted);
  useEffect(() => {
    const timer = globalThis.setTimeout(
      () => setQuery(wanted),
      LIVE_SEARCH_DELAY_MS,
    );
    return () => globalThis.clearTimeout(timer);
  }, [wanted]);
  // The matches of another text are never offered under this one.
  return query === wanted ? query : null;
}
