import type { PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';

/** The stable account id a spec uses for the professional it calls `label`. */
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

/** Creates that account once and returns its id. */
export async function seedProfessional(
  prisma: PrismaClient,
  label: string,
): Promise<string> {
  const id = professionalIdOf(label);
  await prisma.user.upsert({
    where: { id },
    update: {},
    create: {
      id,
      username: `pro${id.replaceAll('-', '').slice(0, 24)}`,
      passwordHash: 'not-a-real-hash',
      role: 'STUDENT',
    },
  });
  return id;
}
