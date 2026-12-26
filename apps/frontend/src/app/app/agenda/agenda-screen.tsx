'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import { SessionUnavailableError } from '@/lib/api-client';
import {
  addDays,
  appointmentIn,
  appointmentsPath,
  chileDay,
  dayLabel,
  daySlots,
  slotLabel,
  weekDays,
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
import { queryKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/stores/auth-store';
import { CancelConfirm } from './cancel-confirm';
import { PatientName } from './patient-name';
import { ReserveForm } from './reserve-form';
import { WaitlistSection } from './waitlist-section';

/** What the user is doing on the week: reserving a free slot or confirming a cancellation. */
type Action =
  | Readonly<{ kind: 'reserve'; day: string; slot: Slot }>
  | Readonly<{ kind: 'cancel'; appointment: AgendaAppointment }>
  | null;

/** The weekly calendar of the signed-in professional. */
export function AgendaScreen() {
  const account = useAuthStore((state) => state.account);
  if (account === null) return <p>Cargando agenda…</p>;
  return <Agenda professionalId={account.id} username={account.username} />;
}

function Agenda({
  professionalId,
  username,
}: Readonly<{ professionalId: string; username: string }>) {
  const [start, setStart] = useState(() => weekStartOf(chileDay(new Date())));
  const [action, setAction] = useState<Action>(null);
  // The start of the appointment cancelled last, until something else is done.
  const [freed, setFreed] = useState<string | null>(null);

  const days = weekDays(start);
  const params = { professionalId, ...weekRange(start) };
  // No placeholder data: the key names the week, so the appointments of
  // another week are never shown under this one while it loads.
  const week = useQuery({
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

  const goTo = (target: string) => {
    setStart(target);
    setAction(null);
    setFreed(null);
  };
  const slotsOfDay = days.map(daySlots);

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Agenda</h1>
      <p>
        Profesional: <strong>{username}</strong>
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => goTo(addDays(start, -7))}
          className="rounded border px-3 py-1"
        >
          Semana anterior
        </button>
        <button
          type="button"
          onClick={() => goTo(weekStartOf(chileDay(new Date())))}
          className="rounded border px-3 py-1"
        >
          Hoy
        </button>
        <button
          type="button"
          onClick={() => goTo(addDays(start, 7))}
          className="rounded border px-3 py-1"
        >
          Semana siguiente
        </button>
        <span aria-live="polite" className="font-medium">
          {weekLabel(start)}
        </span>
      </div>

      {calendar.isError && !calendar.data && (
        <p role="alert" className="text-red-700">
          No se pudo consultar el calendario institucional: la agenda no muestra
          los días cerrados.
        </p>
      )}
      {week.isPending && <p>Cargando agenda…</p>}
      {week.isError && !week.data && (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-red-700">No se pudo cargar la agenda.</p>
          <button
            type="button"
            onClick={() => void week.refetch()}
            className="rounded border px-3 py-2"
          >
            Reintentar
          </button>
        </div>
      )}
      {week.data && (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">{weekLabel(start)}</caption>
            <thead>
              <tr>
                <th scope="col" className="border px-2 py-1">
                  Hora
                </th>
                {days.map((day) => {
                  const block = closed.get(day);
                  return (
                    <th key={day} scope="col" className="border px-2 py-1">
                      {dayLabel(day)}
                      {block && (
                        <span className="block text-xs font-normal text-red-800">
                          🔒 {agendaClosedText(block)}
                        </span>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {slotsOfDay[0].map((first, row) => (
                <tr key={first.start}>
                  <th scope="row" className="border px-2 py-1">
                    {slotLabel(first)}
                  </th>
                  {days.map((day, column) => {
                    const slot = slotsOfDay[column][row];
                    const appointment = appointmentIn(week.data, slot);
                    const label = `${dayLabel(day)} ${slotLabel(slot)}`;
                    return (
                      <td key={day} className="border px-2 py-1">
                        {appointment ? (
                          <div className="flex flex-col items-start gap-1">
                            <PatientName id={appointment.patientId} />
                            <button
                              type="button"
                              aria-label={`Cancelar cita ${label}`}
                              onClick={() => {
                                setFreed(null);
                                setAction({ kind: 'cancel', appointment });
                              }}
                              className="rounded border px-2 py-0.5"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : closed.has(day) ? (
                          <span className="text-gray-600">Cerrado</span>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Reservar ${label}`}
                            onClick={() => {
                              setFreed(null);
                              setAction({ kind: 'reserve', day, slot });
                            }}
                            className="rounded border px-2 py-0.5 text-gray-600"
                          >
                            Reservar
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {action?.kind === 'reserve' && (
        <ReserveForm
          key={action.slot.start}
          professionalId={professionalId}
          day={action.day}
          slot={action.slot}
          taken={appointmentIn(week.data ?? [], action.slot) !== null}
          closed={closed.has(action.day)}
          onDone={() => setAction(null)}
        />
      )}
      {action?.kind === 'cancel' && (
        <CancelConfirm
          key={action.appointment.id}
          appointment={action.appointment}
          onCancelled={() =>
            setFreed(formatDateTime(action.appointment.startTime))
          }
          onDone={() => setAction(null)}
        />
      )}
      <WaitlistSection professionalId={professionalId} freed={freed} />
    </section>
  );
}
