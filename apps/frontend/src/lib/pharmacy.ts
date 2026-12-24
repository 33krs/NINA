/** The pharmacy screens (docs/pharmacy-inventory.md). */

export type PharmacyView = 'stock' | 'receptions' | 'catalog';

/**
 * The API serves only the listed HTML pages, so the views travel in the query
 * of the one pharmacy page, like the patient of /app/patients?id=.
 */
export const PHARMACY_VIEWS: readonly {
  id: PharmacyView;
  label: string;
  href: string;
}[] = [
  { id: 'stock', label: 'Stock', href: '/app/pharmacy' },
  {
    id: 'receptions',
    label: 'Recepciones',
    href: '/app/pharmacy?view=receptions',
  },
  {
    id: 'catalog',
    label: 'Catálogo y bodegas',
    href: '/app/pharmacy?view=catalog',
  },
];

/** The view a `?view=` asks for; anything else is the stock. */
export const pharmacyViewFromSearch = (raw: string | null): PharmacyView =>
  raw === 'receptions' || raw === 'catalog' ? raw : 'stock';

export const STOCK_PATH = '/stock';

export type ArticleKind = 'MEDICATION' | 'SUPPLY';

export const articleKindLabel = (kind: ArticleKind) =>
  kind === 'SUPPLY' ? 'Insumo' : 'Medicamento';

export interface Warehouse {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  storageOnly: boolean;
}

export interface StockLot {
  id: string;
  warehouse: Warehouse;
  lotNumber: string;
  /** A calendar day, YYYY-MM-DD. */
  expirationDate: string;
  stock: number;
  expired: boolean;
  dispensable: boolean;
}

export interface StockEntry {
  article: {
    id: string;
    code: string;
    name: string;
    kind: ArticleKind;
    isActive: boolean;
  };
  total: number;
  eligible: number;
  reserved: number;
  available: number;
  batches: StockLot[];
}

/** A YYYY-MM-DD day as it is written in Chile; other text is returned as it came. */
export function calendarDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : value;
}

const folded = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es');

/** The entries whose article has the searched text in its name or code. */
export function filterStock<
  T extends { article: { name: string; code: string } },
>(entries: readonly T[], query: string): T[] {
  const wanted = folded(query.trim());
  return entries.filter(({ article }) =>
    [article.name, article.code].some((text) => folded(text).includes(wanted)),
  );
}

/** Why the units of a lot cannot be delivered; nothing when they can. */
export function lotStatus({
  expired,
  dispensable,
  warehouse,
}: Pick<StockLot, 'expired' | 'dispensable'> & {
  warehouse: Pick<Warehouse, 'isActive' | 'storageOnly'>;
}): string {
  if (expired) return 'Vencido';
  if (dispensable) return '';
  if (!warehouse.isActive) return 'Bodega inactiva';
  if (warehouse.storageOnly) return 'Bodega de almacenamiento';
  return 'No entregable';
}
