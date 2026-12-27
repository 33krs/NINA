'use client';

import { useState } from 'react';
import {
  articleLabel,
  ARTICLE_MARKS,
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
  // What the form was opened with: only what was changed here is sent, even if
  // the article is read again meanwhile with someone else's changes.
  const [opened] = useState(article);
  const [draft, setDraft] = useState({
    code: article?.code ?? '',
    name: article?.name ?? '',
    strength: article?.strength ?? '',
    form: article?.form ?? '',
    kind: article?.kind ?? ('MEDICATION' as ArticleKind),
    activePrinciple: article?.activePrinciple ?? '',
    isActive: article?.isActive ?? true,
    minimumStock: article?.minimumStock?.toString() ?? '',
    criticalStock: article?.criticalStock?.toString() ?? '',
    renalPrecaution: article?.renalPrecaution ?? false,
    sentinel: article?.sentinel ?? false,
    controlled: article?.controlled ?? false,
  });
  const [invalid, setInvalid] = useState('');
  const save = useCatalogChange(queryKeys.pharmacy.articles(), onClose);
  const change = (part: Partial<typeof draft>) => {
    setInvalid('');
    save.reset();
    setDraft((current) => ({ ...current, ...part }));
  };
  const submit = () => {
    const result = opened ? articleChanges(opened, draft) : articleInput(draft);
    setInvalid(result.ok ? '' : result.error);
    if (result.ok)
      save.mutate(
        opened
          ? {
              method: 'patch',
              path: articlePath(opened.id),
              body: result.input,
            }
          : { method: 'post', path: ARTICLES_PATH, body: result.input },
      );
  };
  const field = 'rounded border px-2 py-1';

  return (
    <CatalogForm
      title={article ? `Editar ${articleLabel(article)}` : 'Nuevo artículo'}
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
        Dosis (por ejemplo, 500 mg)
        <input
          name="articleStrength"
          value={draft.strength}
          onChange={(event) => change({ strength: event.target.value })}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1">
        Presentación (por ejemplo, comprimidos)
        <input
          name="articleForm"
          value={draft.form}
          onChange={(event) => change({ form: event.target.value })}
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
      <fieldset className="flex flex-col items-start gap-1">
        <legend>Marcas</legend>
        {ARTICLE_MARKS.map(([mark, label]) => (
          <label key={mark} className="flex items-center gap-2">
            <input
              type="checkbox"
              name={mark}
              checked={draft[mark]}
              onChange={(event) => change({ [mark]: event.target.checked })}
            />
            {label}
          </label>
        ))}
      </fieldset>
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
