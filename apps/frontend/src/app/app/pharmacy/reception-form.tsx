'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type RefObject } from 'react';
import { chileDay } from '@/lib/agenda';
import { getApiClient } from '@/lib/api';
import {
  ARTICLES_PATH,
  DOCUMENT_TYPES,
  MAX_RECEPTION_LINES,
  ORIGIN_TYPES,
  RECEPTIONS_PATH,
  RECEPTION_REASONS,
  WAREHOUSES_PATH,
  calendarDate,
  documentText,
  emptyReceptionDraft,
  emptyReceptionLine,
  forgetSubmissionEvent,
  formatPesos,
  optionLabel,
  submissionEventId,
  receptionFailureMessage,
  receptionInput,
  receptionTotal,
  type Article,
  type Reception,
  type ReceptionDraft,
  type ReceptionInput,
  type ReceptionLineDraft,
  type Warehouse,
} from '@/lib/pharmacy';
import { queryKeys } from '@/lib/query-keys';
import { LoadError } from './load-error';
import { ReceptionLinesTable } from './reception-lines-table';

/** General data, then the articles, then a confirmation, as RAYEN does. */
export function ReceptionForm({
  sent,
  onClose,
  onRegistered,
}: Readonly<{
  sent: RefObject<Map<string, string>>;
  onClose: () => void;
  onRegistered: (number: number) => void;
}>) {
  const queryClient = useQueryClient();
  const warehouses = useQuery({
    queryKey: queryKeys.pharmacy.warehouses(),
    queryFn: () => getApiClient().get<Warehouse[]>(WAREHOUSES_PATH),
  });
  const articles = useQuery({
    queryKey: queryKeys.pharmacy.articles(),
    queryFn: () => getApiClient().get<Article[]>(ARTICLES_PATH),
  });
  const [draft, setDraft] = useState<ReceptionDraft>(emptyReceptionDraft);
  const [reviewed, setReviewed] = useState<ReceptionInput>();
  const [invalid, setInvalid] = useState('');
  const save = useMutation({
    mutationFn: ({
      input,
      eventId,
    }: {
      input: ReceptionInput;
      eventId: string;
    }) =>
      getApiClient().post<Reception>(RECEPTIONS_PATH, { ...input, eventId }),
    onSettled: () =>
      Promise.all(
        [
          queryKeys.pharmacy.receptions.all,
          queryKeys.pharmacy.stock(),
          queryKeys.medications.depleted(),
        ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      ),
    onSuccess: (reception, { input }) => {
      forgetSubmissionEvent(sent.current, input);
      onRegistered(reception.number);
    },
  });

  if (
    (warehouses.isError && !warehouses.data) ||
    (articles.isError && !articles.data)
  )
    return (
      <LoadError
        message="No se pudieron cargar las bodegas y los artículos."
        onRetry={() => {
          void warehouses.refetch();
          void articles.refetch();
        }}
      />
    );
  if (!warehouses.data || !articles.data) return <p>Cargando…</p>;
  const activeWarehouses = warehouses.data.filter((item) => item.isActive);
  const activeArticles = articles.data.filter((item) => item.isActive);

  const change = (part: Partial<ReceptionDraft>) => {
    setInvalid('');
    setDraft((current) => ({ ...current, ...part }));
  };
  const changeLine = (index: number, part: Partial<ReceptionLineDraft>) =>
    change({
      lines: draft.lines.map((line, at) =>
        at === index ? { ...line, ...part } : line,
      ),
    });
  const review = (event: FormEvent) => {
    event.preventDefault();
    const result = receptionInput(draft, chileDay(new Date()));
    setInvalid(result.ok ? '' : result.error);
    if (result.ok) {
      save.reset();
      setReviewed(result.input);
    }
  };

  if (reviewed) {
    const articleName = (id: string) =>
      activeArticles.find((article) => article.id === id)?.name ?? id;
    return (
      <section
        aria-label="Confirmar recepción"
        className="flex flex-col gap-2 rounded border p-3"
      >
        <h3 className="font-medium">Revisa antes de confirmar</h3>
        <p>
          Bodega:{' '}
          {
            activeWarehouses.find((item) => item.id === reviewed.warehouseId)
              ?.name
          }{' '}
          · Motivo: {optionLabel(RECEPTION_REASONS, reviewed.reason)}
        </p>
        <p>
          Origen: {optionLabel(ORIGIN_TYPES, reviewed.originType)},{' '}
          {reviewed.originName}
          {reviewed.originRut && ` (${reviewed.originRut})`} ·{' '}
          {documentText(reviewed.documentType, reviewed.documentNumber ?? null)}
        </p>
        <ReceptionLinesTable
          lines={reviewed.lines.map((line) => ({
            key: `${line.medicationId}/${line.lotNumber}/${line.expirationDate}`,
            article: articleName(line.medicationId),
            lotNumber: line.lotNumber,
            expiration: calendarDate(line.expirationDate),
            quantity: line.quantity,
            unitPrice: line.unitPrice,
          }))}
        />
        <p className="font-medium">
          Total: {formatPesos(receptionTotal(reviewed.lines))}
        </p>
        <p>Una recepción confirmada no se puede editar ni borrar.</p>
        {save.isError && (
          <p role="alert" className="text-red-700">
            {receptionFailureMessage(save.error)}
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            disabled={save.isPending}
            onClick={() =>
              save.mutate({
                input: reviewed,
                eventId: submissionEventId(sent.current, reviewed, () =>
                  globalThis.crypto.randomUUID(),
                ),
              })
            }
            className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
          >
            {save.isPending ? 'Registrando…' : 'Confirmar recepción'}
          </button>
          <button
            type="button"
            disabled={save.isPending}
            onClick={() => setReviewed(undefined)}
            className="rounded border px-3 py-2 disabled:opacity-60"
          >
            Volver a editar
          </button>
        </div>
      </section>
    );
  }

  const field = 'rounded border px-2 py-1';
  return (
    <form
      noValidate
      aria-label="Nueva recepción"
      onSubmit={review}
      className="flex flex-col gap-3 rounded border p-3"
    >
      <h3 className="font-medium">Datos generales</h3>
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col gap-1">
          Bodega
          <select
            name="warehouseId"
            value={draft.warehouseId}
            onChange={(event) => change({ warehouseId: event.target.value })}
            className={field}
          >
            <option value="">Elige una bodega</option>
            {activeWarehouses.map((warehouse) => (
              <option key={warehouse.id} value={warehouse.id}>
                {warehouse.name}
                {warehouse.storageOnly && ' (solo almacenamiento)'}
              </option>
            ))}
          </select>
        </label>
        <Choice
          label="Tipo de origen"
          name="originType"
          value={draft.originType}
          options={ORIGIN_TYPES}
          onChange={(originType) => change({ originType })}
        />
        <label className="flex flex-col gap-1">
          Origen
          <input
            name="originName"
            value={draft.originName}
            onChange={(event) => change({ originName: event.target.value })}
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          RUT del origen (opcional)
          <input
            name="originRut"
            value={draft.originRut}
            onChange={(event) => change({ originRut: event.target.value })}
            className={field}
          />
        </label>
        <Choice
          label="Tipo de documento"
          name="documentType"
          value={draft.documentType}
          options={DOCUMENT_TYPES}
          onChange={(documentType) => change({ documentType })}
        />
        {draft.documentType !== 'NONE' && (
          <label className="flex flex-col gap-1">
            Número de documento
            <input
              name="documentNumber"
              value={draft.documentNumber}
              onChange={(event) =>
                change({ documentNumber: event.target.value })
              }
              className={field}
            />
          </label>
        )}
        <Choice
          label="Motivo"
          name="reason"
          value={draft.reason}
          options={RECEPTION_REASONS}
          onChange={(reason) => change({ reason })}
        />
      </div>

      <h3 className="font-medium">Artículos</h3>
      {draft.lines.map((line, index) => (
        <fieldset key={index} className="flex flex-wrap items-end gap-3">
          <legend className="sr-only">Artículo {index + 1}</legend>
          <label className="flex flex-col gap-1">
            Artículo {index + 1}
            <select
              name={`medicationId-${index}`}
              value={line.medicationId}
              onChange={(event) =>
                changeLine(index, { medicationId: event.target.value })
              }
              className={field}
            >
              <option value="">Elige un artículo</option>
              {activeArticles.map((article) => (
                <option key={article.id} value={article.id}>
                  {article.name} ({article.code})
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Lote
            <input
              name={`lotNumber-${index}`}
              value={line.lotNumber}
              onChange={(event) =>
                changeLine(index, { lotNumber: event.target.value })
              }
              className={`${field} w-32`}
            />
          </label>
          <label className="flex flex-col gap-1">
            Vencimiento
            <input
              type="date"
              name={`expirationDate-${index}`}
              value={line.expirationDate}
              onChange={(event) =>
                changeLine(index, { expirationDate: event.target.value })
              }
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1">
            Cantidad
            <input
              name={`quantity-${index}`}
              inputMode="numeric"
              value={line.quantity}
              onChange={(event) =>
                changeLine(index, { quantity: event.target.value })
              }
              className={`${field} w-24`}
            />
          </label>
          <label className="flex flex-col gap-1">
            Precio unitario
            <input
              name={`unitPrice-${index}`}
              inputMode="numeric"
              value={line.unitPrice}
              onChange={(event) =>
                changeLine(index, { unitPrice: event.target.value })
              }
              className={`${field} w-28`}
            />
          </label>
          {draft.lines.length > 1 && (
            <button
              type="button"
              aria-label={`Quitar el artículo ${index + 1}`}
              onClick={() =>
                change({
                  lines: draft.lines.filter((_line, at) => at !== index),
                })
              }
              className="rounded border px-3 py-1"
            >
              Quitar
            </button>
          )}
        </fieldset>
      ))}
      {draft.lines.length < MAX_RECEPTION_LINES && (
        <button
          type="button"
          onClick={() =>
            change({ lines: [...draft.lines, emptyReceptionLine()] })
          }
          className="self-start rounded border px-3 py-1"
        >
          Agregar artículo
        </button>
      )}
      {invalid && (
        <p role="alert" className="text-red-700">
          {invalid}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          className="rounded bg-blue-700 px-3 py-2 text-white"
        >
          Revisar recepción
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded border px-3 py-2"
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}

/** A labelled list of fixed choices. */
function Choice<T extends string>({
  label,
  name,
  value,
  options,
  onChange,
}: Readonly<{
  label: string;
  name: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}>) {
  return (
    <label className="flex flex-col gap-1">
      {label}
      <select
        name={name}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className="rounded border px-2 py-1"
      >
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}
