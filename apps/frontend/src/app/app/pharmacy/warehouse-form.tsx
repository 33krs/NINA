'use client';

import { useState } from 'react';
import {
  WAREHOUSES_PATH,
  catalogFailureMessage,
  warehouseChanges,
  warehouseInput,
  warehousePath,
  type Warehouse,
} from '@/lib/pharmacy';
import { queryKeys } from '@/lib/query-keys';
import { CatalogForm } from './catalog-form';
import { useCatalogChange } from './use-catalog-change';

/** A new warehouse, or the changes of one; its code never changes. */
export function WarehouseForm({
  warehouse,
  onClose,
}: Readonly<{ warehouse?: Warehouse; onClose: () => void }>) {
  const [draft, setDraft] = useState({
    code: warehouse?.code ?? '',
    name: warehouse?.name ?? '',
    storageOnly: warehouse?.storageOnly ?? false,
    isActive: warehouse?.isActive ?? true,
  });
  const [invalid, setInvalid] = useState('');
  const save = useCatalogChange(queryKeys.pharmacy.warehouses(), onClose);
  const change = (part: Partial<typeof draft>) => {
    setInvalid('');
    save.reset();
    setDraft((current) => ({ ...current, ...part }));
  };
  const submit = () => {
    const result = warehouse
      ? warehouseChanges(warehouse, draft)
      : warehouseInput(draft);
    setInvalid(result.ok ? '' : result.error);
    if (result.ok)
      save.mutate(
        warehouse
          ? {
              method: 'patch',
              path: warehousePath(warehouse.id),
              body: result.input,
            }
          : { method: 'post', path: WAREHOUSES_PATH, body: result.input },
      );
  };
  const field = 'rounded border px-2 py-1';

  return (
    <CatalogForm
      title={warehouse ? `Editar ${warehouse.name}` : 'Nueva bodega'}
      error={invalid || (save.isError ? catalogFailureMessage(save.error) : '')}
      saving={save.isPending}
      onSubmit={submit}
      onClose={onClose}
    >
      {!warehouse && (
        <label className="flex flex-col gap-1">
          Código
          <input
            name="warehouseCode"
            value={draft.code}
            onChange={(event) => change({ code: event.target.value })}
            className={field}
          />
        </label>
      )}
      <label className="flex flex-col gap-1">
        Nombre
        <input
          name="warehouseName"
          value={draft.name}
          onChange={(event) => change({ name: event.target.value })}
          className={field}
        />
      </label>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          name="storageOnly"
          checked={draft.storageOnly}
          onChange={(event) => change({ storageOnly: event.target.checked })}
        />
        Solo almacenamiento (no dispensa)
      </label>
      {warehouse && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            name="warehouseActive"
            checked={draft.isActive}
            onChange={(event) => change({ isActive: event.target.checked })}
          />
          Activa
        </label>
      )}
    </CatalogForm>
  );
}
