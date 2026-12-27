'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { canonicalUsername, passwordError } from '@/lib/accounts';
import { getApiClient } from '@/lib/api';
import { SubmissionUnconfirmedError } from '@/lib/api-client';
import {
  courseDocument,
  courseKey,
  courseNames,
  courseNamesError,
  courseRowErrors,
  courseText,
  createCourseFailureMessage,
  createdByLostAttempt,
  takenRows,
  type CourseRow,
} from '@/lib/course';
import { queryKeys } from '@/lib/query-keys';
import { PrintButton } from '../print-button';

/** A row keeps its id while others are removed around it. */
type Row = CourseRow & { id: number };

/**
 * A whole class at once: the names are pasted, the user names proposed and
 * checked on screen, and the accounts created together or not at all. Only the
 * user name is kept, so the list with the names is there until it is closed.
 */
export function CourseForm({ onCreated }: Readonly<{ onCreated: () => void }>) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [names, setNames] = useState('');
  const [password, setPassword] = useState('');
  const [namesError, setNamesError] = useState<string>();
  const [secretError, setSecretError] = useState<string>();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [created, setCreated] = useState<CourseRow[] | null>(null);
  const [copied, setCopied] = useState('');
  // The list of an attempt whose answer was lost: it may have been saved.
  const lost = useRef<string>(undefined);

  const propose = useMutation({
    mutationFn: (list: string[]) =>
      getApiClient().post<CourseRow[]>('/accounts/course-proposal', {
        names: list,
      }),
    onSuccess: (proposed) =>
      setRows(proposed.map((row, id) => ({ ...row, id }))),
  });

  const showCreated = (list: Row[]) => {
    setCreated(
      list.map(({ name, username }) => ({
        name,
        username: canonicalUsername(username),
      })),
    );
    setRows(null);
    onCreated();
  };

  const create = useMutation({
    mutationFn: (list: Row[]) =>
      getApiClient().post<unknown>('/accounts/course', {
        usernames: list.map((row) => row.username),
        password,
      }),
    onSuccess: (_accounts, list) => showCreated(list),
    onError: (error, list) => {
      if (createdByLostAttempt(error, list, lost.current))
        return showCreated(list);
      if (error instanceof SubmissionUnconfirmedError)
        lost.current = courseKey(list);
      setErrors(
        Object.fromEntries(
          takenRows(error).map((index) => [
            list[index]?.id,
            'Ese usuario ya existe.',
          ]),
        ),
      );
    },
    // Read again either way: after an unconfirmed answer they may exist.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.accounts.lists() }),
  });

  const close = () => {
    setOpen(false);
    setNames('');
    setPassword('');
    setRows(null);
    setCreated(null);
    setErrors({});
    setCopied('');
    lost.current = undefined;
    propose.reset();
    create.reset();
  };

  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="self-start rounded border px-3 py-2"
      >
        Crear curso
      </button>
    );

  async function copy(list: CourseRow[]) {
    try {
      await globalThis.navigator.clipboard.writeText(courseText(list));
      setCopied('Lista copiada.');
    } catch {
      setCopied('No se pudo copiar. Selecciónala y cópiala a mano.');
    }
  }

  return (
    <section aria-label="Crear curso" className="flex w-full flex-col gap-3">
      <h2 className="text-lg font-medium">Crear curso</h2>
      {created ? (
        <>
          <p role="status" className="text-green-800">
            Se crearon {created.length} cuentas. Copia o imprime la lista antes
            de cerrarla: los nombres no se guardan.
          </p>
          <ul
            aria-label="Cuentas del curso"
            className="divide-y rounded border"
          >
            {created.map((row) => (
              <li
                key={row.username}
                className="flex flex-wrap justify-between gap-x-3 px-3 py-1"
              >
                <span>{row.name}</span>
                <span className="font-medium break-all">{row.username}</span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-start gap-2">
            <button
              type="button"
              onClick={() => void copy(created)}
              className="rounded border px-3 py-1"
            >
              Copiar lista
            </button>
            <PrintButton
              label="Imprimir"
              name="Imprimir las cuentas del curso"
              documents={() => [courseDocument(created)]}
            />
            <button
              type="button"
              onClick={close}
              className="rounded border px-3 py-1"
            >
              Listo
            </button>
          </div>
          <p role="status">{copied}</p>
        </>
      ) : rows ? (
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (create.isPending || rows.length === 0) return;
            const refused = courseRowErrors(rows);
            setErrors(
              Object.fromEntries(
                rows.flatMap((row, index) =>
                  refused[index] ? [[row.id, refused[index]]] : [],
                ),
              ),
            );
            create.reset();
            if (!refused.some(Boolean)) create.mutate(rows);
          }}
        >
          <p>Revisa los usuarios antes de crearlos.</p>
          <ul className="flex flex-col divide-y rounded border">
            {rows.map((row) => (
              <li key={row.id} className="flex flex-col gap-1 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  {/* Wraps to its own line where the fields leave it no room. */}
                  <span className="min-w-0 grow basis-40 break-words">
                    {row.name}
                  </span>
                  <input
                    name="courseUsername"
                    aria-label={`Usuario de ${row.name}`}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={row.username}
                    readOnly={create.isPending}
                    aria-invalid={errors[row.id] ? true : undefined}
                    onChange={(event) => {
                      setRows(
                        rows.map((other) =>
                          other.id === row.id
                            ? { ...other, username: event.target.value }
                            : other,
                        ),
                      );
                      setErrors({ ...errors, [row.id]: '' });
                    }}
                    className="min-w-0 rounded border px-2 py-1"
                  />
                  <button
                    type="button"
                    disabled={create.isPending}
                    aria-label={`Quitar a ${row.name}`}
                    onClick={() =>
                      setRows(rows.filter((other) => other.id !== row.id))
                    }
                    className="rounded border px-3 py-1"
                  >
                    Quitar
                  </button>
                </div>
                {errors[row.id] && (
                  <p className="text-sm text-red-700">{errors[row.id]}</p>
                )}
              </li>
            ))}
          </ul>
          {create.isError && (
            <p role="alert" className="text-red-700">
              {createCourseFailureMessage(create.error)}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={create.isPending || rows.length === 0}
              className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
            >
              {create.isPending
                ? 'Creando…'
                : `Crear ${rows.length} ${rows.length === 1 ? 'cuenta' : 'cuentas'}`}
            </button>
            <button
              type="button"
              disabled={create.isPending}
              onClick={() => {
                setRows(null);
                setErrors({});
                create.reset();
              }}
              className="rounded border px-3 py-2"
            >
              Volver a la lista de nombres
            </button>
          </div>
        </form>
      ) : (
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (propose.isPending) return;
            const list = courseNames(names);
            const badNames = courseNamesError(list);
            const badSecret = passwordError(password);
            setNamesError(badNames);
            setSecretError(badSecret);
            if (!badNames && !badSecret) propose.mutate(list);
          }}
        >
          <label className="flex flex-col gap-1">
            Nombres, uno por línea
            <textarea
              name="courseNames"
              rows={6}
              value={names}
              readOnly={propose.isPending}
              aria-invalid={namesError ? true : undefined}
              onChange={(event) => {
                setNames(event.target.value);
                setNamesError(undefined);
              }}
              className="rounded border px-3 py-2"
            />
          </label>
          {namesError && <p className="text-sm text-red-700">{namesError}</p>}
          <label className="flex flex-col gap-1">
            Contraseña para todo el curso
            <input
              name="coursePassword"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={password}
              readOnly={propose.isPending}
              aria-invalid={secretError ? true : undefined}
              onChange={(event) => {
                setPassword(event.target.value);
                setSecretError(undefined);
              }}
              className="rounded border px-3 py-2"
            />
          </label>
          {secretError && <p className="text-sm text-red-700">{secretError}</p>}
          {propose.isError && (
            <p role="alert" className="text-red-700">
              No se pudieron proponer los usuarios. Inténtalo de nuevo.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={propose.isPending}
              className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
            >
              Proponer usuarios
            </button>
            {/* A proposal still on its way would refill the closed form. */}
            <button
              type="button"
              disabled={propose.isPending}
              onClick={close}
              className="rounded border px-3 py-2 disabled:opacity-60"
            >
              Cancelar
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
