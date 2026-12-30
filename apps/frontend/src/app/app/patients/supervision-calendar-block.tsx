'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import { SUPERVISION_CONTROL_ID } from '@/lib/health-controls';
import { queryKeys } from '@/lib/query-keys';
import {
  canRecordControl,
  canRecordSupervision,
  controlStatusLabel,
  doneControls,
  doneControlsLine,
  recordHint,
  supervisionCalendarPath,
  supervisionFailureMessage,
  supervisionNote,
  supervisionSummary,
  unrecordedControls,
  unrecordedControlsLine,
  visibleControls,
  type ControlStatus,
  type SupervisionCalendar,
  type SupervisionControl,
} from '@/lib/supervision-calendar';
import {
  HealthControlRecorder,
  useAvailableHealthControls,
} from './health-control-form';

const STATUS_STYLE: Record<ControlStatus, string> = {
  UPCOMING: 'text-gray-600',
  IN_PERIOD: 'text-green-800 font-medium',
  LATE: 'text-amber-800 font-medium',
  DONE: 'text-green-800',
  NOT_RECORDED: 'text-gray-500',
};

/** The health control that records a control of the calendar (docs/supervision-calendar.md). */

/**
 * The health supervision calendar of a patient (docs/supervision-calendar.md):
 * a line that says what corresponds now and the next control, the controls in
 * or near their period, and the controls done and the ones without a record in
 * lists of their own. A control can be recorded from here while the patient is
 * not passive and is offered the control that records it. Nothing shows past 9 years 11 months 29 days, where the
 * calendar does not apply.
 */
export function SupervisionCalendarBlock({
  patientId,
  passive,
}: Readonly<{ patientId: string; passive: boolean }>) {
  const [recording, setRecording] = useState<string | null>(null);
  const offered = useAvailableHealthControls(patientId);
  const canRecord =
    !passive && canRecordSupervision(offered.data, SUPERVISION_CONTROL_ID);
  const calendar = useQuery({
    queryKey: queryKeys.supervision.calendar(patientId),
    queryFn: () =>
      getApiClient().get<SupervisionCalendar>(
        supervisionCalendarPath(patientId),
      ),
  });
  if (calendar.isError && !calendar.data)
    return (
      <section
        id="calendario-controles"
        data-section="Calendario de controles de salud"
        className="record-section"
      >
        <h2 className="text-lg font-semibold">
          Calendario de controles de salud
        </h2>
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-red-700">{supervisionFailureMessage()}</p>
          <button
            type="button"
            onClick={() => void calendar.refetch()}
            className="btn-secondary"
          >
            Reintentar
          </button>
        </div>
      </section>
    );
  if (!calendar.data?.applies) return null;
  const done = doneControlsLine(calendar.data);
  const unrecorded = unrecordedControlsLine(calendar.data);
  const item = (control: SupervisionControl) => (
    <li key={control.code} className="flex flex-col gap-2 px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span>{control.name}</span>
        <span className="flex flex-wrap items-center gap-2">
          <span className={STATUS_STYLE[control.status]}>
            {controlStatusLabel(control)}
          </span>
          {canRecord && canRecordControl(control) && recording === null && (
            <button
              type="button"
              aria-label={`Registrar ${control.name}`}
              onClick={() => setRecording(control.code)}
              className="btn-secondary px-2 py-1 text-sm"
            >
              Registrar
            </button>
          )}
        </span>
      </div>
      {recording === control.code && (
        <div className="flex flex-col gap-1">
          <p className="text-sm text-gray-600">{recordHint(control)}</p>
          <HealthControlRecorder
            patientId={patientId}
            definitionId={SUPERVISION_CONTROL_ID}
            initialAnswers={{ control: control.code }}
            onDone={() => setRecording(null)}
          />
        </div>
      )}
    </li>
  );
  return (
    <section
      id="calendario-controles"
      data-section="Calendario de controles de salud"
      className="record-section"
    >
      <h2 className="text-lg font-semibold">
        Calendario de controles de salud
      </h2>
      <p className="font-medium" aria-live="polite">
        {supervisionSummary(calendar.data)}
      </p>
      <p className="text-sm text-gray-600">{supervisionNote()}</p>
      <ul
        aria-label="Controles del calendario"
        className="flex flex-col divide-y rounded border"
      >
        {visibleControls(calendar.data).map(item)}
      </ul>
      {done && (
        <details>
          <summary className="cursor-pointer text-sm text-gray-700">
            {done}
          </summary>
          <ul
            aria-label="Controles hechos"
            className="mt-1 flex flex-col divide-y rounded border"
          >
            {doneControls(calendar.data).map(item)}
          </ul>
        </details>
      )}
      {unrecorded && (
        <details>
          <summary className="cursor-pointer text-sm text-gray-700">
            {unrecorded}
          </summary>
          <ul
            aria-label="Controles sin registro"
            className="mt-1 flex flex-col divide-y rounded border"
          >
            {unrecordedControls(calendar.data).map(item)}
          </ul>
        </details>
      )}
    </section>
  );
}
