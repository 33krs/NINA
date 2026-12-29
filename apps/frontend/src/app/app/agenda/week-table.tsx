import {
  appointmentIn,
  appointmentPatient,
  appointmentsOn,
  appointmentsStartingIn,
  dayLabel,
  daySlots,
  outsideSlots,
  ownHours,
  slotLabel,
  weekDays,
  weekLabel,
  type AgendaAppointment,
  type Slot,
} from '@/lib/agenda';
import {
  agendaClosedText,
  type CalendarBlock,
} from '@/lib/institutional-calendar';
import { professionalLabel } from '@/lib/professionals';

/**
 * A week of slots. With one professional each slot is free or has one
 * appointment; with everyone it lists every appointment and takes more.
 */
export function WeekTable({
  start,
  selected,
  everyone,
  appointments,
  closed,
  bookable,
  onReserve,
  onCancel,
}: Readonly<{
  start: string;
  /** The day picked, marked in the headings. */
  selected: string;
  everyone: boolean;
  appointments: readonly AgendaAppointment[];
  closed: ReadonlyMap<string, CalendarBlock>;
  /** Whether someone shown takes new appointments. */
  bookable: boolean;
  onReserve: (day: string, slot: Slot) => void;
  onCancel: (appointment: AgendaAppointment) => void;
}>) {
  const days = weekDays(start);
  const slotsOfDay = days.map(daySlots);
  // Everyone's appointments that start in no slot of their day.
  const outside = everyone
    ? days.map((day, column) =>
        outsideSlots(appointmentsOn(appointments, day), slotsOfDay[column]),
      )
    : [];
  return (
    <div className="overflow-x-auto rounded-lg bg-white">
      <table
        className={`w-full border-collapse text-sm ${everyone ? 'min-w-[56rem]' : ''}`}
      >
        <caption className="sr-only">{weekLabel(start)}</caption>
        <thead className="bg-slate-100">
          <tr>
            <th scope="col" className="border px-2 py-1">
              Hora
            </th>
            {days.map((day) => {
              const block = closed.get(day);
              return (
                <th
                  key={day}
                  scope="col"
                  aria-current={day === selected ? 'date' : undefined}
                  className={`border px-2 py-1 ${day === selected ? 'bg-blue-100' : ''}`}
                >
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
              <th scope="row" className="border px-2 py-1 align-top">
                {slotLabel(first)}
              </th>
              {days.map((day, column) => {
                const slot = slotsOfDay[column][row];
                const label = `${dayLabel(day)} ${slotLabel(slot)}`;
                if (everyone) {
                  const booked = appointmentsStartingIn(appointments, slot);
                  const shut = closed.has(day);
                  return (
                    <td key={day} className="border px-2 py-1 align-top">
                      <div className="flex flex-col items-start gap-2">
                        <Booked
                          appointments={booked}
                          slot={slot}
                          label={label}
                          onCancel={onCancel}
                        />
                        {!shut && bookable ? (
                          <button
                            type="button"
                            aria-label={`Agregar cita ${label}`}
                            onClick={() => onReserve(day, slot)}
                            className="btn-secondary px-2 py-0.5"
                          >
                            Agregar cita
                          </button>
                        ) : (
                          booked.length === 0 && (
                            <span className="text-gray-600">
                              {shut ? 'Cerrado' : '—'}
                            </span>
                          )
                        )}
                      </div>
                    </td>
                  );
                }
                const appointment = appointmentIn(appointments, slot);
                return (
                  <td key={day} className="border px-2 py-1">
                    {appointment ? (
                      <div className="flex flex-col items-start gap-1">
                        <span className="font-medium">
                          {appointmentPatient(appointment)}
                        </span>
                        <button
                          type="button"
                          aria-label={`Cancelar cita ${label}`}
                          onClick={() => onCancel(appointment)}
                          className="btn-secondary px-2 py-0.5"
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : closed.has(day) ? (
                      <span className="text-gray-600">Cerrado</span>
                    ) : bookable ? (
                      <button
                        type="button"
                        aria-label={`Reservar ${label}`}
                        onClick={() => onReserve(day, slot)}
                        className="btn-secondary px-2 py-0.5"
                      >
                        Reservar
                      </button>
                    ) : (
                      <span className="text-gray-600">—</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
          {outside.some((found) => found.length > 0) && (
            <tr>
              <th scope="row" className="border px-2 py-1 align-top">
                Otro horario
              </th>
              {days.map((day, column) => (
                <td key={day} className="border px-2 py-1 align-top">
                  <Booked
                    appointments={outside[column]}
                    label={dayLabel(day)}
                    onCancel={onCancel}
                  />
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Booked({
  appointments,
  slot,
  label,
  onCancel,
}: Readonly<{
  appointments: readonly AgendaAppointment[];
  /** The slot they are listed under, if any. */
  slot?: Slot;
  label: string;
  onCancel: (appointment: AgendaAppointment) => void;
}>) {
  if (appointments.length === 0) return null;
  return (
    <ul className="flex w-full flex-col gap-2">
      {appointments.map((appointment) => {
        const hours = ownHours(appointment, slot);
        return (
          <li
            key={appointment.id}
            className="flex flex-col items-start gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-1"
          >
            <span className="[overflow-wrap:anywhere]">
              <strong className="block">
                {appointmentPatient(appointment)}
              </strong>
              {professionalLabel(appointment.professional)}
              {hours && ` · ${hours}`}
            </span>
            <button
              type="button"
              aria-label={`Cancelar cita ${label} de ${appointmentPatient(appointment)} con ${appointment.professional.name}`}
              onClick={() => onCancel(appointment)}
              className="btn-secondary px-2 py-0.5"
            >
              Cancelar
            </button>
          </li>
        );
      })}
    </ul>
  );
}
