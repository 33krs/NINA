/* global HTMLFormElement, HTMLInputElement, FormData */
'use client';

import { useState, type FormEvent } from 'react';
import {
  recheckSession,
  signIn,
  type SignInFailure,
} from '@/lib/session-shell';
import { useAuthStore } from '@/stores/auth-store';

/** Signs in through POST /auth/login; the shell takes over once the account is confirmed. */
export function LoginScreen() {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<SignInFailure | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const username = String(data.get('username') ?? '');
    const password = String(data.get('password') ?? '');
    const passwordInput = form.elements.namedItem('password');
    if (passwordInput instanceof HTMLInputElement) passwordInput.value = '';
    if (!username || !password) return;
    setBusy(true);
    setFailure(null);
    // On success the shell replaces this screen, so there is nothing to update.
    setFailure(await signIn(useAuthStore, username, password));
    setBusy(false);
  }

  /** The login may have created the session: ask again, without the password. */
  async function recheck() {
    setBusy(true);
    setFailure(null);
    setFailure(await recheckSession(useAuthStore));
    setBusy(false);
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 p-6">
      <h1 className="text-2xl font-semibold">NINA</h1>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => void submit(event)}
      >
        <h2 className="text-lg font-medium">Iniciar sesión</h2>
        <label className="flex flex-col gap-1">
          Usuario
          <input
            name="username"
            autoComplete="username"
            required
            disabled={busy}
            className="rounded border px-3 py-2"
          />
        </label>
        <label className="flex flex-col gap-1">
          Contraseña
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
            disabled={busy}
            className="rounded border px-3 py-2"
          />
        </label>
        <button
          type="submit"
          disabled={busy}
          className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
        >
          Ingresar
        </button>
        {failure && (
          <p role="alert" className="text-red-700">
            {failure.message}
          </p>
        )}
        {failure?.canRecheck && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void recheck()}
            className="rounded border px-3 py-2 disabled:opacity-60"
          >
            Comprobar sesión
          </button>
        )}
      </form>
    </main>
  );
}
