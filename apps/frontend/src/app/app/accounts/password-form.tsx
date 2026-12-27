'use client';

import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import {
  accountPasswordPath,
  passwordError,
  setPasswordFailureMessage,
  type Account,
} from '@/lib/accounts';
import { getApiClient } from '@/lib/api';

/** A new password for one account; the old one is not needed. */
export function PasswordForm({
  account,
  onDone,
  onCancel,
}: Readonly<{ account: Account; onDone: () => void; onCancel: () => void }>) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const change = useMutation({
    mutationFn: (value: string) =>
      getApiClient().put<Account>(accountPasswordPath(account.id), {
        password: value,
      }),
    onSuccess: onDone,
  });

  return (
    <form
      noValidate
      className="flex w-full flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (change.isPending) return;
        const refused = passwordError(password);
        setError(refused);
        if (!refused) change.mutate(password);
      }}
    >
      <label className="flex flex-col gap-1">
        Nueva contraseña de {account.username}
        <input
          autoFocus
          name="newPassword"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={password}
          readOnly={change.isPending}
          aria-invalid={error ? true : undefined}
          onChange={(event) => {
            setPassword(event.target.value);
            setError(undefined);
          }}
          className="rounded border px-3 py-2"
        />
      </label>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {change.isError && (
        <p role="alert" className="text-red-700">
          {setPasswordFailureMessage(change.error)}
        </p>
      )}
      <span className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={change.isPending}
          className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
        >
          {change.isPending ? 'Guardando…' : 'Guardar contraseña'}
        </button>
        <button
          type="button"
          disabled={change.isPending}
          onClick={onCancel}
          className="rounded border px-3 py-2"
        >
          Cancelar
        </button>
      </span>
    </form>
  );
}
