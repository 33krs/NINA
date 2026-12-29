import type { FormEvent, ReactNode } from 'react';

/** The frame of a catalog form: its fields, what went wrong and its buttons. */
export function CatalogForm({
  title,
  error,
  saving,
  onSubmit,
  onClose,
  inCard = false,
  children,
}: Readonly<{
  title: string;
  error: string;
  saving: boolean;
  onSubmit: () => void;
  onClose: () => void;
  /** Opened inside a card: a rule divides it, instead of a second box. */
  inCard?: boolean;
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
      className={`flex flex-col gap-3 ${inCard ? 'w-full border-y py-3' : 'card'}`}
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
        <button type="submit" disabled={saving} className="btn-primary">
          {saving ? 'Guardando…' : 'Guardar'}
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={onClose}
          className="btn-secondary"
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}
