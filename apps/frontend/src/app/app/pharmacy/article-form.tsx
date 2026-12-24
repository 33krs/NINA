'use client';

import { useState } from 'react';
import {
  ARTICLES_PATH,
  articleChanges,
  articleInput,
  articlePath,
  catalogFailureMessage,
  type Article,
  type ArticleKind,
} from '@/lib/pharmacy';
import { queryKeys } from '@/lib/query-keys';
import { CatalogForm } from './catalog-form';
import { useCatalogChange } from './use-catalog-change';

/** A new article, or the changes of one; its code never changes. */
export function ArticleForm({
  article,
  onClose,
}: Readonly<{ article?: Article; onClose: () => void }>) {
  const [draft, setDraft] = useState({
    code: article?.code ?? '',
    name: article?.name ?? '',
    kind: article?.kind ?? ('MEDICATION' as ArticleKind),
    activePrinciple: article?.activePrinciple ?? '',
    isActive: article?.isActive ?? true,
    minimumStock: article?.minimumStock?.toString() ?? '',
    criticalStock: article?.criticalStock?.toString() ?? '',
  });
  const [invalid, setInvalid] = useState('');
  const save = useCatalogChange(queryKeys.pharmacy.articles(), onClose);
  const change = (part: Partial<typeof draft>) => {
    setInvalid('');
    save.reset();
    setDraft((current) => ({ ...current, ...part }));
  };
  const submit = () => {
    const result = article
      ? articleChanges(article, draft)
      : articleInput(draft);
    setInvalid(result.ok ? '' : result.error);
    if (result.ok)
      save.mutate(
        article
          ? {
              method: 'patch',
              path: articlePath(article.id),
              body: result.input,
            }
          : { method: 'post', path: ARTICLES_PATH, body: result.input },
      );
  };
  const field = 'rounded border px-2 py-1';

  return (
    <CatalogForm
      title={article ? `Editar ${article.name}` : 'Nuevo artículo'}
      error={invalid || (save.isError ? catalogFailureMessage(save.error) : '')}
      saving={save.isPending}
      onSubmit={submit}
      onClose={onClose}
    >
      {!article && (
        <label className="flex flex-col gap-1">
          Código
          <input
            name="articleCode"
            value={draft.code}
            onChange={(event) => change({ code: event.target.value })}
            className={field}
          />
        </label>
      )}
      <label className="flex flex-col gap-1">
        Nombre
        <input
          name="articleName"
          value={draft.name}
          onChange={(event) => change({ name: event.target.value })}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1">
        Tipo
        <select
          name="articleKind"
          value={draft.kind}
          onChange={(event) =>
            change({ kind: event.target.value as ArticleKind })
          }
          className={field}
        >
          <option value="MEDICATION">Medicamento</option>
          <option value="SUPPLY">Insumo</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        Principio activo
        <input
          name="activePrinciple"
          value={draft.activePrinciple}
          onChange={(event) => change({ activePrinciple: event.target.value })}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1">
        Stock mínimo (opcional)
        <input
          name="minimumStock"
          inputMode="numeric"
          value={draft.minimumStock}
          onChange={(event) => change({ minimumStock: event.target.value })}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1">
        Stock crítico (opcional)
        <input
          name="criticalStock"
          inputMode="numeric"
          value={draft.criticalStock}
          onChange={(event) => change({ criticalStock: event.target.value })}
          className={field}
        />
      </label>
      {article && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            name="articleActive"
            checked={draft.isActive}
            onChange={(event) => change({ isActive: event.target.checked })}
          />
          Activo
        </label>
      )}
    </CatalogForm>
  );
}
