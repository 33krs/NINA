/* global HTMLFormElement, HTMLInputElement */
'use client';

import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useState, type FormEvent, type RefObject } from 'react';
import { getApiClient } from '@/lib/api';
import {
  SHORTAGE_REASONS,
  UNCONFIRMED_DISPATCH,
  deliverableIn,
  dispatchFailureMessage,
  dispatchInput,
  dispatchOptionsPath,
  dispatchOutcome,
  dispatchPath,
  draftAgain,
  draftFor,
  lotText,
  lotsIn,
  nextDateRefusal,
  suggestedWarehouse,
  typedUnits,
  unitsText,
  type Dispatch,
  type DispatchDraft,
  type DispatchInput,
  type DispatchOptions,
  type OptionItem,
  type PrescriptionDetail,
  type ShortageReason,
  type Taker,
} from '@/lib/dispatch';
import { closedNotice } from '@/lib/institutional-calendar';
import { formatDateTime, formatDay } from '@/lib/patient-record';
import { forgetSubmissionEvent, submissionEventId } from '@/lib/pharmacy';
import type { Prescription } from '@/lib/prescriptions';
import { queryKeys } from '@/lib/query-keys';
import { LoadError } from './load-error';
import { refreshDispatched } from './refresh-dispatched';

/** What is confirmed, as it read when it was reviewed. */
export interface ReviewedDispatch {
  input: DispatchInput;
  /** Of the prescription, to name it where the form is not on screen. */
  number: number;
  warehouse: string;
  lines: string[];
  /** The next date it sets, if it delivers by periods. */
  nextDate: string | null;
  /** Why that date may be a bad one, if it may. */
  closed: string;
}

const field = 'rounded border px-2 py-1';

const TAKERS: readonly (readonly [Taker, string])[] = [
  ['PATIENT', 'El mismo paciente'],
  ['THIRD_PARTY', 'Un tercero'],
  ['HOME', 'Envío a domicilio'],
];

/**
 * The steps after the patient: what is delivered, who takes it and a
 * confirmation. A dispatch sent and not
 * known to be recorded can only be sent again as it was, or discarded: typed
 * anew it could deliver a second time.
 */
export function DispatchForm({
  prescription,
  names,
  sent,
  again,
  pending,
  onPending,
  onRefused,
  onStart,
  onDispatched,
}: Readonly<{
  prescription: PrescriptionDetail;
  names: Readonly<Record<string, string>>;
  sent: RefObject<Map<string, string>>;
  /** One just undone to correct it, which the form starts from. */
  again: Dispatch | undefined;
  pending: ReviewedDispatch | undefined;
  onPending: (pending?: ReviewedDispatch) => void;
  /** Why the last send recorded nothing; none to forget it. */
  onRefused: (message?: string) => void;
  onStart: () => void;
  onDispatched: () => void;
}>) {
  const queryClient = useQueryClient();
  const [edited, setDraft] = useState<DispatchDraft>();
  const [reviewed, setReviewed] = useState<ReviewedDispatch>();
  const [invalid, setInvalid] = useState('');
  const shown = pending ?? reviewed;
  const options = useQuery({
    queryKey: queryKeys.pharmacy.dispatch.options(prescription.id),
    queryFn: () =>
      getApiClient().get<DispatchOptions>(dispatchOptionsPath(prescription.id)),
    enabled: !shown,
  });
  const mutationKey = queryKeys.pharmacy.dispatch.send(prescription.id);
  // Counted by key: a send outlives the form that started it.
  const inFlight = useIsMutating({ mutationKey }) > 0;
  const send = useMutation({
    mutationKey,
    mutationFn: ({
      sending,
      eventId,
    }: {
      sending: ReviewedDispatch;
      eventId: string;
    }) =>
      getApiClient().post<Prescription>(
        dispatchPath(prescription.patientId, prescription.id),
        { ...sending.input, eventId },
      ),
    // Pending from the moment it leaves: the screen can be left meanwhile.
    onMutate: ({ sending }) => {
      onStart();
      onRefused();
      onPending(sending);
      return { before: pending };
    },
    onSuccess: (_answer, { sending }) => {
      forgetSubmissionEvent(sent.current, sending.input);
      onPending(undefined);
      setReviewed(undefined);
      setDraft(undefined);
      onDispatched();
    },
    onError: (error, _variables, context) => {
      const outcome = dispatchOutcome(error);
      if (outcome === 'refused') onPending(undefined);
      if (outcome === 'unchanged') onPending(context?.before);
      // Told by the view: this form may be gone by now. An earlier send of
      // this dispatch may have recorded it, so only a refusal of its data says
      // it was not.
      if (
        outcome === 'refused' ||
        (outcome === 'unchanged' && !context?.before)
      )
        onRefused(dispatchFailureMessage(error));
    },
    onSettled: () => refreshDispatched(queryClient, prescription.patientId),
  });

  if (shown) {
    const unconfirmed = pending !== undefined && !inFlight;
    const discard = () => {
      forgetSubmissionEvent(sent.current, shown.input);
      onPending(undefined);
      setReviewed(undefined);
      onRefused();
    };
    const { recipient, homeDelivery, pickedUpByPatient } = shown.input;
    return (
      <section
        aria-label="Confirmar despacho"
        className="flex flex-col gap-2 rounded border p-3"
      >
        <h4 className="font-semibold">4. Confirmación</h4>
        <p>Revisa antes de confirmar.</p>
        <p>Bodega: {shown.warehouse}</p>
        <ul>
          {shown.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {pickedUpByPatient && <p>Retira: el mismo paciente</p>}
        {recipient && (
          <p>
            Retira: {recipient.name} · RUN {recipient.rut} ·{' '}
            {recipient.relationship}
          </p>
        )}
        {homeDelivery && (
          <p>
            Entrega a domicilio: {homeDelivery.responsible} ·{' '}
            {formatDateTime(homeDelivery.at)}
          </p>
        )}
        {shown.nextDate && <p>Próximo despacho: {formatDay(shown.nextDate)}</p>}
        {shown.closed && <p className="font-semibold">{shown.closed}</p>}
        {unconfirmed && (
          <p role="alert" className="text-red-700">
            {UNCONFIRMED_DISPATCH} Si prefieres descartarlo, revisa antes los
            despachos anteriores.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={inFlight}
            onClick={() =>
              send.mutate({
                sending: shown,
                eventId: submissionEventId(sent.current, shown.input, () =>
                  globalThis.crypto.randomUUID(),
                ),
              })
            }
            className="btn-primary"
          >
            {inFlight ? 'Despachando…' : 'Confirmar despacho'}
          </button>
          {unconfirmed ? (
            <button type="button" onClick={discard} className="btn-secondary">
              Descartar este envío
            </button>
          ) : (
            <button
              type="button"
              disabled={inFlight}
              onClick={() => {
                setReviewed(undefined);
                onRefused();
              }}
              className="btn-secondary"
            >
              Volver a editar
            </button>
          )}
        </div>
      </section>
    );
  }

  // One just undone changed what there is: its form waits for the new stock,
  // and never starts from the one read before.
  if (
    !options.data ||
    (again && !edited && (options.isFetching || options.isError))
  )
    return options.isError ? (
      <LoadError
        message="No se pudieron cargar las bodegas y los lotes."
        onRetry={() => void options.refetch()}
      />
    ) : (
      <p>Cargando…</p>
    );

  const offered = options.data;
  // Until something is typed, what is shown is the suggestion for what there is.
  const draft =
    edited ??
    (again
      ? draftAgain(offered, again)
      : draftFor(offered, suggestedWarehouse(offered)));
  const dueItems = offered.items.filter((item) => item.dueQuantity > 0);
  const closed = closedNotice(
    offered.nextDispatch?.closed ?? [],
    draft.nextDispatchDate ?? offered.nextDispatch?.date ?? null,
  );
  const change = (part: Partial<DispatchDraft>) => {
    setInvalid('');
    setDraft({ ...draft, ...part });
  };
  const review = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // A date left half written reads empty and fires no change event.
    const dateField = event.currentTarget.elements.namedItem('next-dispatch');
    if (
      offered.nextDispatch &&
      dateField instanceof HTMLInputElement &&
      dateField.validity.badInput
    ) {
      setInvalid(nextDateRefusal(offered.nextDispatch));
      return;
    }
    const result = dispatchInput(draft, offered, names);
    setInvalid(result.ok ? '' : result.error);
    if (!result.ok) return;
    const { input } = result;
    const nextDate =
      input.nextDispatchDate ?? offered.nextDispatch?.date ?? null;
    onRefused();
    setReviewed({
      input,
      number: prescription.number,
      warehouse:
        offered.warehouses.find(({ id }) => id === input.warehouseId)?.name ??
        '',
      lines: reviewedLines(input, offered, names),
      nextDate,
      closed: closedNotice(offered.nextDispatch?.closed ?? [], nextDate),
    });
  };

  return (
    <form
      noValidate
      aria-label="Despacho"
      onSubmit={review}
      className="flex flex-col gap-3 rounded border p-3"
    >
      <h4 className="font-semibold">2. Medicamentos</h4>
      {again && (
        <p role="status">
          El despacho anterior quedó deshecho. Corrige los datos y vuelve a
          confirmar.
          {again.recipient &&
            again.homeDelivery &&
            ' El anterior anotaba también quién retiraba: ahora se elige una sola opción.'}
        </p>
      )}
      <label className="flex flex-col gap-1">
        Bodega
        <select
          name="warehouseId"
          value={draft.warehouseId}
          onChange={(event) =>
            change({
              quantities: draftFor(offered, event.target.value).quantities,
              warehouseId: event.target.value,
            })
          }
          className={field}
        >
          <option value="">Elige una bodega</option>
          {offered.warehouses.map((warehouse) => (
            <option key={warehouse.id} value={warehouse.id}>
              {warehouse.name}
            </option>
          ))}
        </select>
      </label>
      {draft.warehouseId &&
        dueItems.map((item) => (
          <ItemFields
            key={item.itemId}
            item={item}
            name={names[item.itemId] ?? 'Artículo'}
            draft={draft}
            onChange={change}
          />
        ))}
      {offered.nextDispatch && (
        <label className="flex flex-col gap-1">
          Próximo despacho
          <input
            type="date"
            name="next-dispatch"
            min={offered.nextDispatch.from}
            max={offered.nextDispatch.to ?? undefined}
            value={draft.nextDispatchDate ?? offered.nextDispatch.date ?? ''}
            onChange={(event) =>
              change({ nextDispatchDate: event.target.value })
            }
            className={`${field} self-start`}
          />
        </label>
      )}
      {closed && <p role="status">{closed}</p>}
      <h4 className="border-t pt-3 font-semibold">3. Quién retira</h4>
      <ReceiverFields draft={draft} onChange={change} />
      {invalid && (
        <p role="alert" className="text-red-700">
          {invalid}
        </p>
      )}
      <button
        type="submit"
        disabled={inFlight}
        className="btn-primary self-start"
      >
        Revisar despacho
      </button>
    </form>
  );
}

function reviewedLines(
  input: DispatchInput,
  options: DispatchOptions,
  names: Readonly<Record<string, string>>,
): string[] {
  return input.items.flatMap(({ itemId, lots, reason }) => {
    const name = names[itemId] ?? 'Artículo';
    const item = options.items.find((candidate) => candidate.itemId === itemId);
    const delivered = lots.map(({ batchId, quantity }) => {
      const lot = item!.lots.find(
        (candidate) => candidate.batchId === batchId,
      )!;
      return `${name}: ${unitsText(quantity)} · ${lotText(lot)}`;
    });
    const label = SHORTAGE_REASONS.find(([key]) => key === reason)?.[1];
    return label
      ? [...delivered, `${name}: entrega incompleta · ${label}`]
      : delivered;
  });
}

/** The lots of the warehouse for one item, and why it is delivered short. */
function ItemFields({
  item,
  name,
  draft,
  onChange,
}: Readonly<{
  item: OptionItem;
  name: string;
  draft: DispatchDraft;
  onChange: (part: Partial<DispatchDraft>) => void;
}>) {
  const lots = lotsIn(item, draft.warehouseId);
  return (
    <fieldset className="flex min-w-0 flex-col gap-2 rounded border p-3">
      <legend className="px-1 font-semibold">
        {name} ·{' '}
        {item.dueQuantity < item.pendingQuantity &&
          `por entregar: ${unitsText(item.dueQuantity)} · `}
        pendiente: {unitsText(item.pendingQuantity)}
      </legend>
      <p>
        Esta bodega puede entregar hasta{' '}
        {unitsText(deliverableIn(item, draft.warehouseId))}.
      </p>
      {lots.map((lot) => (
        <label key={lot.batchId} className="flex flex-wrap items-center gap-2">
          {lotText(lot)} · stock {lot.stock}
          <input
            name={`quantity-${lot.batchId}`}
            aria-label={`Cantidad de ${name}, lote ${lot.lotNumber}`}
            inputMode="numeric"
            value={draft.quantities[lot.batchId] ?? ''}
            onChange={(event) =>
              onChange({
                quantities: {
                  ...draft.quantities,
                  [lot.batchId]: event.target.value,
                },
              })
            }
            className={`${field} w-24`}
          />
        </label>
      ))}
      {typedUnits(draft, item) < item.dueQuantity && (
        <label className="flex flex-col gap-1">
          Motivo de la entrega incompleta de {name}
          <select
            name={`reason-${item.itemId}`}
            value={draft.reasons[item.itemId] ?? ''}
            onChange={(event) =>
              onChange({
                reasons: {
                  ...draft.reasons,
                  [item.itemId]: event.target.value as ShortageReason | '',
                },
              })
            }
            className={field}
          >
            <option value="">Elige un motivo</option>
            {SHORTAGE_REASONS.map(([reason, label]) => (
              <option key={reason} value={reason}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
    </fieldset>
  );
}

/** One choice of who takes it, with the data of whoever is not the patient. */
function ReceiverFields({
  draft,
  onChange,
}: Readonly<{
  draft: DispatchDraft;
  onChange: (part: Partial<DispatchDraft>) => void;
}>) {
  const text = (
    label: string,
    name: string,
    value: string,
    maxLength: number,
    write: (value: string) => void,
    type = 'text',
  ) => (
    <label className="flex flex-col gap-1">
      {label}
      <input
        type={type}
        name={name}
        value={value}
        maxLength={maxLength}
        onChange={(event) => write(event.target.value)}
        className={field}
      />
    </label>
  );
  const recipient = (part: Partial<DispatchDraft['recipient']>) =>
    onChange({ recipient: { ...draft.recipient, ...part } });
  const home = (part: Partial<DispatchDraft['home']>) =>
    onChange({ home: { ...draft.home, ...part } });

  return (
    <>
      <div
        role="radiogroup"
        aria-label="Quién retira"
        className="flex flex-wrap gap-x-4 gap-y-2"
      >
        {TAKERS.map(([taker, label]) => (
          <label key={taker} className="flex items-center gap-2">
            <input
              type="radio"
              name="taker"
              value={taker}
              checked={draft.taker === taker}
              onChange={() => onChange({ taker })}
            />
            {label}
          </label>
        ))}
      </div>
      {draft.taker === 'THIRD_PARTY' && (
        <div className="flex flex-wrap gap-3">
          {text('RUN', 'recipientRut', draft.recipient.rut, 20, (rut) =>
            recipient({ rut }),
          )}
          {text('Nombre', 'recipientName', draft.recipient.name, 120, (name) =>
            recipient({ name }),
          )}
          {text(
            'Parentesco',
            'recipientRelationship',
            draft.recipient.relationship,
            60,
            (relationship) => recipient({ relationship }),
          )}
        </div>
      )}
      {draft.taker === 'HOME' && (
        <div className="flex flex-wrap gap-3">
          {text(
            'Encargado',
            'homeResponsible',
            draft.home.responsible,
            120,
            (responsible) => home({ responsible }),
          )}
          {text(
            'Fecha y hora',
            'homeAt',
            draft.home.at,
            16,
            (at) => home({ at }),
            'datetime-local',
          )}
        </div>
      )}
    </>
  );
}
