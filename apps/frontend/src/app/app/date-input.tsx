'use client';

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
} from 'react';
import {
  caretAfterDigits,
  dateFromText,
  dateToText,
  editDate,
  maskDate,
} from '@/lib/date-input';

/**
 * A day typed as DD-MM-AAAA, or picked from the browser's own calendar. The
 * value is year-month-day, as a native date input has it, but the caller only
 * hears of a whole day or of none, never of a year half typed. While the text
 * is not a day, its form is not submitted: it would count as left blank.
 */
export function DateInput({
  value,
  onChange,
  min,
  max,
  disabled,
  className = 'rounded border px-3 py-2',
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
  ...rest
}: Readonly<
  Omit<
    InputHTMLAttributes<globalThis.HTMLInputElement>,
    'type' | 'value' | 'onChange' | 'min' | 'max'
  > & {
    value: string;
    onChange: (date: string) => void;
    min?: string;
    max?: string;
  }
>) {
  const errorId = useId();
  const input = useRef<globalThis.HTMLInputElement>(null);
  const picker = useRef<globalThis.HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  const [text, setText] = useState(() => dateToText(value));
  const [told, setTold] = useState(value);
  const [left, setLeft] = useState(false);

  // Another value from the caller, not the one just told, replaces the text.
  if (value !== told) {
    setTold(value);
    setText(dateToText(value));
    setLeft(false);
  }

  const unfinished = text !== '' && dateFromText(text) === null;
  const showError = unfinished && left;

  useLayoutEffect(() => {
    if (caret.current === null) return;
    input.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [text]);

  useEffect(() => {
    const field = input.current;
    const form = field?.form;
    if (!unfinished || !field || !form) return;
    const refuse = (event: globalThis.Event) => {
      event.preventDefault();
      event.stopPropagation();
      setLeft(true);
      field.focus();
    };
    form.addEventListener('submit', refuse, true);
    return () => form.removeEventListener('submit', refuse, true);
  }, [unfinished]);

  const tell = (next: string) => {
    setText(next);
    const date = dateFromText(next) ?? '';
    if (date === told) return;
    setTold(date);
    onChange(date);
  };

  return (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="relative flex min-w-0">
        <input
          {...rest}
          ref={input}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="DD-MM-AAAA"
          value={text}
          disabled={disabled}
          aria-invalid={invalid || showError || undefined}
          aria-describedby={
            [describedBy, showError ? errorId : null]
              .filter(Boolean)
              .join(' ') || undefined
          }
          onChange={(event) => {
            const { value: typed, selectionStart } = event.target;
            const at = selectionStart ?? typed.length;
            const next = editDate(typed, at);
            // Typing at the end stays at the end, separators included.
            if (at < typed.length && next !== typed)
              caret.current = caretAfterDigits(
                next,
                typed.slice(0, at).replace(/\D/g, '').length,
              );
            tell(next);
          }}
          onBlur={() => {
            tell(maskDate(text));
            setLeft(true);
          }}
          onFocus={() => setLeft(false)}
          className={`w-full min-w-36 pr-10 ${className}`}
        />
        {/* A second way in for the mouse: the text already takes any day. */}
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          title="Abrir calendario"
          disabled={disabled}
          onClick={() => {
            if (!picker.current) return;
            picker.current.value = dateFromText(text) ?? '';
            try {
              picker.current.showPicker();
            } catch {
              input.current?.focus();
            }
          }}
          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center disabled:opacity-60"
        >
          <svg
            viewBox="0 0 20 20"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          >
            <rect x="3" y="4.5" width="14" height="12.5" rx="2" />
            <path d="M3 8.5h14M7 2.5v4M13 2.5v4" />
          </svg>
        </button>
        <input
          ref={picker}
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          min={min}
          max={max}
          disabled={disabled}
          onChange={(event) => tell(dateToText(event.target.value))}
          className="pointer-events-none absolute bottom-0 right-0 h-px w-px opacity-0"
        />
      </span>
      {showError && (
        <span id={errorId} role="alert" className="text-sm text-red-700">
          Escribe la fecha completa, por ejemplo 15-08-1990.
        </span>
      )}
    </span>
  );
}
