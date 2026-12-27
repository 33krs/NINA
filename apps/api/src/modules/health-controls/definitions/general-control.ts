import type { HealthControlDefinition } from '../health-control-definitions';

/**
 * The health control of any age: who carried it out and what they observed.
 * `performedBy` is the profession of whoever did it, not the account that
 * recorded it, which every record already keeps.
 */
export const GENERAL_CONTROL: HealthControlDefinition = {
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
