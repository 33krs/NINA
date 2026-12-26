'use client';

import { useState } from 'react';
import { csvText, type Table } from '@/lib/csv';
import { chileDay } from '@/lib/agenda';

/** Downloads `table` as a CSV named after `name` and today. */
export function ExportButton({
  name,
  table,
}: Readonly<{
  name: string;
  table: () => Table | Promise<Table>;
}>) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const download = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const url = globalThis.URL.createObjectURL(
        new globalThis.Blob([csvText(await table())], {
          type: 'text/csv;charset=utf-8',
        }),
      );
      const link = globalThis.document.createElement('a');
      link.href = url;
      link.download = `${name}-${chileDay(new Date())}.csv`;
      link.click();
      // After the browser has taken the file.
      globalThis.setTimeout(() => globalThis.URL.revokeObjectURL(url), 1000);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={() => void download()}
        className="rounded border px-3 py-1 disabled:opacity-60"
      >
        {busy ? 'Exportando…' : 'Exportar CSV'}
      </button>
      {failed && (
        <p role="alert" className="text-red-700">
          No se pudo exportar. Inténtalo de nuevo.
        </p>
      )}
    </div>
  );
}
