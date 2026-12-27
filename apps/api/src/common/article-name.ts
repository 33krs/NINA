/**
 * What names an article. Two strengths of one medication share the name, so
 * every answer that names an article carries the three.
 */
export const ARTICLE_NAME = { name: true, strength: true, form: true } as const;

export interface ArticleName {
  readonly name: string;
  readonly strength: string | null;
  readonly form: string | null;
}

/** "Paracetamol 500 mg comprimidos". */
export const articleLabel = ({ name, strength, form }: ArticleName) =>
  [name, strength, form].filter(Boolean).join(' ');

/**
 * Every number with its decimals spelled out, so that text order is number
 * order: "0,25" and "0.25" are decimals, "600.000" is six hundred thousand.
 */
const sortable = (label: string) =>
  label.replace(/\d+(?:[.,]\d+)*/g, (number) => {
    const [whole, decimals = ''] = number
      .replace(/^[1-9]\d{0,2}(?:\.\d{3})+(?!\d)/, (thousands) =>
        thousands.replaceAll('.', ''),
      )
      .split(/[.,]/);
    return `${whole},${decimals.padEnd(6, '0')}`;
  });

/** By name, then from the lowest strength: 5 mg goes before 10 mg. */
export const compareArticles = (
  a: ArticleName & { readonly code: string },
  b: ArticleName & { readonly code: string },
) =>
  a.name.localeCompare(b.name, 'es') ||
  sortable(articleLabel(a)).localeCompare(sortable(articleLabel(b)), 'es', {
    numeric: true,
  }) ||
  a.code.localeCompare(b.code);
