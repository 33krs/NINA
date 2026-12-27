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
import { useLiveSearch } from '@/lib/use-live-search';
import { SearchCombobox } from '../search-combobox';

/**
 * Finds a diagnosis of the catalog by its code or its name while it is typed.
 * What choosing means (add to a list, pick the only one) is the caller's: it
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

  return (
    <>
      <SearchCombobox
        label="Buscar diagnóstico por código o nombre"
        name="diagnosisSearch"
        text={text}
        maxLength={DIAGNOSIS_SEARCH_MAX_LENGTH}
        disabled={disabled || isBlocked}
        options={matches?.map((diagnosis) => {
          const chosen = isChosen(diagnosis);
          return {
            key: diagnosis.code,
            label: `${diagnosisLabel(diagnosis)}${chosen ? ' (ya elegido)' : ''}`,
            disabled: chosen,
          };
        })}
        searching={search === null || found.isPending}
        failed={search !== null && found.isError}
        onRetry={() => void found.refetch()}
        empty="No hay diagnósticos que coincidan con la búsqueda."
        onText={setText}
        onChoose={(code) => {
          const diagnosis = matches?.find((item) => item.code === code);
          if (!diagnosis) return;
          setText('');
          onChoose(diagnosis);
        }}
      />
      {notice}
    </>
  );
}
