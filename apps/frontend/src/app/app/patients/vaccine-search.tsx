'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import {
  MAX_VACCINE,
  VACCINES_PATH,
  searchVaccines,
  writtenVaccine,
  type Vaccine,
} from '@/lib/vaccines';
import { SearchCombobox } from '../search-combobox';

/**
 * Finds a vaccine of the catalogue by its code or its name while it is typed,
 * and offers what was typed as one written by hand. The catalogue is short, so
 * it is read once and offered whole before anything is typed.
 */
export function VaccineSearch({
  disabled,
  onChoose,
}: Readonly<{ disabled: boolean; onChoose: (vaccine: Vaccine) => void }>) {
  const [text, setText] = useState('');
  const catalog = useQuery({
    queryKey: queryKeys.vaccines.catalog(),
    queryFn: () => getApiClient().get<Vaccine[]>(VACCINES_PATH),
    staleTime: Infinity,
  });
  const matches = catalog.data && searchVaccines(catalog.data, text);
  const written = catalog.data ? writtenVaccine(text, catalog.data) : null;
  const offered = matches && written ? [...matches, written] : matches;
  const none = 'No hay vacunas que coincidan con la búsqueda.';

  return (
    <SearchCombobox
      label="Buscar vacuna por código o nombre"
      name="vaccineSearch"
      text={text}
      maxLength={MAX_VACCINE}
      disabled={disabled}
      openOnFocus
      options={offered?.map((vaccine) => ({
        key: vaccine.code,
        label:
          vaccine === written
            ? `Agregar «${vaccine.name}» tal como está escrito`
            : `${vaccine.name} · ${vaccine.when}`,
      }))}
      searching={catalog.isPending}
      failed={catalog.isError}
      onRetry={() => void catalog.refetch()}
      empty={none}
      more={written && matches?.length === 0 ? none : undefined}
      onText={setText}
      onChoose={(code) => {
        const vaccine = offered?.find((entry) => entry.code === code);
        if (!vaccine) return;
        setText('');
        onChoose(vaccine);
      }}
    />
  );
}
