/* global HTMLInputElement */
'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import {
  createAccountFailureMessage,
  usernameTaken,
  validateAccountForm,
  type Account,
  type AccountFormErrors,
  type AccountFormValues,
} from '@/lib/accounts';
import { getApiClient } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';

const EMPTY: AccountFormValues = { username: '', password: '' };

/**
 * One student at a time. The password is shown: whoever creates the account
 * has to hand it to the student.
 */
export function AccountCreateForm({
  onCreated,
}: Readonly<{ onCreated: () => void }>) {
  const queryClient = useQueryClient();
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState<AccountFormErrors>({});
  const [created, setCreated] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const create = useMutation({
    mutationFn: (input: AccountFormValues) =>
      getApiClient().post<Account>('/accounts', input),
    onSuccess: (account) => {
      setValues(EMPTY);
      setCreated(account.username);
      onCreated();
    },
    onError: (error) => {
      if (usernameTaken(error))
        setErrors({ username: createAccountFailureMessage(error) });
    },
    // Read again either way: after an unconfirmed answer the account may exist.
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.accounts.lists(),
      });
      first.current?.focus();
    },
  });

  function field(name: keyof AccountFormValues, label: string) {
    const error = errors[name];
    const id = name === 'username' ? 'accountUsername' : 'accountPassword';
    return (
      <label className="flex flex-col gap-1">
        {label}
        <input
          ref={name === 'username' ? first : undefined}
          name={id}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={values[name]}
          readOnly={create.isPending}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => {
            setValues({ ...values, [name]: event.target.value });
            setErrors({ ...errors, [name]: undefined });
            setCreated(null);
          }}
          className="rounded border px-3 py-2"
        />
        {error && (
          <span id={`${id}-error`} className="text-sm text-red-700">
            {error}
          </span>
        )}
      </label>
    );
  }

  return (
    <form
      noValidate
      className="flex w-full max-w-md flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (create.isPending) return;
        setCreated(null);
        create.reset();
        const result = validateAccountForm(values);
        setErrors(result.ok ? {} : result.errors);
        if (result.ok) create.mutate(result.input);
      }}
    >
      <h2 className="text-lg font-medium">Nuevo estudiante</h2>
      {field('username', 'Usuario')}
      {field('password', 'Contraseña')}
      <button
        type="submit"
        disabled={create.isPending}
        className="self-start rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
      >
        {create.isPending ? 'Creando…' : 'Crear cuenta'}
      </button>
      {create.isError && !usernameTaken(create.error) && (
        <p role="alert" className="text-red-700">
          {createAccountFailureMessage(create.error)}
        </p>
      )}
      <p role="status" className="text-green-800">
        {created && `Cuenta creada: ${created}.`}
      </p>
    </form>
  );
}
