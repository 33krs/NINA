import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import {
  professionalIdOf,
  seedProfessional,
} from '../../testing/professional.fixture';

// Opt-in like encounter-appointment-index.db.spec.ts: a private loopback
// database that already ran `prisma migrate deploy`. It talks to the database
// directly (no service, no HTTP), so the constraints are the only arbiter.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('encounter diagnoses against a real database', () => {
  const run = randomUUID();
  const patientId = randomUUID();
  let prisma: PrismaClient;

  const encounter = () =>
    prisma.encounter.create({
      data: {
        patientId,
        professionalId: professionalIdOf(`ed-${run}`),
        date: new Date('2035-06-01T08:00:00Z'),
        status: 'IN_PROGRESS',
      },
    });
  const diagnose = (encounterId: string, code: string, isPrincipal: boolean) =>
    prisma.encounterDiagnosis.create({
      data: { encounterId, code, isPrincipal },
    });
  const refused = async (action: Promise<unknown>) =>
    action.then(
      () => undefined,
      (error: unknown) => String(error),
    );

  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: url });
    await seedProfessional(prisma, `ed-${run}`);
    await prisma.patient.create({
      data: {
        id: patientId,
        rut: professionalIdOf(`ed-${run}`),
        firstName: 'Encounter',
        lastName: 'Diagnosis',
        dateOfBirth: new Date('1990-01-01'),
        isSimulated: true,
      },
    });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('keeps a principal and secondary diagnoses of one encounter', async () => {
    const { id } = await encounter();
    await diagnose(id, 'E11.9', true);
    await diagnose(id, 'I10', false);
    await diagnose(id, 'E66.9', false);

    const rows = await prisma.encounterDiagnosis.findMany({
      where: { encounterId: id },
      orderBy: { code: 'asc' },
    });
    expect(rows.map((row) => [row.code, row.isPrincipal])).toEqual([
      ['E11.9', true],
      ['E66.9', false],
      ['I10', false],
    ]);
  });

  it('refuses a second principal for the same encounter', async () => {
    const { id } = await encounter();
    await diagnose(id, 'J06.9', true);

    expect(await refused(diagnose(id, 'J03.9', true))).toMatch(
      /EncounterDiagnosis_one_principal_key|Unique constraint/,
    );
    // The principal of another encounter is not affected.
    const other = await encounter();
    await expect(diagnose(other.id, 'J03.9', true)).resolves.toBeDefined();
  });

  it('refuses the same code twice in one encounter, principal or not', async () => {
    const { id } = await encounter();
    await diagnose(id, 'I10', false);

    expect(await refused(diagnose(id, 'I10', false))).toMatch(
      /Unique constraint/,
    );
    expect(await refused(diagnose(id, 'I10', true))).toMatch(
      /Unique constraint/,
    );
  });

  it.each([
    '',
    'j06',
    'J6',
    'J06.',
    'J06.999',
    'JJ06',
    '06.9',
    'J06.9 ',
    'J06,9',
    ' J06',
    'J06\n',
    'J06\r',
    '\nJ06',
    'J06\nJ07',
    'x\nJ06',
    'J06.1.2',
    'Ñ06',
    'J٠٦',
  ])('refuses the code %p, which is not a CIE-10 shape', async (code) => {
    const { id } = await encounter();

    expect(await refused(diagnose(id, code, false))).toMatch(
      /EncounterDiagnosis_code_check|check constraint/i,
    );
  });

  it.each(['J00', 'J06.9', 'E11.9', 'Z00.1', 'K30', 'A09', 'R10.4', 'M54.5'])(
    'accepts the code %p',
    async (code) => {
      const { id } = await encounter();

      await expect(diagnose(id, code, false)).resolves.toBeDefined();
    },
  );

  it('refuses a diagnosis of an encounter that does not exist', async () => {
    expect(await refused(diagnose(randomUUID(), 'I10', false))).toMatch(
      /Foreign key|EncounterDiagnosis_encounterId_fkey/,
    );
  });

  it('removes the diagnoses with their encounter', async () => {
    const { id } = await encounter();
    await diagnose(id, 'I10', true);

    await prisma.encounter.delete({ where: { id } });

    expect(
      await prisma.encounterDiagnosis.count({ where: { encounterId: id } }),
    ).toBe(0);
  });
});
