'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { ROLE_LABELS } from '@/lib/accounts';
import { visibleNavItems } from '@/lib/navigation';
import { LOGOUT_UNCONFIRMED_MESSAGE, shellView } from '@/lib/session-shell';
import { useAuthStore } from '@/stores/auth-store';
import { LoginScreen } from './login-screen';

/** The one centred column that the menu and every screen share. */
const COLUMN = 'mx-auto w-full max-w-6xl px-6';

/**
 * Asks the API who is signed in, then shows the login screen or the
 * application. Navigation links are plain anchors on purpose: the API serves
 * only the listed HTML pages, not the payload files a client-side navigation
 * of the static export would request, so each page is a full page load.
 */
export function AppShell({ children }: Readonly<{ children: ReactNode }>) {
  const status = useAuthStore((state) => state.status);
  const restore = useAuthStore((state) => state.restore);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    restore().then(
      () => current && setRestoreFailed(false),
      () => current && setRestoreFailed(true),
    );
    return () => {
      current = false;
    };
  }, [restore, attempt]);

  const view = shellView(status, restoreFailed);
  if (view === 'loading')
    return (
      <p role="status" className="p-6">
        Cargando…
      </p>
    );
  if (view === 'unavailable')
    return (
      <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-4 p-6">
        <h1 className="text-xl font-semibold">
          No se pudo comprobar la sesión
        </h1>
        <p role="alert">Revisa la conexión y vuelve a intentarlo.</p>
        <button
          type="button"
          className="rounded bg-blue-700 px-3 py-2 text-white"
          onClick={() => {
            setRestoreFailed(false);
            setAttempt((count) => count + 1);
          }}
        >
          Reintentar
        </button>
      </main>
    );
  if (view === 'login') return <LoginScreen />;
  return <SignedInShell>{children}</SignedInShell>;
}

function SignedInShell({ children }: Readonly<{ children: ReactNode }>) {
  const account = useAuthStore((state) => state.account);
  const logout = useAuthStore((state) => state.logout);
  const pathname = usePathname();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function signOut() {
    setBusy(true);
    setMessage('');
    try {
      await logout();
    } catch {
      // The session may still be valid, so the account stays signed in.
      setMessage(LOGOUT_UNCONFIRMED_MESSAGE);
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen">
      <header className="border-b">
        <div
          className={`${COLUMN} flex flex-wrap items-center justify-between gap-4 py-3`}
        >
          <div className="flex flex-wrap items-center gap-6">
            <strong>NINA</strong>
            <nav aria-label="Principal">
              <ul className="flex gap-4">
                {visibleNavItems(account?.role).map((item) => (
                  <li key={item.href}>
                    <a
                      href={item.href}
                      aria-current={pathname === item.href ? 'page' : undefined}
                      className={pathname === item.href ? 'font-semibold' : ''}
                    >
                      {item.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
          <div className="flex items-center gap-4">
            {account && (
              <span>
                {account.username} · {ROLE_LABELS[account.role]}
              </span>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void signOut()}
              className="rounded border px-3 py-1 disabled:opacity-60"
            >
              Cerrar sesión
            </button>
          </div>
        </div>
      </header>
      {message && (
        <p role="alert" className={`${COLUMN} py-2 text-red-700`}>
          {message}
        </p>
      )}
      <main className={`${COLUMN} py-6`}>{children}</main>
    </div>
  );
}
