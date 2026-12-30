import type { PageSummary } from '@/lib/patients';

/** Previous and next buttons with the place of the page in the whole list. */
export function Pager({
  summary,
  onPage,
}: Readonly<{ summary: PageSummary; onPage: (page: number) => void }>) {
  return (
    <nav aria-label="Paginación" className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        disabled={!summary.hasPrevious}
        onClick={() => onPage(summary.page - 1)}
        className="btn-secondary px-3 py-1"
      >
        Anterior
      </button>
      <button
        type="button"
        disabled={!summary.hasNext}
        onClick={() => onPage(summary.page + 1)}
        className="btn-secondary px-3 py-1"
      >
        Siguiente
      </button>
      <span>
        {summary.total === 0
          ? 'Sin resultados'
          : `Mostrando ${summary.from}–${summary.to} de ${summary.total}`}
        {' · '}
        Página {summary.page} de {summary.pageCount}
      </span>
    </nav>
  );
}
