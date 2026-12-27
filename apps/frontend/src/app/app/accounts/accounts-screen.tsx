'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ROLE_LABELS,
  accountsPath,
  managesAccounts,
  setsPasswords,
  type Account,
} from '@/lib/accounts';
import { getApiClient } from '@/lib/api';
import { formatDateTime } from '@/lib/patient-record';
import { pageSummary } from '@/lib/patients';
import { queryKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/stores/auth-store';
import { Pager } from '../patients/pager';
import { useKeptPage } from '../patients/use-kept-page';
import { AccountCreateForm } from './account-create-form';
import { CourseForm } from './course-form';
import { PasswordForm } from './password-form';

/** Where administrators and instructors give students their accounts. */
export function AccountsScreen() {
  const role = useAuthStore((state) => state.account?.role);
  const [page, setPage] = useState(1);
  return (
    <section className="mx-auto flex w-full max-w-xl flex-col gap-6">
      <h1 className="text-2xl font-semibold">Cuentas</h1>
      {managesAccounts(role) ? (
        <>
          <AccountCreateForm onCreated={() => setPage(1)} />
          <CourseForm onCreated={() => setPage(1)} />
          <AccountList
            page={page}
            onPage={setPage}
            changesPasswords={setsPasswords(role)}
          />
        </>
      ) : (
        <p>No tienes acceso a esta página.</p>
      )}
    </section>
  );
}

function AccountList({
  page,
  onPage,
  changesPasswords,
}: Readonly<{
  page: number;
  onPage: (page: number) => void;
  changesPasswords: boolean;
}>) {
  // The account whose password is being set, and the one just set.
  const [changing, setChanging] = useState<string | null>(null);
  const [changed, setChanged] = useState<string | null>(null);
  const list = useQuery({
    queryKey: queryKeys.accounts.list(page),
    queryFn: () => getApiClient().getPage<Account>(accountsPath(page)),
    placeholderData: keepPreviousData,
  });
  const shown = useKeptPage(list.data, list.isPlaceholderData, 'accounts');

  return (
    <section aria-label="Cuentas creadas" className="flex flex-col gap-3">
      <h2 className="text-lg font-medium">Cuentas creadas</h2>
      <p role="status" className="text-green-800">
        {changed &&
          `Contraseña cambiada para ${changed}. Sus sesiones abiertas se cerraron.`}
      </p>
      {list.isPending && !shown && <p>Cargando cuentas…</p>}
      {list.isError && (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-red-700">No se pudieron cargar las cuentas.</p>
          <button
            type="button"
            onClick={() => void list.refetch()}
            className="rounded border px-3 py-2"
          >
            Reintentar
          </button>
        </div>
      )}
      {shown && (
        <>
          {shown.items.length === 0 ? (
            <p>Todavía no hay cuentas.</p>
          ) : (
            <ul className="flex flex-col divide-y rounded border">
              {shown.items.map((account) => (
                <li
                  key={account.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-3 py-2"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="font-medium break-all">
                      {account.username}
                    </span>
                    <span className="text-sm text-gray-600">
                      {ROLE_LABELS[account.role]} · Creada el{' '}
                      {formatDateTime(account.createdAt)}
                    </span>
                  </span>
                  {changesPasswords && changing !== account.id && (
                    <button
                      type="button"
                      aria-label={`Cambiar contraseña de ${account.username}`}
                      onClick={() => {
                        setChanging(account.id);
                        setChanged(null);
                      }}
                      className="rounded border px-3 py-1"
                    >
                      Cambiar contraseña
                    </button>
                  )}
                  {changing === account.id && (
                    <PasswordForm
                      account={account}
                      onDone={() => {
                        setChanging(null);
                        setChanged(account.username);
                      }}
                      onCancel={() => setChanging(null)}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
          <Pager
            summary={pageSummary(shown.meta, shown.items.length)}
            onPage={(target) =>
              target === page ? void list.refetch() : onPage(target)
            }
          />
        </>
      )}
    </section>
  );
}
