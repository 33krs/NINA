'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { chileDay } from '@/lib/agenda';
import { getApiClient } from '@/lib/api';
import {
  BLOCKS_PATH,
  BLOCK_TYPES,
  appointmentsText,
  blockFailureMessage,
  blockInput,
  blockText,
  calendarPath,
  dayText,
  deliveriesText,
  monthLabel,
  monthOf,
  monthWeeks,
  otherMonth,
  shortType,
  unblockFailureMessage,
  unblockPath,
  type BlockDraft,
  type BlockInput,
  type BlockType,
  type CalendarBlock,
  type InstitutionalCalendar,
} from '@/lib/institutional-calendar';
import { formatDay } from '@/lib/patient-record';
import { canManageCatalog } from '@/lib/pharmacy';
import { queryKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/stores/auth-store';
import { LoadError } from './load-error';

const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'] as const;

const COLORS: Record<BlockType, string> = {
  GENERAL: 'bg-red-100 text-red-900',
  PHARMACY: 'bg-blue-100 text-blue-900',
  AGENDA: 'bg-purple-100 text-purple-900',
};

type Notice = { failed: boolean; text: string } | null;

/** The days the institution does not work, and what is set for each day. */
export function CalendarView() {
  const today = chileDay(new Date());
  const canManage = canManageCatalog(
    useAuthStore((state) => state.account?.role),
  );
  const queryClient = useQueryClient();
  const [month, setMonth] = useState(() => monthOf(today));
  const [selected, setSelected] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  // Told by the view: a refusal reads the calendar again, and the form of a
  // day that turns out blocked is gone by then.
  const [notice, setNotice] = useState<Notice>(null);
  const calendar = useQuery({
    queryKey: queryKeys.pharmacy.calendar.month(month),
    queryFn: () =>
      getApiClient().get<InstitutionalCalendar>(calendarPath(month)),
  });
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: queryKeys.pharmacy.calendar.all,
    });
  const block = useMutation({
    mutationFn: (input: BlockInput) =>
      getApiClient().post<CalendarBlock>(BLOCKS_PATH, input),
    onSuccess: ({ day }) =>
      setNotice({ failed: false, text: `Se bloqueó el ${formatDay(day)}.` }),
    onError: (error) =>
      setNotice({ failed: true, text: blockFailureMessage(error) }),
    onSettled: refresh,
  });
  const unblock = useMutation({
    mutationFn: ({ id }: CalendarBlock) =>
      getApiClient().post<CalendarBlock>(unblockPath(id), {}),
    onSuccess: ({ day }) =>
      setNotice({ failed: false, text: `Se desbloqueó el ${formatDay(day)}.` }),
    onError: (error) =>
      setNotice({ failed: true, text: unblockFailureMessage(error) }),
    onSettled: refresh,
  });
  const saving = block.isPending || unblock.isPending;

  const blocks = new Map(
    calendar.data?.blocks.map((found) => [found.day, found]),
  );
  const deliveries = new Map(
    calendar.data?.deliveries.map(({ day, count }) => [day, count]),
  );
  const appointments = new Map(
    calendar.data?.appointments.map(({ day, count }) => [day, count]),
  );
  const chosen = selected ? blocks.get(selected) : undefined;
  const goTo = (target: string) => {
    setMonth(target);
    setSelected(null);
    setAsking(false);
    setNotice(null);
  };
  const select = (day: string) => {
    setSelected(day);
    setAsking(false);
    setNotice(null);
  };
  const close = () => setAsking(false);

  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-semibold">Calendario Institucional</h2>
      {!canManage && (
        <p>
          Solo administradores e instructores pueden bloquear y desbloquear
          días.
        </p>
      )}
      {notice && (
        <p
          role={notice.failed ? 'alert' : 'status'}
          className={notice.failed ? 'text-red-700' : 'text-green-800'}
        >
          {notice.text}
        </p>
      )}
      {calendar.isError && (
        <LoadError
          message="No se pudo cargar el calendario."
          onRetry={() => void calendar.refetch()}
        />
      )}
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex flex-col gap-4">
          {[month, otherMonth(month, 1)].map((shown) => (
            <SideMonth
              key={shown}
              month={shown}
              today={today}
              blocks={blocks}
            />
          ))}
        </div>
        <div className="flex min-w-0 flex-1 basis-80 flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-label="Mes anterior"
              disabled={saving}
              onClick={() => goTo(otherMonth(month, -1))}
              className="rounded border px-3 py-1 disabled:opacity-60"
            >
              ‹
            </button>
            <button
              type="button"
              aria-label="Mes siguiente"
              disabled={saving}
              onClick={() => goTo(otherMonth(month, 1))}
              className="rounded border px-3 py-1 disabled:opacity-60"
            >
              ›
            </button>
            <h3 aria-live="polite" className="font-medium">
              {monthLabel(month)}
            </h3>
            {canManage && (
              <button
                type="button"
                disabled={
                  !selected || selected < today || !calendar.data || saving
                }
                onClick={() => {
                  setNotice(null);
                  setAsking(true);
                }}
                className="ml-auto rounded border px-3 py-1 disabled:opacity-60"
              >
                {chosen ? '🔓 Desbloquear día' : '🔒 Bloquear día'}
              </button>
            )}
          </div>
          {calendar.isPending && <p>Cargando…</p>}
          <table className="w-full table-fixed border-collapse text-sm">
            <caption className="sr-only">
              Días de {monthLabel(month).toLowerCase()}
            </caption>
            <thead>
              <tr>
                {WEEKDAYS.map((weekday) => (
                  <th key={weekday} scope="col" className="p-1 font-medium">
                    {weekday}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {monthWeeks(month).map((week, index) => (
                <tr key={index}>
                  {week.map((day, cell) => (
                    <td key={cell} className="border p-0 align-top">
                      {day && (
                        <DayButton
                          day={day}
                          block={blocks.get(day)}
                          deliveries={deliveries.get(day) ?? 0}
                          appointments={appointments.get(day) ?? 0}
                          today={day === today}
                          selected={day === selected}
                          disabled={saving}
                          onSelect={() => select(day)}
                        />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <ul
            aria-label="Tipos de bloqueo"
            className="flex flex-wrap gap-2 text-sm"
          >
            {BLOCK_TYPES.map(({ type, label }) => (
              <li key={type} className={`rounded px-2 py-1 ${COLORS[type]}`}>
                {label}
              </li>
            ))}
            <li className="rounded border px-2 py-1">📅 Con Agendas</li>
          </ul>
          {selected && (
            <section
              aria-label="Día elegido"
              className="flex flex-col gap-2 rounded border p-3"
            >
              <h4 className="font-medium">{formatDay(selected)}</h4>
              {calendar.data && (
                <p>{chosen ? blockText(chosen) : 'Sin bloqueo.'}</p>
              )}
              {selected < today && (
                <p>Solo se cambia el día actual o uno futuro.</p>
              )}
              {!!deliveries.get(selected) && (
                <p>
                  Tiene {deliveriesText(deliveries.get(selected)!)}. Bloquear el
                  día no cambia fechas ya dadas.
                </p>
              )}
              {!!appointments.get(selected) && (
                <p>
                  Tiene {appointmentsText(appointments.get(selected)!)}.
                  Bloquear el día no las anula.
                </p>
              )}
              {asking && !chosen && (
                <BlockForm
                  day={selected}
                  saving={saving}
                  onCancel={close}
                  onSave={(input) => block.mutate(input, { onSettled: close })}
                />
              )}
              {asking && chosen && (
                <div className="flex flex-col gap-2">
                  <p>¿Desbloquear este día?</p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() =>
                        unblock.mutate(chosen, { onSettled: close })
                      }
                      className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
                    >
                      {saving ? 'Guardando…' : 'Aceptar'}
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={close}
                      className="rounded border px-3 py-2 disabled:opacity-60"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </section>
  );
}

function DayButton({
  day,
  block,
  deliveries,
  appointments,
  today,
  selected,
  disabled,
  onSelect,
}: Readonly<{
  day: string;
  block: CalendarBlock | undefined;
  deliveries: number;
  appointments: number;
  today: boolean;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
}>) {
  const text = dayText(day, block, deliveries, appointments);
  return (
    <button
      type="button"
      data-day={day}
      title={text}
      aria-label={text}
      aria-pressed={selected}
      aria-current={today ? 'date' : undefined}
      disabled={disabled}
      onClick={onSelect}
      className={`flex h-16 w-full flex-col items-start gap-1 overflow-hidden p-1 ${
        today ? 'bg-yellow-200 font-semibold' : ''
      } ${selected ? 'outline-2 -outline-offset-2 outline-blue-700' : ''}`}
    >
      {Number(day.slice(8))}
      {block && (
        <span
          className={`max-w-full truncate rounded px-1 text-xs ${COLORS[block.type]}`}
        >
          {shortType(block.type)}
        </span>
      )}
      {(deliveries > 0 || appointments > 0) && (
        <span className="flex flex-wrap gap-x-1 text-xs">
          {deliveries > 0 && <span>💊 {deliveries}</span>}
          {appointments > 0 && <span>📅 {appointments}</span>}
        </span>
      )}
    </button>
  );
}

/** A small month, only to look at. */
function SideMonth({
  month,
  today,
  blocks,
}: Readonly<{
  month: string;
  today: string;
  blocks: ReadonlyMap<string, CalendarBlock>;
}>) {
  return (
    <table className="text-center text-xs">
      <caption className="pb-1 font-medium">{monthLabel(month)}</caption>
      <thead>
        <tr>
          {WEEKDAYS.map((weekday) => (
            <th key={weekday} scope="col" className="px-1 font-normal">
              {weekday.slice(0, 2)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {monthWeeks(month).map((week, index) => (
          <tr key={index}>
            {week.map((day, cell) => {
              const block = day ? blocks.get(day) : undefined;
              return (
                <td
                  key={cell}
                  title={block && blockText(block)}
                  className={`px-1 ${block ? COLORS[block.type] : ''} ${
                    day === today ? 'bg-yellow-200 font-semibold' : ''
                  }`}
                >
                  {day && Number(day.slice(8))}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function BlockForm({
  day,
  saving,
  onSave,
  onCancel,
}: Readonly<{
  day: string;
  saving: boolean;
  onSave: (input: BlockInput) => void;
  onCancel: () => void;
}>) {
  const [draft, setDraft] = useState<BlockDraft>({ type: '', reason: '' });
  const [invalid, setInvalid] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const result = blockInput(day, draft);
    setInvalid(result.ok ? '' : result.error);
    if (result.ok) onSave(result.input);
  };
  const change = (part: Partial<BlockDraft>) => {
    setInvalid('');
    setDraft({ ...draft, ...part });
  };
  return (
    <form
      noValidate
      aria-label="Bloquear día"
      onSubmit={submit}
      className="flex flex-col gap-3"
    >
      <fieldset disabled={saving} className="flex flex-col gap-3">
        <legend className="sr-only">Bloquear día</legend>
        <label className="flex flex-col gap-1">
          Tipo de bloqueo
          <select
            name="blockType"
            value={draft.type}
            onChange={(event) =>
              change({ type: event.target.value as BlockType | '' })
            }
            className="rounded border px-2 py-1"
          >
            <option value="">Elige un tipo</option>
            {BLOCK_TYPES.map(({ type, label }) => (
              <option key={type} value={type}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Motivo
          <input
            name="blockReason"
            value={draft.reason}
            maxLength={200}
            onChange={(event) => change({ reason: event.target.value })}
            className="rounded border px-2 py-1"
          />
        </label>
        {invalid && (
          <p role="alert" className="text-red-700">
            {invalid}
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="submit"
            className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
          >
            {saving ? 'Guardando…' : 'Aceptar'}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="rounded border px-3 py-2 disabled:opacity-60"
          >
            Cancelar
          </button>
        </div>
      </fieldset>
    </form>
  );
}
