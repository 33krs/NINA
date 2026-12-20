'use client';

import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { getApiClient } from '@/lib/api';
import {
  DIAGNOSIS_SEARCH_MAX_LENGTH,
  diagnosesPath,
  diagnosisLabel,
  type Diagnosis,
} from '@/lib/diagnoses';
import { queryKeys } from '@/lib/query-keys';

/**
 * A search of the diagnosis catalog and its results, each with a button to
 * choose it. Like the mother picker, the search runs on the button or on
 * Enter, which does not submit the form around it. What choosing means (add to
 * a list, pick the only one) is the caller's: it says which results are
 * already chosen and what the buttons say.
 */
export function DiagnosisSearch({
  disabled,
  isChosen,
  isBlocked = false,
  chooseLabel = 'Agregar',
  chosenLabel = 'Agregado',
  notice,
  onChoose,
}: Readonly<{
  disabled: boolean;
  isChosen: (diagnosis: Diagnosis) => boolean;
  /** The results cannot be chosen, such as a full list. */
  isBlocked?: boolean;
  chooseLabel?: string;
  chosenLabel?: string;
  /** Shown between the search and its results. */
  notice?: ReactNode;
  onChoose: (diagnosis: Diagnosis) => void;
}>) {
  const [text, setText] = useState('');
  const [search, setSearch] = useState<string | null>(null);
  const found = useQuery({
    queryKey: queryKeys.diagnoses.search(search ?? ''),
    queryFn: () => getApiClient().get<Diagnosis[]>(diagnosesPath(search ?? '')),
    enabled: search !== null,
  });

  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-1 flex-col gap-1">
          Buscar diagnóstico por código o nombre
          <input
            type="search"
            name="diagnosisSearch"
            value={text}
            maxLength={DIAGNOSIS_SEARCH_MAX_LENGTH}
            disabled={disabled}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              // Enter searches here instead of submitting the whole form.
              if (event.key === 'Enter') {
                event.preventDefault();
                setSearch(text);
              }
            }}
            className="rounded border px-3 py-2"
          />
        </label>
        <button
          type="button"
          disabled={disabled}
          onClick={() => setSearch(text)}
          className="rounded border px-3 py-2 disabled:opacity-60"
        >
          Buscar diagnóstico
        </button>
      </div>
      {notice}
      {found.isError && (
        <p role="alert" className="text-red-700">
          No se pudo cargar el catálogo de diagnósticos.
        </p>
      )}
      {found.data &&
        (found.data.length === 0 ? (
          <p>No hay diagnósticos que coincidan con la búsqueda.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {found.data.map((diagnosis) => {
              const chosen = isChosen(diagnosis);
              return (
                <li
                  key={diagnosis.code}
                  className="flex flex-wrap items-center gap-3"
                >
                  <span>{diagnosisLabel(diagnosis)}</span>
                  <button
                    type="button"
                    disabled={disabled || chosen || isBlocked}
                    aria-label={`${chooseLabel} ${diagnosisLabel(diagnosis)}`}
                    onClick={() => onChoose(diagnosis)}
                    className="rounded border px-3 py-1 disabled:opacity-60"
                  >
                    {chosen ? chosenLabel : chooseLabel}
                  </button>
                </li>
              );
            })}
          </ul>
        ))}
    </>
  );
}
