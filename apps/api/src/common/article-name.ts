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

/** By name, then from the lowest strength: 5 mg goes before 10 mg. */
export const compareArticles = (
  a: ArticleName & { readonly code: string },
  b: ArticleName & { readonly code: string },
) =>
  a.name.localeCompare(b.name, 'es') ||
  articleLabel(a).localeCompare(articleLabel(b), 'es', { numeric: true }) ||
  a.code.localeCompare(b.code);
