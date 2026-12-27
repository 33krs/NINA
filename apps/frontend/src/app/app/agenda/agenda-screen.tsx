'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import { SessionUnavailableError } from '@/lib/api-client';
import {
  addDays,
  appointmentsPath,
  chileDay,
  dayRange,
  longDayLabel,
  weekLabel,
  weekRange,
  weekStartOf,
  type AgendaAppointment,
  type Slot,
} from '@/lib/agenda';
import {
  agendaBlocks,
  agendaClosedText,
  weekCalendarPath,
  type InstitutionalCalendar,
} from '@/lib/institutional-calendar';
import { formatDateTime } from '@/lib/patient-record';
import {
  PROFESSIONALS_PATH,
  professionalLabel,
  type Professional,
} from '@/lib/professionals';
import { queryKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/stores/auth-store';
import { LoadError } from '../pharmacy/load-error';
import { CancelConfirm } from './cancel-confirm';
import { DayTable } from './day-table';
import { ProfessionalsAdmin } from './professionals-admin';
import { ReserveForm } from './reserve-form';
import { WaitlistSection } from './waitlist-section';
import { WeekTable } from './week-table';

/** What the user is doing: reserving a slot or confirming a cancellation. */
type Action =
  | Readonly<{ kind: 'reserve'; day: string; slot: Slot }>
  | Readonly<{ kind: 'cancel'; appointment: AgendaAppointment }>
  | null;

/**
 * The agenda of the center: one day with everyone's appointments, or the week
 * of the professional chosen.
 */
export function AgendaScreen() {
  const role = useAuthStore((state) => state.account?.role);
  const [day, setDay] = useState(() => chileDay(new Date()));
  // Empty is every professional.
  const [professionalId, setProfessionalId] = useState('');
  const [action, setAction] = useState<Action>(null);
  // The appointment cancelled last, until something else is done.
  const [freed, setFreed] = useState<AgendaAppointment | null>(null);

  const professionals = useQuery({
    queryKey: queryKeys.professionals.all,
    queryFn: () => getApiClient().get<Professional[]>(PROFESSIONALS_PATH),
  });
  const active = (professionals.data ?? []).filter(({ isActive }) => isActive);
  const chosen = professionals.data?.find(({ id }) => id === professionalId);

  const start = weekStartOf(day);
  const everyone = professionalId === '';
  const params = everyone
    ? dayRange(day)
    : { professionalId, ...weekRange(start) };
  // No placeholder data: the key names the range and the professional, so the
  // appointments of another one are never shown under this one while it loads.
  const agenda = useQuery({
    queryKey: queryKeys.appointments.range(params),
    queryFn: async () => {
      const rows = await getApiClient().get<unknown>(appointmentsPath(params));
      if (!Array.isArray(rows)) throw new SessionUnavailableError();
      return rows as AgendaAppointment[];
    },
  });

  // The days the agenda is shut. If it cannot be read, the slots stay on offer
  // and the API still refuses a reservation on a closed day.
  const calendar = useQuery({
    queryKey: queryKeys.pharmacy.calendar.week(start),
    queryFn: () =>
      getApiClient().get<InstitutionalCalendar>(weekCalendarPath(start)),
  });
  const closed = agendaBlocks(calendar.data?.blocks ?? []);
  const dayBlock = closed.get(day);

  const act = (next: Action) => {
    setFreed(null);
    setAction(next);
  };
  const goTo = (target: string) => {
    setDay(target);
    act(null);
  };
  const reserve = (on: string, slot: Slot) =>
    act({ kind: 'reserve', day: on, slot });
  const cancel = (appointment: AgendaAppointment) =>
    act({ kind: 'cancel', appointment });
  const step = everyone ? 1 : 7;

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Agenda</h1>

      {professionals.isError && !professionals.data && (
        <LoadError
          message="No se pudieron cargar los profesionales."
          onRetry={() => void professionals.refetch()}
        />
      )}
      <label className="flex max-w-md flex-col gap-1 font-medium">
        Profesional
        <select
          name="agendaProfessional"
          value={professionalId}
          onChange={(event) => {
            setProfessionalId(event.target.value);
            act(null);
          }}
          className="rounded border px-2 py-2 font-normal"
        >
          <option value="">Todos los profesionales</option>
          {professionals.data?.map((professional) => (
            <option key={professional.id} value={professional.id}>
              {professionalLabel(professional)}
              {professional.isActive ? '' : ' (inactivo)'}
            </option>
          ))}
        </select>
      </label>
      {professionals.data && active.length === 0 && (
        <p>
          Todavía no hay profesionales que atiendan: un administrador o un
          instructor puede agregarlos aquí.
        </p>
      )}
      <ProfessionalsAdmin role={role} professionals={professionals.data} />

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => goTo(addDays(day, -step))}
          className="btn-secondary px-3 py-1"
        >
          {everyone ? 'Día anterior' : 'Semana anterior'}
        </button>
        <button
          type="button"
          onClick={() => goTo(chileDay(new Date()))}
          className="btn-secondary px-3 py-1"
        >
          Hoy
        </button>
        <button
          type="button"
          onClick={() => goTo(addDays(day, step))}
          className="btn-secondary px-3 py-1"
        >
          {everyone ? 'Día siguiente' : 'Semana siguiente'}
        </button>
        <span aria-live="polite" className="font-medium">
          {everyone ? longDayLabel(day) : weekLabel(start)}
        </span>
      </div>

      {calendar.isError && !calendar.data && (
        <p role="alert" className="text-red-700">
          No se pudo consultar el calendario institucional: la agenda no muestra
          los días cerrados.
        </p>
      )}
      {everyone && dayBlock && (
        <p className="text-red-800">🔒 {agendaClosedText(dayBlock)}</p>
      )}
      {chosen && !chosen.isActive && (
        <p>Este profesional está inactivo: no toma citas nuevas.</p>
      )}
      {agenda.isPending && <p>Cargando agenda…</p>}
      {agenda.isError && !agenda.data && (
        <LoadError
          message="No se pudo cargar la agenda."
          onRetry={() => void agenda.refetch()}
        />
      )}
      {agenda.data &&
        (everyone ? (
          <DayTable
            day={day}
            appointments={agenda.data}
            bookable={active.length > 0 && !dayBlock}
            onReserve={reserve}
            onCancel={cancel}
          />
        ) : (
          <WeekTable
            start={start}
            appointments={agenda.data}
            closed={closed}
            bookable={chosen?.isActive === true}
            onReserve={reserve}
            onCancel={cancel}
          />
        ))}

      {action?.kind === 'reserve' && (
        <ReserveForm
          key={action.slot.start}
          professionals={everyone ? active : active.filter((p) => p === chosen)}
          day={action.day}
          slot={action.slot}
          closed={closed.has(action.day)}
          onDone={() => setAction(null)}
        />
      )}
      {action?.kind === 'cancel' && (
        <CancelConfirm
          key={action.appointment.id}
          appointment={action.appointment}
          onCancelled={() => setFreed(action.appointment)}
          onDone={() => setAction(null)}
        />
      )}
      {everyone
        ? freed && (
            <p
              role="status"
              className="flex flex-wrap items-center gap-2 rounded border border-blue-700 p-2"
            >
              Se liberó el horario del {formatDateTime(freed.startTime)} con{' '}
              {freed.professional.name}.
              <button
                type="button"
                onClick={() => {
                  setAction(null);
                  setProfessionalId(freed.professional.id);
                }}
                className="btn-secondary px-2 py-0.5"
              >
                Ver su lista de espera
              </button>
            </p>
          )
        : chosen && (
            <WaitlistSection
              key={professionalId}
              professionalId={professionalId}
              canAdd={chosen.isActive}
              freed={freed && formatDateTime(freed.startTime)}
            />
          )}
    </section>
  );
}
