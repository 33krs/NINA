'use client';

import { useState } from 'react';
import { OPTION_LIMIT, matchingOptions } from '@/lib/live-search';
import { SearchCombobox } from './search-combobox';

/**
 * Chooses one of a list already loaded, such as the articles, by typing part of
 * its name. The box shows the chosen one; a text left without choosing goes
 * back to it, and an emptied box chooses none.
 */
export function OptionCombobox({
  label,
  name,
  value,
  options,
  disabled,
  empty = 'No hay coincidencias.',
  onChange,
}: Readonly<{
  label: string;
  name: string;
  value: string;
  options: readonly (readonly [string, string])[];
  disabled?: boolean;
  empty?: string;
  onChange: (value: string) => void;
}>) {
  // What is being typed; none shows the chosen option.
  const [typed, setTyped] = useState<string | null>(null);
  const chosen = options.find(([key]) => key === value)?.[1] ?? '';
  const matches = matchingOptions(options, typed ?? '');
  return (
    <SearchCombobox
      label={label}
      name={name}
      text={typed ?? chosen}
      disabled={disabled}
      openOnFocus
      options={matches
        .slice(0, OPTION_LIMIT)
        .map(([key, text]) => ({ key, label: text }))}
      empty={empty}
      more={
        matches.length > OPTION_LIMIT &&
        `Se muestran ${OPTION_LIMIT} de ${matches.length}: sigue escribiendo.`
      }
      onText={(text) => {
        setTyped(text);
        if (text === '' && value !== '') onChange('');
      }}
      onChoose={(key) => {
        setTyped(null);
        onChange(key);
      }}
      onLeave={() => setTyped(null)}
    />
  );
}
