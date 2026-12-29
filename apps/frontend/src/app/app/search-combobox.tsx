'use client';

import { useId, useState, type ReactNode } from 'react';
import { liveQuery, movedOption } from '@/lib/live-search';

/** One match: what it says, and whether it can be chosen. */
export interface ComboboxOption {
  key: string;
  label: string;
  disabled?: boolean;
}

/**
 * A text box that offers matches while it is typed in, as a list under it. The
 * arrow keys walk the list, Enter or a click chooses and Escape closes it. The
 * caller owns the text and finds the matches; Enter never submits the form
 * around it.
 */
export function SearchCombobox({
  label,
  name,
  text,
  maxLength,
  disabled = false,
  options,
  searching = false,
  failed = false,
  onRetry,
  empty,
  more,
  openOnFocus = false,
  onText,
  onChoose,
  onLeave,
}: Readonly<{
  label: string;
  name: string;
  text: string;
  maxLength?: number;
  disabled?: boolean;
  /** Undefined while there is nothing to offer yet. */
  options: readonly ComboboxOption[] | undefined;
  searching?: boolean;
  failed?: boolean;
  onRetry?: () => void;
  /** Said when nothing matches. */
  empty: string;
  /** Said under the matches, such as how many are left out. */
  more?: ReactNode;
  /** Offers the whole list before anything is typed. */
  openOnFocus?: boolean;
  onText: (text: string) => void;
  onChoose: (key: string) => void;
  onLeave?: () => void;
}>) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  // By key, not position: other matches never inherit the marked place.
  const [marked, setMarked] = useState<string | null>(null);
  const shown = open && !disabled && (openOnFocus || liveQuery(text) !== null);
  const offered = shown && !failed ? (options ?? []) : [];
  const active = offered.findIndex(({ key }) => key === marked);

  const choose = (option: ComboboxOption) => {
    if (option.disabled) return;
    setOpen(false);
    setMarked(null);
    onChoose(option.key);
  };

  return (
    <div className="relative flex w-full min-w-0 max-w-xl flex-col gap-1">
      <label className="flex min-w-0 flex-col gap-1">
        {label}
        <input
          type="text"
          role="combobox"
          name={name}
          value={text}
          maxLength={maxLength}
          disabled={disabled}
          autoComplete="off"
          aria-expanded={offered.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            active >= 0 ? `${listId}-${active}` : undefined
          }
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onBlur={() => {
            setOpen(false);
            setMarked(null);
            onLeave?.();
          }}
          onChange={(event) => {
            setOpen(true);
            setMarked(null);
            onText(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setOpen(true);
              const next = movedOption(active, event.key, offered.length);
              setMarked(offered[next]?.key ?? null);
              globalThis.document
                .getElementById(`${listId}-${next}`)
                ?.scrollIntoView({ block: 'nearest' });
            } else if (event.key === 'Enter') {
              event.preventDefault();
              if (active >= 0) choose(offered[active]);
            } else if (event.key === 'Escape') setOpen(false);
          }}
          className="w-full min-w-0 rounded border px-3 py-2"
        />
      </label>
      {/* Pressing inside must not blur the box before the click lands. */}
      <div
        className={
          shown
            ? 'absolute inset-x-0 top-full z-20 mt-1 rounded border bg-white text-left shadow-md'
            : 'hidden'
        }
        onMouseDown={(event) => event.preventDefault()}
      >
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          className="max-h-64 overflow-y-auto"
        >
          {offered.map((option, index) => (
            <li
              key={option.key}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              aria-disabled={option.disabled || undefined}
              onClick={() => choose(option)}
              className="cursor-pointer px-3 py-2 [overflow-wrap:anywhere] hover:bg-blue-50 aria-disabled:cursor-default aria-disabled:text-gray-500 aria-selected:bg-blue-100"
            >
              {option.label}
            </li>
          ))}
        </ul>
        {shown && failed ? (
          <div role="alert" className="flex flex-col items-start gap-2 p-3">
            <p className="text-red-700">No se pudo buscar.</p>
            {onRetry && (
              <button type="button" onClick={onRetry} className="btn-secondary">
                Reintentar
              </button>
            )}
          </div>
        ) : (
          shown && (
            <div role="status">
              {searching && offered.length === 0 && (
                <p className="px-3 py-2">Buscando…</p>
              )}
              {!searching && options?.length === 0 && (
                <p className="px-3 py-2">{empty}</p>
              )}
              {offered.length > 0 && more && (
                <p className="border-t px-3 py-2 text-sm text-gray-600">
                  {more}
                </p>
              )}
            </div>
          )
        )}
      </div>
    </div>
  );
}
