import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import {
  professionalIdOf,
  seedAccount,
  seedProfessional,
} from '../../testing/professional.fixture';
import { ArticlesService } from '../articles/articles.service';
import { PrescriptionsService } from './prescriptions.service';

// Opt-in like prescriptions.db.spec.ts: a private loopback database that already
// ran `prisma migrate deploy`.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('article marks and the renal alert against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const patientId = randomUUID();
  let actorId: string;
  let encounterId: string;
  let prisma: PrismaService;
  let articles: ArticlesService;
  let prescriptions: PrescriptionsService;
  let count = 0;

  const UNMARKED = {
    renalPrecaution: false,
    sentinel: false,
    controlled: false,
  };

  /** An article of its own for each case, with stock to prescribe from. */
  const article = async (marks: Partial<typeof UNMARKED> = {}) => {
    count += 1;
    const created = await articles.create({
      code: `RN-${run}-${count}`.toUpperCase(),
      name: `Renal ${count}`,
      kind: 'MEDICATION',
      activePrinciple: 'Test',
      ...marks,
    });
    await prisma.batch.create({
      data: {
        medicationId: created.id,
        lotNumber: `RN-${run}-${count}`,
        expirationDate: new Date('2040-01-01'),
        stock: 100,
      },
    });
    return created;
  };
  const prescribe = (
    medicationId: string,
    extra: { renalImpairment?: boolean } = {},
  ) =>
    prescriptions.prescribe(
      patientId,
      { encounterId, ...extra, items: [{ medicationId, quantity: 1 }] },
      actorId,
    );

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    await seedProfessional(prisma, `rn-${run}`);
    actorId = await seedAccount(prisma, `rn-${run}`);
    articles = new ArticlesService(prisma);
    prescriptions = new PrescriptionsService(prisma);
    await prisma.patient.create({
      data: {
        id: patientId,
        rut: `rn-${run}`,
        firstName: 'Renal',
        lastName: 'Alert',
        dateOfBirth: new Date('1990-01-01'),
        isSimulated: true,
      },
    });
    encounterId = (
      await prisma.encounter.create({
        data: {
          patientId,
          professionalId: professionalIdOf(`rn-${run}`),
          date: new Date('2035-05-01T10:00:00Z'),
          status: 'IN_PROGRESS',
        },
      })
    ).id;
  });

  // Every run uses its own ids in a disposable database.
  afterAll(() => prisma?.$disconnect());

  it('starts every article unmarked', async () => {
    expect(await article()).toMatchObject(UNMARKED);
  });

  it('marks an article when created and changes one mark at a time', async () => {
    const created = await article({ renalPrecaution: true, controlled: true });
    expect(created).toMatchObject({
      renalPrecaution: true,
      sentinel: false,
      controlled: true,
    });

    await articles.update(created.id, { sentinel: true });
    await articles.update(created.id, { controlled: false });

    expect(
      (await articles.list()).find(({ id }) => id === created.id),
    ).toMatchObject({
      renalPrecaution: true,
      sentinel: true,
      controlled: false,
    });
  });

  it('tells whoever prescribes which medications need the precaution', async () => {
    const marked = await article({ renalPrecaution: true });
    const plain = await article();
    const catalog = await prescriptions.catalog();
    expect(catalog.find(({ id }) => id === marked.id)).toMatchObject({
      renalPrecaution: true,
    });
    expect(catalog.find(({ id }) => id === plain.id)).toMatchObject({
      renalPrecaution: false,
    });
  });

  it('keeps that the patient has renal problems, and prescribes all the same', async () => {
    const marked = await article({ renalPrecaution: true });

    const warned = await prescribe(marked.id, { renalImpairment: true });

    expect(warned).toMatchObject({
      renalImpairment: true,
      items: [{ reservedQuantity: 1, medication: { renalPrecaution: true } }],
    });
    // Where pharmacy opens it to dispatch.
    await expect(prescriptions.get(warned.id)).resolves.toMatchObject({
      renalImpairment: true,
      items: [{ medication: { renalPrecaution: true } }],
    });
    expect(await prescribe(marked.id)).toMatchObject({
      renalImpairment: false,
    });
  });

  it('keeps it on one typed from paper', async () => {
    const { id } = await article();
    const paper = await prescriptions.registerFromPaper(
      patientId,
      {
        diagnosisCode: 'J00',
        origin: 'Hospital base',
        renalImpairment: true,
        items: [{ medicationId: id, quantity: 1 }],
      },
      actorId,
    );
    expect(paper.renalImpairment).toBe(true);
  });
});
