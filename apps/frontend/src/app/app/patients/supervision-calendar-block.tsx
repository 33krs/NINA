'use client';

import { useQuery } from '@tanstack/react-query';
import { getApiClient } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import {
  closedControlsLine,
  controlStatusLabel,
  supervisionCalendarPath,
  supervisionFailureMessage,
  supervisionNote,
  supervisionSummary,
  visibleControls,
  type ControlStatus,
  type SupervisionCalendar,
} from '@/lib/supervision-calendar';

const STATUS_STYLE: Record<ControlStatus, string> = {
  UPCOMING: 'text-gray-600',
  IN_PERIOD: 'text-green-800 font-medium',
  LATE: 'text-amber-800 font-medium',
  CLOSED: 'text-gray-500',
};

/**
 * The health supervision calendar of a patient (docs/supervision-calendar.md):
 * a line that says what corresponds now and the next control, and the controls
 * in or near their period. Nothing shows past 9 years 11 months 29 days, where
 * the calendar does not apply.
 */
export function SupervisionCalendarBlock({
  patientId,
}: Readonly<{ patientId: string }>) {
  const calendar = useQuery({
    queryKey: queryKeys.supervision.calendar(patientId),
    queryFn: () =>
      getApiClient().get<SupervisionCalendar>(
        supervisionCalendarPath(patientId),
      ),
  });
  if (calendar.isError && !calendar.data)
    return (
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-medium">
          Calendario de controles de salud
        </h2>
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-red-700">{supervisionFailureMessage()}</p>
          <button
            type="button"
            onClick={() => void calendar.refetch()}
            className="rounded border px-3 py-2"
          >
            Reintentar
          </button>
        </div>
      </section>
    );
  if (!calendar.data?.applies) return null;
  const closed = closedControlsLine(calendar.data);
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-medium">Calendario de controles de salud</h2>
      <p className="font-medium" aria-live="polite">
        {supervisionSummary(calendar.data)}
      </p>
      <p className="text-sm text-gray-600">{supervisionNote()}</p>
      <ul
        aria-label="Controles del calendario"
        className="flex flex-col divide-y rounded border"
      >
        {visibleControls(calendar.data).map((control) => (
          <li
            key={control.code}
            className="flex flex-wrap justify-between gap-x-3 px-3 py-2"
          >
            <span>{control.name}</span>
            <span className={STATUS_STYLE[control.status]}>
              {controlStatusLabel(control)}
            </span>
          </li>
        ))}
      </ul>
      {closed && <p className="text-sm text-gray-600">{closed}</p>}
    </section>
  );
}
