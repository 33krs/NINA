import {
  appointmentPatient,
  appointmentsStartingIn,
  dayLabel,
  daySlots,
  longDayLabel,
  outsideSlots,
  ownHours,
  slotLabel,
  type AgendaAppointment,
  type Slot,
} from '@/lib/agenda';
import { professionalLabel } from '@/lib/professionals';

/** One day of the whole center: every appointment of each slot. */
export function DayTable({
  day,
  appointments,
  bookable,
  onReserve,
  onCancel,
}: Readonly<{
  day: string;
  appointments: readonly AgendaAppointment[];
  /** Whether the day is open and someone takes appointments. */
  bookable: boolean;
  onReserve: (day: string, slot: Slot) => void;
  onCancel: (appointment: AgendaAppointment) => void;
}>) {
  const slots = daySlots(day);
  const outside = outsideSlots(appointments, slots);
  return (
    <table className="w-full max-w-3xl border-collapse text-sm">
      <caption className="sr-only">{longDayLabel(day)}</caption>
      <thead>
        <tr>
          <th scope="col" className="w-16 border px-2 py-1">
            Hora
          </th>
          <th scope="col" className="border px-2 py-1 text-left">
            Citas
          </th>
        </tr>
      </thead>
      <tbody>
        {slots.map((slot) => {
          const label = `${dayLabel(day)} ${slotLabel(slot)}`;
          const booked = appointmentsStartingIn(appointments, slot);
          return (
            <tr key={slot.start}>
              <th scope="row" className="border px-2 py-1 align-top">
                {slotLabel(slot)}
              </th>
              <td className="border px-2 py-1">
                <div className="flex flex-col items-start gap-2">
                  <Booked
                    appointments={booked}
                    slot={slot}
                    label={label}
                    onCancel={onCancel}
                  />
                  {bookable && (
                    <button
                      type="button"
                      aria-label={`Agregar cita ${label}`}
                      onClick={() => onReserve(day, slot)}
                      className="btn-secondary px-2 py-0.5"
                    >
                      Agregar cita
                    </button>
                  )}
                </div>
              </td>
            </tr>
          );
        })}
        {outside.length > 0 && (
          <tr>
            <th scope="row" className="border px-2 py-1 align-top">
              Otro horario
            </th>
            <td className="border px-2 py-1">
              <Booked
                appointments={outside}
                label={dayLabel(day)}
                onCancel={onCancel}
              />
            </td>
          </tr>
        )}
      </tbody>
    </table>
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
            className="flex flex-wrap items-center justify-between gap-2 rounded border-l-4 border-blue-700 bg-blue-50 px-2 py-1"
          >
            <span>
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
