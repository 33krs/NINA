'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { getApiClient } from '@/lib/api';
import {
  MAX_ORDER_LINES,
  ORDERS_PATH,
  ORDER_PRIORITIES,
  ORDER_REASONS,
  addProposed,
  draftOf,
  emptyOrderDraft,
  emptyOrderLine,
  orderFailureMessage,
  orderInput,
  orderPath,
  withArticleKind,
  type Order,
  type OrderDraft,
  type OrderInput,
  type OrderLineDraft,
  type OrderPriority,
  type OrderReason,
} from '@/lib/orders';
import {
  ARTICLES_PATH,
  WAREHOUSES_PATH,
  articleKindLabel,
  type Article,
  type ArticleKind,
  type Warehouse,
} from '@/lib/pharmacy';
import { queryKeys } from '@/lib/query-keys';
import { LoadError } from './load-error';
import { OrderProposal } from './order-proposal';

const ARTICLE_KINDS = (['MEDICATION', 'SUPPLY'] as const).map(
  (kind) => [kind, articleKindLabel(kind)] as const,
);

/** A new order, or the change of one that is still new. */
export function OrderForm({
  order,
  onClose,
  onSaved,
}: Readonly<{
  order?: Order;
  onClose: () => void;
  onSaved: (order: Order) => void;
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
  const [draft, setDraft] = useState<OrderDraft>(() =>
    order ? draftOf(order) : emptyOrderDraft(),
  );
  // The version that was opened: a later one is not overwritten unseen.
  const [version] = useState(order?.version);
  // One per form: after a lost answer, sending it again never orders twice,
  // and sending something else is refused.
  const [eventId] = useState(() => globalThis.crypto.randomUUID());
  const [proposing, setProposing] = useState(false);
  const [invalid, setInvalid] = useState('');
  const save = useMutation({
    mutationFn: (input: OrderInput) =>
      order
        ? getApiClient().put<Order>(orderPath(order.id), { ...input, version })
        : getApiClient().post<Order>(ORDERS_PATH, { ...input, eventId }),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.pharmacy.orders.all,
      }),
    onSuccess: onSaved,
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

  const change = (next: (current: OrderDraft) => OrderDraft) => {
    setInvalid('');
    save.reset();
    setDraft(next);
  };
  const set = (part: Partial<OrderDraft>) =>
    change((current) => ({ ...current, ...part }));
  const changeLine = (index: number, part: Partial<OrderLineDraft>) =>
    change((current) => ({
      ...current,
      lines: current.lines.map((line, at) =>
        at === index ? { ...line, ...part } : line,
      ),
    }));
  // What is already chosen stays listed, so an edit shows what it holds.
  const offeredArticles = (chosen: string) =>
    articles.data.filter(
      (article) =>
        article.kind === draft.articleKind &&
        (article.isActive || article.id === chosen),
    );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const result = orderInput(draft);
    setInvalid(result.ok ? '' : result.error);
    if (result.ok) save.mutate(result.input);
  };
  const field = 'rounded border px-2 py-1';

  return (
    <form
      noValidate
      aria-label={order ? 'Editar pedido' : 'Nuevo pedido'}
      onSubmit={submit}
      className="flex flex-col gap-3 rounded border p-3"
    >
      <h3 className="font-medium">
        {order ? `Editar el pedido N.º ${order.number}` : 'Solicitar pedido'}
      </h3>
      {/* Nothing changes while saving: what is typed then would be lost. */}
      <fieldset
        disabled={save.isPending}
        className="flex min-w-0 flex-col gap-3"
      >
        <legend className="sr-only">Datos del pedido</legend>
        <div className="flex flex-wrap gap-3">
          <Choice
            label="Razón pedido"
            name="reason"
            value={draft.reason}
            options={ORDER_REASONS}
            onChange={(reason: OrderReason) => set({ reason })}
          />
          <Choice
            label="Bodega"
            name="warehouseId"
            value={draft.warehouseId}
            options={[
              ['', 'Elige una bodega'],
              ...warehouses.data
                .filter(
                  (item) => item.isActive || item.id === draft.warehouseId,
                )
                .map((item) => [item.id, item.name] as const),
            ]}
            onChange={(warehouseId) => set({ warehouseId })}
          />
          <Choice
            label="Tipo de artículo"
            name="articleKind"
            value={draft.articleKind}
            options={ARTICLE_KINDS}
            onChange={(kind: ArticleKind) =>
              change((current) => withArticleKind(current, kind))
            }
          />
          <Choice
            label="Prioridad"
            name="priority"
            value={draft.priority}
            options={ORDER_PRIORITIES}
            onChange={(priority: OrderPriority) => set({ priority })}
          />
          <label className="flex flex-col gap-1">
            Observación (opcional)
            <input
              name="note"
              value={draft.note}
              onChange={(event) => set({ note: event.target.value })}
              className={field}
            />
          </label>
        </div>

        <h3 className="font-medium">Artículos</h3>
        {proposing ? (
          <OrderProposal
            kind={draft.articleKind}
            onAdd={(proposed) => {
              change((current) => ({
                ...current,
                lines: addProposed(current.lines, proposed),
              }));
              setProposing(false);
            }}
            onClose={() => setProposing(false)}
          />
        ) : (
          <button
            type="button"
            onClick={() => setProposing(true)}
            className="self-start rounded border px-3 py-1"
          >
            Obtener pedido
          </button>
        )}
        {draft.lines.map((line, index) => (
          <fieldset key={index} className="flex flex-wrap items-end gap-3">
            <legend className="sr-only">Artículo {index + 1}</legend>
            <Choice
              label={`Artículo ${index + 1}`}
              name={`medicationId-${index}`}
              value={line.medicationId}
              options={[
                ['', 'Elige un artículo'],
                ...offeredArticles(line.medicationId).map(
                  (article) =>
                    [article.id, `${article.name} (${article.code})`] as const,
                ),
              ]}
              onChange={(medicationId) => changeLine(index, { medicationId })}
            />
            <label className="flex flex-col gap-1">
              Cantidad
              <input
                name={`quantity-${index}`}
                inputMode="numeric"
                value={line.quantity}
                onChange={(event) =>
                  changeLine(index, { quantity: event.target.value })
                }
                className={`${field} w-28`}
              />
            </label>
            {draft.lines.length > 1 && (
              <button
                type="button"
                aria-label={`Quitar el artículo ${index + 1}`}
                onClick={() =>
                  set({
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
        {draft.lines.length < MAX_ORDER_LINES && (
          <button
            type="button"
            onClick={() => set({ lines: [...draft.lines, emptyOrderLine()] })}
            className="self-start rounded border px-3 py-1"
          >
            Agregar artículo
          </button>
        )}
        {(invalid || save.isError) && (
          <p role="alert" className="text-red-700">
            {invalid || orderFailureMessage(save.error)}
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="submit"
            className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
          >
            {save.isPending ? 'Guardando…' : 'Guardar pedido'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded border px-3 py-2 disabled:opacity-60"
          >
            Cancelar
          </button>
        </div>
      </fieldset>
    </form>
  );
}

/** A labelled list of choices. */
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
