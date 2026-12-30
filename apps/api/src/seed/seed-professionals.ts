import type { Profession } from '@prisma/client';
import { uuidV5 } from './seed-ids';

/** A fixed, random namespace: the same professionals in every dataset. */
const NAMESPACE = 'b1b0a3de-6a0f-4d6e-8a53-0c7f2d9e4b16';

export interface SeedProfessional {
  readonly id: string;
  readonly name: string;
  readonly profession: Profession;
  readonly specialty: string | null;
}

/** The id of the fictitious professional with this key. */
export const seedProfessionalId = (key: string) => uuidV5(NAMESPACE, key);

const professional = (
  key: string,
  name: string,
  profession: Profession,
  specialty: string | null = null,
): SeedProfessional => ({
  id: seedProfessionalId(key),
  name,
  profession,
  specialty,
});

/** The fictitious professionals that attend the appointments of the seed. */
export const SEED_PROFESSIONALS: readonly SeedProfessional[] = [
  professional(
    'physician-1',
    'Camila Rojas Vera',
    'PHYSICIAN',
    'Medicina familiar',
  ),
  professional('physician-2', 'Andrés Fuentes Lagos', 'PHYSICIAN', 'Pediatría'),
  professional('nurse-1', 'Paula Contreras Díaz', 'NURSE'),
  professional('midwife-1', 'Valentina Herrera Pino', 'MIDWIFE'),
  professional('nutritionist-1', 'Diego Morales Araya', 'NUTRITIONIST'),
  professional('psychologist-1', 'Marcela Soto Bravo', 'PSYCHOLOGIST'),
];
