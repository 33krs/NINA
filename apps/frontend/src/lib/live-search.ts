/** The letters a search needs before it asks the API. */
export const LIVE_SEARCH_MIN_LENGTH = 2;

/** How long the typing rests before the search runs, in milliseconds. */
export const LIVE_SEARCH_DELAY_MS = 250;

/** How many matches of a list already loaded are offered at once. */
export const OPTION_LIMIT = 50;

/** What a text asks the API for, or null while it is too short to search. */
export function liveQuery(text: string): string | null {
  const query = text.trim();
  return query.length < LIVE_SEARCH_MIN_LENGTH ? null : query;
}

/** Lowercase and without accents, as the API compares them. */
const plain = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The options that hold every word of the text, whatever case or accents. */
export function matchingOptions<T extends readonly [string, string]>(
  options: readonly T[],
  text: string,
): T[] {
  const words = plain(text).split(/\s+/).filter(Boolean);
  return options.filter(([, label]) => {
    const name = plain(label);
    return words.every((word) => name.includes(word));
  });
}

/**
 * The option the arrow keys land on, going round the ends; -1 is none. Any
 * other key leaves it where it was.
 */
export function movedOption(
  current: number,
  key: string,
  count: number,
): number {
  if (count === 0) return -1;
  if (key === 'ArrowDown') return current + 1 >= count ? 0 : current + 1;
  if (key === 'ArrowUp') return current <= 0 ? count - 1 : current - 1;
  return current;
}
