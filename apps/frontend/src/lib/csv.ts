/**
 * CSV for Excel as it is set up in Chile (docs/pharmacy-inventory.md), where
 * the comma is the decimal mark: semicolons, and a byte order mark so it reads
 * the file as UTF-8.
 */

export interface Table {
  columns: readonly string[];
  rows: readonly (readonly (string | number)[])[];
}

// A spreadsheet runs text starting like this as a formula.
const FORMULA = /^[=+\-@\t\r]/;

const text = (value: string) =>
  `"${(FORMULA.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;

export function csvText({ columns, rows }: Table): string {
  const lines = [columns, ...rows].map((cells) =>
    cells
      .map((cell) => (typeof cell === 'number' ? String(cell) : text(cell)))
      .join(';'),
  );
  return `\uFEFF${lines.map((line) => `${line}\r\n`).join('')}`;
}

/** Every item of a paged list, each one once though the list grows meanwhile. */
export async function allPages<T extends { id: string }>(
  getPage: (page: number) => Promise<{
    items: T[];
    meta: { total: number; page: number; pageSize: number };
  }>,
): Promise<T[]> {
  const found = new Map<string, T>();
  for (let page = 1; ; page += 1) {
    const { items, meta } = await getPage(page);
    for (const item of items) found.set(item.id, item);
    if (!items.length || page * meta.pageSize >= meta.total)
      return [...found.values()];
  }
}
