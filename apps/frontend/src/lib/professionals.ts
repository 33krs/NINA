/** The professionals of the center (docs/professionals.md). */

import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';

export const PROFESSIONS = [
  ['PHYSICIAN', 'Médico'],
  ['NURSE', 'Enfermería'],
  ['MIDWIFE', 'Matronería'],
  ['DENTIST', 'Odontología'],
  ['PSYCHOLOGIST', 'Psicología'],
  ['NUTRITIONIST', 'Nutrición'],
  ['PHYSIOTHERAPIST', 'Kinesiología'],
  ['SOCIAL_WORKER', 'Trabajo social'],
  ['TECHNICIAN', 'Técnico'],
  ['OTHER', 'Otra'],
] as const;

export type Profession = (typeof PROFESSIONS)[number][0];

/** One row of GET /professionals. */
export interface Professional {
  id: string;
  name: string;
  profession: Profession;
  specialty: string | null;
  isActive: boolean;
}

export const PROFESSIONALS_PATH = '/professionals';
export const PROFESSIONAL_TEXT_MAX = 100;

export const professionLabel = (profession: Profession) =>
  PROFESSIONS.find(([key]) => key === profession)?.[1] ?? 'Otra';

/** "Ana Soto · Enfermería", with the specialty instead when there is one. */
export const professionalLabel = (
  professional: Pick<Professional, 'name' | 'profession'> &
    Partial<Pick<Professional, 'specialty'>>,
) =>
  `${professional.name} · ${professional.specialty || professionLabel(professional.profession)}`;

export interface ProfessionalDraft {
  name: string;
  /** Empty until one is chosen. */
  profession: string;
  specialty: string;
  isActive: boolean;
}

export type ProfessionalInput = Partial<Omit<Professional, 'id'>>;

type Result =
  | Readonly<{ ok: true; input: ProfessionalInput }>
  | Readonly<{ ok: false; error: string }>;

/** The body that creates a professional, or changes only what is different. */
export function professionalInput(
  draft: ProfessionalDraft,
  current?: Professional,
): Result {
  const name = draft.name.trim();
  if (!name) return { ok: false, error: 'Escribe el nombre.' };
  const profession = PROFESSIONS.find(([key]) => key === draft.profession)?.[0];
  if (!profession) return { ok: false, error: 'Elige la profesión.' };
  const specialty = draft.specialty.trim() || null;
  if (!current) return { ok: true, input: { name, profession, specialty } };
  const input: ProfessionalInput = {
    ...(name === current.name ? {} : { name }),
    ...(profession === current.profession ? {} : { profession }),
    ...(specialty === current.specialty ? {} : { specialty }),
    ...(draft.isActive === current.isActive
      ? {}
      : { isActive: draft.isActive }),
  };
  return Object.keys(input).length
    ? { ok: true, input }
    : { ok: false, error: 'No hay cambios que guardar.' };
}

export function professionalFailureMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'PROFESSIONAL_NOT_FOUND')
      return 'Ese profesional ya no existe. Recarga la página.';
    if (error.status === 400) return 'Revisa los datos e inténtalo de nuevo.';
  }
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si el cambio quedó guardado. Revisa la lista antes de intentarlo de nuevo.';
  return 'No se pudo guardar el cambio. Inténtalo de nuevo.';
}
