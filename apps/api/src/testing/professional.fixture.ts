import type { PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';

/** The stable id a spec uses for the professional it calls `label`. */
export function professionalIdOf(label: string): string {
  const hex = createHash('sha256').update(label).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

/** Creates that professional once and returns its id. */
export async function seedProfessional(
  prisma: PrismaClient,
  label: string,
): Promise<string> {
  const id = professionalIdOf(label);
  await prisma.professional.upsert({
    where: { id },
    update: {},
    create: { id, name: `Synthetic ${label}`, profession: 'PHYSICIAN' },
  });
  return id;
}

/** The account with the id of `label`, for a spec that signs in as someone. */
export async function seedAccount(
  prisma: PrismaClient,
  label: string,
): Promise<string> {
  const id = professionalIdOf(label);
  await prisma.user.upsert({
    where: { id },
    update: {},
    create: {
      id,
      username: `acc${id.replaceAll('-', '').slice(0, 24)}`,
      passwordHash: 'not-a-real-hash',
      role: 'STUDENT',
    },
  });
  return id;
}
