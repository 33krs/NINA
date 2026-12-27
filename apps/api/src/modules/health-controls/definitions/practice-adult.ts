import type { HealthControlDefinition } from '../health-control-definitions';

/**
 * A simplified control to practise with. ASSUMPTION: its questions, options
 * and score were chosen to exercise every field type of the engine; they are
 * not a clinical instrument (not EMPA, not EFAM) and no clinical decision may
 * rest on them. It asks for no vital sign: those are recorded once, as vital
 * signs readings. Retired: the general control took its place, and the records
 * it left are still read with it.
 */
export const PRACTICE_ADULT_CONTROL: HealthControlDefinition = {
  id: 'practice-adult',
  version: 1,
  retired: true,
  title: 'Control de práctica: adulto',
  description:
    'Control simplificado para practicar. No es un instrumento clínico: las preguntas y el puntaje son supuestos.',
  minAgeYears: 18,
  fields: [
    {
      key: 'smoker',
      label: '¿Fuma actualmente?',
      type: 'boolean',
      required: true,
    },
    {
      key: 'physicalActivity',
      label: 'Actividad física',
      type: 'select',
      required: true,
      options: [
        { value: 'NONE', label: 'Sedentario' },
        { value: 'OCCASIONAL', label: 'Ocasional' },
        { value: 'REGULAR', label: 'Regular (3 o más veces por semana)' },
      ],
    },
    {
      key: 'symptoms',
      label: 'Síntomas en el último mes',
      type: 'multiselect',
      options: [
        { value: 'CHEST_PAIN', label: 'Dolor torácico' },
        { value: 'DYSPNEA', label: 'Disnea' },
        { value: 'EDEMA', label: 'Edema' },
        { value: 'PALPITATIONS', label: 'Palpitaciones' },
      ],
    },
    {
      key: 'waistCm',
      label: 'Circunferencia de cintura',
      type: 'number',
      min: 40,
      max: 200,
      decimals: 1,
      unit: 'cm',
    },
    { key: 'nextControlDate', label: 'Próximo control', type: 'date' },
    { key: 'notes', label: 'Observaciones', type: 'text', maxLength: 1000 },
  ],
  score: {
    label: 'Puntaje de práctica',
    compute: (answers) => {
      const activity = { NONE: 2, OCCASIONAL: 1, REGULAR: 0 } as Record<
        string,
        number
      >;
      const symptoms = Array.isArray(answers.symptoms)
        ? answers.symptoms.length
        : 0;
      return (
        (answers.smoker === true ? 2 : 0) +
        (activity[String(answers.physicalActivity)] ?? 0) +
        symptoms
      );
    },
    results: [
      { min: 0, code: 'LOW', label: 'Riesgo bajo (práctica)' },
      { min: 2, code: 'MODERATE', label: 'Riesgo moderado (práctica)' },
      { min: 4, code: 'HIGH', label: 'Riesgo alto (práctica)' },
    ],
  },
};
