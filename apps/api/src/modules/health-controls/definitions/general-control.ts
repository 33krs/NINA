import type { HealthControlDefinition } from '../health-control-definitions';

/**
 * The health control of any age: who carried it out and what they observed.
 * `performedBy` is the profession of whoever did it, not the account that
 * recorded it, which every record already keeps.
 */
export const GENERAL_CONTROL_V1: HealthControlDefinition = {
  id: 'general-control',
  version: 1,
  title: 'Control de salud',
  description: 'Registra quién realizó el control y sus observaciones.',
  fields: [
    {
      key: 'performedBy',
      label: 'Realizado por',
      type: 'select',
      required: true,
      options: [
        { value: 'PHYSICIAN', label: 'Médico/a' },
        { value: 'NURSE', label: 'Enfermero/a' },
        { value: 'MIDWIFE', label: 'Matrón/a' },
        { value: 'TECHNICIAN', label: 'Técnico/a en enfermería' },
        { value: 'OTHER', label: 'Otro' },
      ],
    },
    {
      key: 'observations',
      label: 'Observaciones',
      type: 'text',
      required: true,
      maxLength: 2000,
    },
  ],
};

/** Version 2: one field, with room to write, for the general information. */
export const GENERAL_CONTROL: HealthControlDefinition = {
  ...GENERAL_CONTROL_V1,
  version: 2,
  description: 'Registra quién realizó el control y la información general.',
  fields: [
    ...GENERAL_CONTROL_V1.fields.filter(({ key }) => key !== 'observations'),
    {
      key: 'observations',
      label: 'Información general',
      type: 'text',
      required: true,
      maxLength: 10_000,
    },
  ],
};
