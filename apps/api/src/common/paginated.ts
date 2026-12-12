export interface PageMeta {
  total: number;
  page: number;
  pageSize: number;
}

/**
 * Marks a handler result as one page of a collection so the response envelope
 * adds `meta` next to `data`.
 */
export class Paginated<T> {
  constructor(
    readonly items: readonly T[],
    readonly meta: PageMeta,
  ) {}
}

export function paginated<T>(
  items: readonly T[],
  meta: PageMeta,
): Paginated<T> {
  return new Paginated(items, meta);
}
