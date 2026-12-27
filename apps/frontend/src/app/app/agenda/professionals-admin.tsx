'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { getApiClient } from '@/lib/api';
import { canManageCatalog } from '@/lib/pharmacy';
import {
  PROFESSIONALS_PATH,
  PROFESSIONAL_TEXT_MAX,
  PROFESSIONS,
  professionalFailureMessage,
  professionalInput,
  professionalLabel,
  type Professional,
  type ProfessionalInput,
} from '@/lib/professionals';
import { queryKeys } from '@/lib/query-keys';
import { CatalogForm } from '../pharmacy/catalog-form';

/** Who attends in the center, for the roles that may change it. */
export function ProfessionalsAdmin({
  role,
  professionals,
}: Readonly<{
  role: string | undefined;
  professionals: readonly Professional[] | undefined;
}>) {
  const [open, setOpen] = useState(false);
  // `new` creates, any other id edits that one, null is closed.
  const [editing, setEditing] = useState<string | null>(null);
  if (!canManageCatalog(role) || !professionals) return null;
  const edited = professionals.find(({ id }) => id === editing);
  const close = () => setEditing(null);

  return (
    <div className="flex flex-col items-start gap-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          close();
        }}
        className="btn-secondary px-3 py-1"
      >
        {open ? 'Cerrar administración' : 'Administrar profesionales'}
      </button>
      {open && (
        <section
          aria-label="Profesionales"
          className="flex w-full max-w-2xl flex-col items-start gap-3 rounded border p-3"
        >
          <h2 className="text-lg font-semibold">Profesionales</h2>
          {editing === 'new' && <ProfessionalForm onClose={close} />}
          {edited && (
            <ProfessionalForm
              key={edited.id}
              professional={edited}
              onClose={close}
            />
          )}
          {editing === null && (
            <button
              type="button"
              onClick={() => setEditing('new')}
              className="btn-primary"
            >
              Nuevo profesional
            </button>
          )}
          <ul className="flex w-full flex-col gap-2">
            {professionals.map((professional) => (
              <li
                key={professional.id}
                className="flex flex-wrap items-center gap-3"
              >
                <button
                  type="button"
                  aria-label={`Editar ${professional.name}`}
                  disabled={editing !== null}
                  onClick={() => setEditing(professional.id)}
                  className="btn-secondary px-2 py-0.5"
                >
                  Editar
                </button>
                <span>
                  {professionalLabel(professional)}
                  {professional.isActive ? '' : ' (inactivo)'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ProfessionalForm({
  professional,
  onClose,
}: Readonly<{ professional?: Professional; onClose: () => void }>) {
  const queryClient = useQueryClient();
  // What the form was opened with: only what was changed here is sent, even if
  // the list is read again with someone else's changes while it is open.
  const [opened] = useState(professional);
  const [draft, setDraft] = useState({
    name: professional?.name ?? '',
    profession: professional?.profession ?? '',
    specialty: professional?.specialty ?? '',
    isActive: professional?.isActive ?? true,
  });
  const [invalid, setInvalid] = useState('');
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);
  const save = useMutation({
    mutationFn: (input: ProfessionalInput) =>
      professional
        ? getApiClient().patch(
            `${PROFESSIONALS_PATH}/${encodeURIComponent(professional.id)}`,
            input,
          )
        : getApiClient().post(PROFESSIONALS_PATH, input),
    // The appointments carry the name of who attends them.
    onSettled: () =>
      Promise.all(
        [queryKeys.professionals.all, queryKeys.appointments.all].map(
          (queryKey) => queryClient.invalidateQueries({ queryKey }),
        ),
      ),
    // Only a form still on screen closes itself, never one opened after it.
    onSuccess: () => {
      if (onScreen.current) onClose();
    },
  });
  const change = (part: Partial<typeof draft>) => {
    setInvalid('');
    save.reset();
    setDraft((current) => ({ ...current, ...part }));
  };
  const field = 'rounded border px-2 py-1';

  return (
    <CatalogForm
      title={professional ? `Editar ${professional.name}` : 'Nuevo profesional'}
      error={
        invalid || (save.isError ? professionalFailureMessage(save.error) : '')
      }
      saving={save.isPending}
      onSubmit={() => {
        const result = professionalInput(draft, opened);
        setInvalid(result.ok ? '' : result.error);
        if (result.ok) save.mutate(result.input);
      }}
      onClose={onClose}
    >
      <label className="flex flex-col gap-1">
        Nombre
        <input
          name="professionalName"
          value={draft.name}
          maxLength={PROFESSIONAL_TEXT_MAX}
          onChange={(event) => change({ name: event.target.value })}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1">
        Profesión
        <select
          name="profession"
          value={draft.profession}
          onChange={(event) => change({ profession: event.target.value })}
          className={field}
        >
          <option value="">Elige una</option>
          {PROFESSIONS.map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        Especialidad (opcional)
        <input
          name="specialty"
          value={draft.specialty}
          maxLength={PROFESSIONAL_TEXT_MAX}
          onChange={(event) => change({ specialty: event.target.value })}
          className={field}
        />
      </label>
      {professional && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            name="professionalActive"
            checked={draft.isActive}
            onChange={(event) => change({ isActive: event.target.checked })}
          />
          Atiende (toma citas nuevas)
        </label>
      )}
    </CatalogForm>
  );
}
