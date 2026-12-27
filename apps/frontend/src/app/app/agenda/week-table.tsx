import {
  appointmentIn,
  appointmentPatient,
  dayLabel,
  daySlots,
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

/** The week of one professional: each slot is free or has one appointment. */
export function WeekTable({
  start,
  appointments,
  closed,
  bookable,
  onReserve,
  onCancel,
}: Readonly<{
  start: string;
  appointments: readonly AgendaAppointment[];
  closed: ReadonlyMap<string, CalendarBlock>;
  /** Whether the professional takes new appointments. */
  bookable: boolean;
  onReserve: (day: string, slot: Slot) => void;
  onCancel: (appointment: AgendaAppointment) => void;
}>) {
  const days = weekDays(start);
  const slotsOfDay = days.map(daySlots);
  return (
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
                const appointment = appointmentIn(appointments, slot);
                const label = `${dayLabel(day)} ${slotLabel(slot)}`;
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
        </tbody>
      </table>
    </div>
  );
}
