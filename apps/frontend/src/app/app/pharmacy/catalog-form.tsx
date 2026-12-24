import type { FormEvent, ReactNode } from 'react';

/** The frame of a catalog form: its fields, what went wrong and its buttons. */
export function CatalogForm({
  title,
  error,
  saving,
  onSubmit,
  onClose,
  children,
}: Readonly<{
  title: string;
  error: string;
  saving: boolean;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}>) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };
  return (
    <form
      noValidate
      aria-label={title}
      onSubmit={submit}
      className="flex flex-col gap-3 rounded border p-3"
    >
      <h3 className="font-medium">{title}</h3>
      <fieldset disabled={saving} className="flex flex-wrap items-end gap-3">
        <legend className="sr-only">{title}</legend>
        {children}
      </fieldset>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={saving}
          className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
        >
          {saving ? 'Guardando…' : 'Guardar'}
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={onClose}
          className="rounded border px-3 py-2 disabled:opacity-60"
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}
