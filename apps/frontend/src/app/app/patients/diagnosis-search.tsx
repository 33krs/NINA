'use client';

import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { getApiClient } from '@/lib/api';
import {
  DIAGNOSIS_SEARCH_LIMIT,
  MAX_WRITTEN_DIAGNOSIS,
  diagnosesPath,
  diagnosisKey,
  diagnosisLabel,
  writtenDiagnosis,
  type Diagnosis,
} from '@/lib/diagnoses';
import { queryKeys } from '@/lib/query-keys';
import { useLiveSearch } from '@/lib/use-live-search';
import { SearchCombobox } from '../search-combobox';

/**
 * Finds a diagnosis of the catalog by its code or its name while it is typed,
 * and offers what was typed as one written by hand. What choosing means (add to a list, pick the only one) is the caller's: it
 * says which ones are already chosen and when none can be.
 */
export function DiagnosisSearch({
  disabled,
  isChosen,
  isBlocked = false,
  notice,
  onChoose,
}: Readonly<{
  disabled: boolean;
  isChosen: (diagnosis: Diagnosis) => boolean;
  /** None can be chosen, such as with a full list. */
  isBlocked?: boolean;
  /** Shown under the search. */
  notice?: ReactNode;
  onChoose: (diagnosis: Diagnosis) => void;
}>) {
  const [text, setText] = useState('');
  const search = useLiveSearch(text);
  const found = useQuery({
    queryKey: queryKeys.diagnoses.search(search ?? ''),
    queryFn: () => getApiClient().get<Diagnosis[]>(diagnosesPath(search ?? '')),
    enabled: search !== null,
  });
  const matches = search === null ? undefined : found.data;
  const written =
    search === null || !matches ? null : writtenDiagnosis(search, matches);
  const offered = matches && written ? [...matches, written] : matches;
  const optionLabel = (diagnosis: Diagnosis) =>
    diagnosis === written
      ? `Agregar «${diagnosis.name}» tal como está escrito`
      : diagnosisLabel(diagnosis);

  return (
    <>
      <SearchCombobox
        label="Buscar diagnóstico por código o nombre"
        name="diagnosisSearch"
        text={text}
        maxLength={MAX_WRITTEN_DIAGNOSIS}
        disabled={disabled || isBlocked}
        options={offered?.map((diagnosis) => {
          const chosen = isChosen(diagnosis);
          return {
            key: diagnosisKey(diagnosis),
            label: `${optionLabel(diagnosis)}${chosen ? ' (ya elegido)' : ''}`,
            disabled: chosen,
          };
        })}
        searching={search === null || found.isPending}
        failed={search !== null && found.isError}
        onRetry={() => void found.refetch()}
        empty="No hay diagnósticos que coincidan con la búsqueda."
        more={
          written && matches?.length === 0
            ? 'No hay diagnósticos que coincidan con la búsqueda.'
            : matches?.length === DIAGNOSIS_SEARCH_LIMIT
              ? `Se muestran las primeras ${DIAGNOSIS_SEARCH_LIMIT}: escribe más para acotar la búsqueda.`
              : undefined
        }
        onText={setText}
        onChoose={(key) => {
          const diagnosis = offered?.find((item) => diagnosisKey(item) === key);
          if (!diagnosis) return;
          setText('');
          onChoose(diagnosis);
        }}
      />
      {notice}
    </>
  );
}
