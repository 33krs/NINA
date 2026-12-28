import type { HealthControlDefinition } from '../health-control-definitions';
import {
  CONTROL_CHOICES,
  controlWindow,
} from '../../supervision-calendar/supervision-calendar';

export const SUPERVISION_CONTROL_ID = 'supervision-control';

const PERFORMED_ON = 'answers.performedOn';

/**
 * Which health supervision control of the calendar was done, and the day it was
 * done (docs/supervision-calendar.md). The calendar reads these records to say
 * which controls are done. ASSUMPTION: a control done outside every period of
 * its own is another control, so the day must lie inside them; the norm does
 * not say what to do with a control done outside its periods.
 */
export const SUPERVISION_CONTROL_V1: HealthControlDefinition = {
  id: SUPERVISION_CONTROL_ID,
  version: 1,
  title: 'Control de supervisión de salud',
  description:
    'Registra qué control del calendario de supervisión de salud se hizo y el día en que se hizo.',
  minAgeYears: 0,
  maxAgeYears: 9,
  fields: [
    {
      key: 'control',
      label: 'Control',
      type: 'select',
      required: true,
      options: CONTROL_CHOICES.map(({ code, name }) => ({
        value: code,
        label: name,
      })),
    },
    {
      key: 'performedOn',
      label: 'Fecha en que se hizo',
      type: 'date',
      required: true,
    },
    { key: 'notes', label: 'Observaciones', type: 'text', maxLength: 1000 },
  ],
  check: ({ control, performedOn }, { dateOfBirth, today }) => {
    const window = controlWindow(String(control), dateOfBirth);
    const day = String(performedOn);
    if (window === null) return [];
    if (day > today)
      return [
        { field: PERFORMED_ON, message: 'performedOn cannot be in the future' },
      ];
    if (day < window.from || day > window.to)
      return [
        {
          field: PERFORMED_ON,
          message: `performedOn must be from ${window.from} to ${window.to}, the periods of this control`,
        },
      ];
    return [];
  },
};

/** Version 2: the notes become the general information, with room to write. */
export const SUPERVISION_CONTROL: HealthControlDefinition = {
  ...SUPERVISION_CONTROL_V1,
  version: 2,
  fields: [
    ...SUPERVISION_CONTROL_V1.fields.filter(({ key }) => key !== 'notes'),
    {
      key: 'notes',
      label: 'Información general',
      type: 'text',
      maxLength: 10_000,
    },
  ],
};
