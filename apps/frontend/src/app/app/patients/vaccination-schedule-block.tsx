'use client';

import { useQuery } from '@tanstack/react-query';
import { getApiClient } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import {
  doseAgeLabel,
  doseStatusLabel,
  doseTitle,
  scheduleFailureMessage,
  scheduleNote,
  scheduleSummary,
  splitSchedule,
  vaccinationSchedulePath,
  type DoseStatus,
  type ScheduledDose,
  type VaccinationSchedule,
} from '@/lib/vaccination-schedule';

const STATUS_STYLE: Record<DoseStatus, string> = {
  DONE: 'text-green-800',
  UPCOMING: 'text-gray-600',
  DUE: 'text-amber-800 font-medium',
  OVERDUE: 'text-red-700 font-medium',
  DEFERRED: 'text-gray-700 font-medium',
  LAPSED: 'text-gray-500',
};

/**
 * The vaccination calendar of a patient (docs/vaccination-schedule.md): a line
 * that sums it up, the doses that ask for something and the next ones, and the
 * whole calendar folded. Nothing shows from 6 years of age, where the calendar
 * does not apply.
 */
export function VaccinationScheduleBlock({
  patientId,
}: Readonly<{ patientId: string }>) {
  const schedule = useQuery({
    queryKey: queryKeys.immunizations.schedule(patientId),
    queryFn: () =>
      getApiClient().get<VaccinationSchedule>(
        vaccinationSchedulePath(patientId),
      ),
  });
  if (schedule.isError && !schedule.data)
    return (
      <section
        id="calendario-vacunacion"
        data-section="Calendario de vacunación"
        className="record-section"
      >
        <h2 className="text-lg font-semibold">Calendario de vacunación</h2>
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-red-700">{scheduleFailureMessage()}</p>
          <button
            type="button"
            onClick={() => void schedule.refetch()}
            className="btn-secondary"
          >
            Reintentar
          </button>
        </div>
      </section>
    );
  if (!schedule.data?.applies) return null;
  const { inView, folded } = splitSchedule(schedule.data.doses);
  return (
    <section
      id="calendario-vacunacion"
      data-section="Calendario de vacunación"
      className="record-section"
    >
      <h2 className="text-lg font-semibold">Calendario de vacunación</h2>
      <p className="font-medium" aria-live="polite">
        {scheduleSummary(schedule.data)}
      </p>
      <p className="text-sm text-gray-600">{scheduleNote(schedule.data)}</p>
      {inView.length > 0 && (
        <Doses label="Dosis del calendario" doses={inView} />
      )}
      {folded.length > 0 && (
        <details>
          <summary className="link cursor-pointer">
            Ver el resto del calendario ({folded.length} dosis)
          </summary>
          <Doses label="Resto del calendario" doses={folded} />
        </details>
      )}
    </section>
  );
}

function Doses({
  label,
  doses,
}: Readonly<{ label: string; doses: ScheduledDose[] }>) {
  return (
    <ul aria-label={label} className="flex flex-col divide-y rounded border">
      {doses.map((dose) => (
        <li
          key={`${dose.code}-${dose.dose}`}
          className="flex flex-wrap justify-between gap-x-3 px-3 py-2"
        >
          <span>
            {doseTitle(dose)}
            <span className="text-gray-600">
              {' '}
              · {doseAgeLabel(dose.ageMonths)}
            </span>
          </span>
          <span className={STATUS_STYLE[dose.status]}>
            {doseStatusLabel(dose)}
          </span>
        </li>
      ))}
    </ul>
  );
}
