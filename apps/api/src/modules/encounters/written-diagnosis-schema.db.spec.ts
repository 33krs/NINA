import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { PrismaService } from '../../prisma/prisma.service';
import { seedProfessional } from '../../testing/professional.fixture';

const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const suite =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' && url ? describe : describe.skip;

// The rules of 20261231240000_written_diagnosis that Prisma cannot declare.
suite('written diagnoses in the database', () => {
  const run = randomUUID().slice(0, 8);
  let prisma: PrismaService;
  let patientId: string;
  let professionalId: string;

  const encounter = (...diagnoses: { code?: string; text?: string }[]) =>
    prisma.encounter.create({
      data: {
        patientId,
        professionalId,
        date: new Date(),
        status: 'IN_PROGRESS',
        diagnoses: {
          create: diagnoses.map((diagnosis) => ({
            ...diagnosis,
            isPrincipal: false,
          })),
        },
      },
    });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    professionalId = await seedProfessional(prisma, `wds-${run}`);
    patientId = (
      await prisma.patient.create({
        data: {
          rut: `wds-${run}`,
          firstName: 'Written',
          lastName: 'Schema',
          dateOfBirth: new Date('1990-01-01'),
          isSimulated: true,
        },
      })
    ).id;
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it.each([
    ['both a code and a text', { code: 'I10', text: 'x' }],
    ['neither', {}],
    ['a blank text', { text: '   ' }],
    ['201 characters', { text: 'x'.repeat(201) }],
  ])('refuses %s', async (_label, diagnosis) => {
    await expect(encounter(diagnosis)).rejects.toThrow(
      /EncounterDiagnosis_written_check/,
    );
  });

  it('refuses the same text twice in any case', async () => {
    await expect(
      encounter({ text: 'Ñandú' }, { text: 'ÑANDÚ' }),
    ).rejects.toThrow(/Unique constraint/);
  });

  it('takes 200 characters, and written ones beside coded ones', async () => {
    await expect(
      encounter({ text: 'ñ'.repeat(200) }, { text: 'Otro' }, { code: 'I10' }),
    ).resolves.toBeDefined();
  });
});
