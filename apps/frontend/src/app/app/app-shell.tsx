'use client';

/* global HTMLElement */

import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { ROLE_LABELS } from '@/lib/accounts';
import { visibleNavItems } from '@/lib/navigation';
import { LOGOUT_UNCONFIRMED_MESSAGE, shellView } from '@/lib/session-shell';
import { useAuthStore } from '@/stores/auth-store';
import { LoginScreen } from './login-screen';
import { SideMenuSlot } from './side-menu';
import { NinaLogo } from './nina-mark';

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
      <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center p-6">
        <div className="card flex flex-col gap-4">
          <h1 className="text-xl font-semibold">
            No se pudo comprobar la sesión
          </h1>
          <p role="alert">Revisa la conexión y vuelve a intentarlo.</p>
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              setRestoreFailed(false);
              setAttempt((count) => count + 1);
            }}
          >
            Reintentar
          </button>
        </div>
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
  const [menuSlot, setMenuSlot] = useState<HTMLElement | null>(null);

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
    <div className="min-h-screen lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]">
      <header className="flex flex-col gap-3 border-b bg-white p-3 lg:sticky lg:top-0 lg:h-screen lg:overflow-y-auto lg:border-b-0 lg:border-r">
        <NinaLogo className="self-start px-3 text-3xl" />
        <nav aria-label="Principal">
          <ul className="flex flex-wrap gap-1 lg:flex-col">
            {visibleNavItems(account?.role).map((item) => (
              <li key={item.href}>
                <a
                  href={item.href}
                  aria-current={pathname === item.href ? 'page' : undefined}
                  className="nav-link"
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div ref={setMenuSlot} />
        <div className="flex flex-wrap items-center gap-2 lg:mt-auto lg:flex-col lg:items-start">
          {account && (
            <span className="px-3 text-sm text-gray-600 [overflow-wrap:anywhere]">
              {account.username} · {ROLE_LABELS[account.role]}
            </span>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void signOut()}
            className="btn-secondary px-3 py-1"
          >
            Cerrar sesión
          </button>
        </div>
      </header>
      <div className="min-w-0">
        {message && (
          <p role="alert" className="px-4 pt-4 text-red-700 lg:px-8">
            {message}
          </p>
        )}
        <main className="mx-auto w-full max-w-7xl px-4 py-6 lg:px-8">
          <SideMenuSlot.Provider value={menuSlot}>
            {children}
          </SideMenuSlot.Provider>
        </main>
      </div>
    </div>
  );
}
