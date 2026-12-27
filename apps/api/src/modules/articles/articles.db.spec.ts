/* global __dirname */
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import {
  professionalIdOf,
  seedProfessional,
} from '../../testing/professional.fixture';
import { oneItemDispatches } from '../../testing/one-item-dispatch.fixture';
import { PrescriptionsService } from '../prescriptions/prescriptions.service';
import { ArticlesService } from './articles.service';

// Opt-in like warehouses.db.spec.ts: a private loopback database that already
// ran `prisma migrate deploy`.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('the article catalog against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const patientId = randomUUID();
  const actorId = randomUUID();
  let encounterId: string;
  let n = 0;
  let prisma: PrismaService;
  let articles: ArticlesService;
  let prescriptions: PrescriptionsService;
  let dispatches: ReturnType<typeof oneItemDispatches>;

  const refusal = (status: number, code: string) => ({
    status,
    response: { code },
  });
  const code = () => `ART-${run}-${(n += 1)}`.toUpperCase();
  const medicationData = (name = 'Paracetamol 500 mg') => ({
    code: code(),
    name,
    kind: 'MEDICATION' as const,
    activePrinciple: 'Paracetamol',
  });
  /** An article of its own with the stock given in the default warehouse. */
  const stocked = async (
    state: { kind?: 'MEDICATION' | 'SUPPLY'; isActive?: boolean },
    stock = 10,
  ) =>
    (
      await prisma.medication.create({
        data: {
          code: code(),
          name: `Stocked ${n}`,
          activePrinciple: 'Test',
          ...state,
          batches: {
            create: {
              lotNumber: `L-${run}-${n}`,
              expirationDate: new Date('2040-01-01'),
              stock,
            },
          },
        },
      })
    ).id;
  const prescribe = (medicationId: string, quantity: number) =>
    prescriptions.prescribe(
      patientId,
      { encounterId, items: [{ medicationId, quantity }] },
      actorId,
    );
  const messageOf = (error: unknown) =>
    (error as { response: { message: string[] } }).response.message.join(' ');

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await seedProfessional(prisma, `ar-${run}`);
    await prisma.$connect();
    articles = new ArticlesService(prisma);
    prescriptions = new PrescriptionsService(prisma);
    dispatches = oneItemDispatches(prisma);
    await prisma.user.create({
      data: {
        id: actorId,
        username: `ar${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    await prisma.patient.create({
      data: {
        id: patientId,
        rut: `ar-${run}`,
        firstName: 'Article',
        lastName: 'Patient',
        dateOfBirth: new Date('1990-01-01'),
        isSimulated: true,
      },
    });
    encounterId = (
      await prisma.encounter.create({
        data: {
          patientId,
          professionalId: professionalIdOf(`ar-${run}`),
          date: new Date('2035-03-01T10:00:00Z'),
          status: 'IN_PROGRESS',
        },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  describe('what a row written without the new columns is', () => {
    it('is an active medication', async () => {
      const created = await prisma.medication.create({
        data: { code: code(), name: 'Legacy', activePrinciple: 'Legacy' },
      });

      expect(created).toMatchObject({ kind: 'MEDICATION', isActive: true });
    });

    it('is an active medication when SQL names neither new column', async () => {
      const id = randomUUID();
      await prisma.$executeRaw`INSERT INTO "Medication" ("id","code","name","activePrinciple")
        VALUES (${id}, ${code()}, 'Legacy SQL', 'Legacy')`;

      expect(
        await prisma.medication.findUniqueOrThrow({ where: { id } }),
      ).toMatchObject({ kind: 'MEDICATION', isActive: true });
    });

    it('cannot be a medication without an active principle, whoever writes it', async () => {
      await expect(
        prisma.$executeRaw`INSERT INTO "Medication" ("id","code","name","kind")
          VALUES (${randomUUID()}, ${code()}, 'No principle', 'MEDICATION')`,
      ).rejects.toThrow();
      await expect(
        prisma.$executeRaw`INSERT INTO "Medication" ("id","code","name","kind")
          VALUES (${randomUUID()}, ${code()}, 'Gauze', 'SUPPLY')`,
      ).resolves.toBe(1);
    });
  });

  describe('managing articles', () => {
    it('creates a medication and a supply and lists them by name', async () => {
      const medication = await articles.create(medicationData('Zeta drug'));
      const supply = await articles.create({
        code: code(),
        name: 'Alpha gauze',
        kind: 'SUPPLY',
      });

      expect(medication).toMatchObject({
        name: 'Zeta drug',
        kind: 'MEDICATION',
        activePrinciple: 'Paracetamol',
        isActive: true,
      });
      expect(supply).toMatchObject({
        kind: 'SUPPLY',
        activePrinciple: null,
        isActive: true,
      });
      const listed = await articles.list();
      expect(listed.map(({ id }) => id)).toEqual(
        expect.arrayContaining([medication.id, supply.id]),
      );
      const names = listed.map(({ name }) => name);
      expect(names).toEqual(
        [...names].sort((a, b) => a.localeCompare(b, 'es')),
      );
    });

    it('lists inactive articles too', async () => {
      const created = await articles.create(medicationData());
      await articles.update(created.id, { isActive: false });

      expect(
        (await articles.list()).find(({ id }) => id === created.id),
      ).toMatchObject({ isActive: false });
    });

    it('refuses a code that is taken and an id that is not there', async () => {
      const created = await articles.create(medicationData());

      await expect(
        articles.create({ ...medicationData(), code: created.code }),
      ).rejects.toMatchObject(refusal(409, 'ARTICLE_CODE_TAKEN'));
      await expect(
        articles.update(randomUUID(), { name: 'Nobody' }),
      ).rejects.toMatchObject(refusal(404, 'ARTICLE_NOT_FOUND'));
    });

    it('renames, changes the principle and deactivates and reactivates', async () => {
      const created = await articles.create(medicationData());

      expect(
        await articles.update(created.id, {
          name: 'Renamed',
          activePrinciple: 'Other',
        }),
      ).toMatchObject({
        id: created.id,
        code: created.code,
        name: 'Renamed',
        activePrinciple: 'Other',
        kind: 'MEDICATION',
        isActive: true,
      });
      expect(
        await articles.update(created.id, { isActive: false }),
      ).toMatchObject({ isActive: false, name: 'Renamed' });
      expect(
        await articles.update(created.id, { isActive: true }),
      ).toMatchObject({ isActive: true });
    });

    it('turns a supply into a medication only with an active principle', async () => {
      const supply = await articles.create({
        code: code(),
        name: 'Syringe',
        kind: 'SUPPLY',
      });

      await expect(
        articles.update(supply.id, { kind: 'MEDICATION' }),
      ).rejects.toMatchObject({ status: 400 });
      expect(
        (
          await prisma.medication.findUniqueOrThrow({
            where: { id: supply.id },
          })
        ).kind,
      ).toBe('SUPPLY');
      expect(
        await articles.update(supply.id, {
          kind: 'MEDICATION',
          activePrinciple: 'Saline',
        }),
      ).toMatchObject({ kind: 'MEDICATION', activePrinciple: 'Saline' });
    });

    it('turns a medication into a supply and keeps its principle', async () => {
      const created = await articles.create(medicationData());

      expect(
        await articles.update(created.id, { kind: 'SUPPLY' }),
      ).toMatchObject({ kind: 'SUPPLY', activePrinciple: 'Paracetamol' });
    });

    it('lists articles with the same name by code', async () => {
      const name = `Same name ${run}`;
      const second = await articles.create({
        ...medicationData(name),
        code: `B-${run}`.toUpperCase(),
      });
      const first = await articles.create({
        ...medicationData(name),
        code: `A-${run}`.toUpperCase(),
      });

      const listed = (await articles.list()).filter((row) => row.name === name);

      expect(listed.map(({ id }) => id)).toEqual([first.id, second.id]);
    });

    it('keeps two strengths of one medication apart, the lowest first', async () => {
      const name = `Strengths ${run}`;
      const strong = await articles.create({
        ...medicationData(name),
        strength: '100 mg',
        form: 'comprimidos',
      });
      const mild = await articles.create({
        ...medicationData(name),
        strength: '50 mg',
      });

      expect(
        (await articles.list())
          .filter((row) => row.name === name)
          .map(({ id, strength, form }) => [id, strength, form]),
      ).toEqual([
        [mild.id, '50 mg', null],
        [strong.id, '100 mg', 'comprimidos'],
      ]);
      const offered = (await prescriptions.catalog()).filter(
        (row) => row.name === name,
      );
      expect(offered.map(({ strength }) => strength)).toEqual([
        '50 mg',
        '100 mg',
      ]);
      expect(await articles.update(strong.id, { form: null })).toMatchObject({
        name,
        strength: '100 mg',
        form: null,
      });
    });

    // Runs the migration on a minimal table of the previous version.
    it('splits only the names that clearly carry a strength', async () => {
      const sql = readFileSync(
        path.join(
          __dirname,
          '../../../prisma/migrations/20261231230000_medication_strength/migration.sql',
        ),
        'utf8',
      );
      const cases: [string, string, string | null, string | null, string?][] = [
        [
          'Paracetamol 500 mg comprimidos',
          'Paracetamol',
          '500 mg',
          'comprimidos',
        ],
        ['Losartán 50 mg', 'Losartán', '50 mg', null],
        [
          'Salbutamol 100 mcg/dosis inhalador',
          'Salbutamol',
          '100 mcg/dosis',
          'inhalador',
        ],
        [
          'Amoxicilina 250 mg/5 ml suspensión oral',
          'Amoxicilina',
          '250 mg/5 ml',
          'suspensión oral',
        ],
        ['Ácido fólico 0,4 mg', 'Ácido fólico', '0,4 mg', null],
        // Left whole: not all of the name is understood.
        ['Paracetamol', 'Paracetamol', null, null],
        [
          'Paracetamol 500 mg (práctica)',
          'Paracetamol 500 mg (práctica)',
          null,
          null,
        ],
        [
          'Losartán 50 mg / Hidroclorotiazida 12,5 mg',
          'Losartán 50 mg / Hidroclorotiazida 12,5 mg',
          null,
          null,
        ],
        [
          'Amoxicilina 500 mg + 125 mg comprimidos',
          'Amoxicilina 500 mg + 125 mg comprimidos',
          null,
          null,
        ],
        ['Vitamina B12 1 mg', 'Vitamina B12 1 mg', null, null],
        ['Paracetamol  500 mg', 'Paracetamol  500 mg', null, null],
        ['Alcohol 70 % gel', 'Alcohol 70 % gel', null, null, 'SUPPLY'],
      ];
      const schema = `strength_${run}`;
      const rows = await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
        await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
        await tx.$executeRawUnsafe(
          'CREATE TABLE "Medication" ("id" INTEGER, "name" TEXT NOT NULL, "kind" TEXT NOT NULL)',
        );
        for (const [index, [whole, , , , kind]] of cases.entries())
          await tx.$executeRawUnsafe(
            'INSERT INTO "Medication" VALUES ($1, $2, $3)',
            index,
            whole,
            kind ?? 'MEDICATION',
          );
        const split = sql.indexOf('DO $$');
        await tx.$executeRawUnsafe(sql.slice(0, split));
        await tx.$executeRawUnsafe(sql.slice(split));
        const found = await tx.$queryRawUnsafe<
          { name: string; strength: string | null; form: string | null }[]
        >('SELECT "name", "strength", "form" FROM "Medication" ORDER BY "id"');
        await tx.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
        return found;
      });

      expect(rows.map((row) => [row.name, row.strength, row.form])).toEqual(
        cases.map(([, name, strength, form]) => [name, strength, form]),
      );
    });

    it('still renames and deactivates a medication stored without a readable principle', async () => {
      // Only SQL can store one: the API never wrote this table before.
      const id = randomUUID();
      await prisma.$executeRaw`INSERT INTO "Medication" ("id","code","name","activePrinciple")
        VALUES (${id}, ${code()}, 'Old row', '')`;

      expect(await articles.update(id, { name: 'Renamed' })).toMatchObject({
        name: 'Renamed',
      });
      expect(await articles.update(id, { isActive: false })).toMatchObject({
        isActive: false,
      });
    });

    it('refuses an update that says nothing', async () => {
      const created = await articles.create(medicationData());

      await expect(articles.update(created.id, {})).rejects.toMatchObject({
        status: 400,
      });
    });
  });

  describe('stock levels', () => {
    const levelsOf = (id: string) =>
      prisma.medication.findUniqueOrThrow({
        where: { id },
        select: { minimumStock: true, criticalStock: true },
      });
    const levelled = () =>
      articles.create({
        ...medicationData(),
        minimumStock: 20,
        criticalStock: 5,
      });

    it('are optional, stored and listed', async () => {
      const without = await articles.create(medicationData());
      const both = await levelled();

      expect(without).toMatchObject({
        minimumStock: null,
        criticalStock: null,
      });
      expect(both).toMatchObject({ minimumStock: 20, criticalStock: 5 });
      expect(
        (await articles.list()).find(({ id }) => id === both.id),
      ).toMatchObject({ minimumStock: 20, criticalStock: 5 });
    });

    it('are changed and removed one at a time, leaving the rest', async () => {
      const { id } = await levelled();

      for (const [changes, minimumStock, criticalStock] of [
        [{ criticalStock: 20 }, 20, 20],
        [{ name: 'Renamed' }, 20, 20],
        [{ minimumStock: null }, null, 20],
        [{ criticalStock: null }, null, null],
        [{ minimumStock: 0 }, 0, null],
        // Both at once: the minimum removed no longer bounds the critical one.
        [{ minimumStock: null, criticalStock: 30 }, null, 30],
      ] as const)
        expect(await articles.update(id, changes)).toMatchObject({
          minimumStock,
          criticalStock,
        });
    });

    it.each([
      ['both at once', { minimumStock: 5, criticalStock: 6 }],
      ['the critical alone', { criticalStock: 21 }],
      ['the minimum alone', { minimumStock: 4 }],
    ])(
      'refuses to leave the critical stock above the minimum: %s',
      async (_label, changes) => {
        const { id } = await levelled();

        await expect(articles.update(id, changes)).rejects.toMatchObject({
          status: 400,
        });
        expect(await levelsOf(id)).toEqual({
          minimumStock: 20,
          criticalStock: 5,
        });
      },
    );

    it('refuses a new article with a critical stock above its minimum', async () => {
      const data = medicationData();

      await expect(
        articles.create({ ...data, minimumStock: 1, criticalStock: 2 }),
      ).rejects.toMatchObject({ status: 400 });
      expect(
        await prisma.medication.findUnique({ where: { code: data.code } }),
      ).toBeNull();
    });

    it('refuses one of two changes that only fit alone', async () => {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const { id } = await articles.create({
          ...medicationData(),
          minimumStock: 20,
        });

        const results = await Promise.allSettled([
          articles.update(id, { criticalStock: 10 }),
          articles.update(id, { minimumStock: 5 }),
        ]);

        const refused = results.flatMap((result) =>
          result.status === 'rejected' ? [result.reason as unknown] : [],
        );
        expect(refused).toHaveLength(1);
        expect(refused[0]).toMatchObject({ status: 400 });
      }
    });

    it.each([
      ['a negative minimum', -1, null],
      ['a negative critical stock', null, -1],
      ['a critical stock above the minimum', 1, 2],
    ])('cannot be written by SQL with %s', async (_label, min, critical) => {
      const { id } = await articles.create(medicationData());

      await expect(
        prisma.$executeRaw`UPDATE "Medication"
          SET "minimumStock" = ${min}::int, "criticalStock" = ${critical}::int
          WHERE "id" = ${id}`,
      ).rejects.toThrow(
        /Medication_(minimumStock|criticalStock|stockLevels)_check/,
      );
    });
  });

  describe('what is prescribed', () => {
    it('lists only active medications in the prescribing catalog and the depleted list', async () => {
      const prescribable = await articles.create(medicationData());
      const retired = await articles.create(medicationData());
      await articles.update(retired.id, { isActive: false });
      const supply = await articles.create({
        code: code(),
        name: 'Gauze',
        kind: 'SUPPLY',
      });

      const catalog = (await prescriptions.catalog()).map(({ id }) => id);
      const depleted = (await prescriptions.depleted()).map(({ id }) => id);

      expect(catalog).toContain(prescribable.id);
      expect(depleted).toContain(prescribable.id);
      for (const hidden of [retired.id, supply.id]) {
        expect(catalog).not.toContain(hidden);
        expect(depleted).not.toContain(hidden);
      }
    });

    it.each([
      ['a deactivated medication', { isActive: false }],
      ['a supply', { kind: 'SUPPLY' as const }],
    ])('refuses to prescribe %s, even with stock', async (_label, state) => {
      const id = await stocked(state);

      await expect(prescribe(id, 1)).rejects.toMatchObject({ status: 400 });
      expect(
        await prisma.prescriptionItem.count({ where: { medicationId: id } }),
      ).toBe(0);
    });

    it('says why, and still says an unknown id does not exist', async () => {
      const id = await stocked({ isActive: false });
      const text = await prescribe(id, 1).catch(messageOf);
      const unknown = await prescribe(randomUUID(), 1).catch(messageOf);

      expect(text).toContain('cannot be prescribed');
      expect(unknown).toContain('does not exist');
    });

    it('prescribes an active medication again once it is reactivated', async () => {
      const id = await stocked({ isActive: false });
      await expect(prescribe(id, 1)).rejects.toMatchObject({ status: 400 });

      await articles.update(id, { isActive: true });

      expect(await prescribe(id, 1)).toMatchObject({ status: 'ISSUED' });
    });

    it('keeps issued prescriptions working after their article is deactivated', async () => {
      const id = await stocked({}, 10);
      const toDeliver = await prescribe(id, 4);
      const toCancel = await prescribe(id, 3);

      await articles.update(id, { isActive: false });

      await dispatches.deliver({
        prescriptionId: toDeliver.id,
        itemId: toDeliver.items[0].id,
        quantity: 4,
      });
      await prescriptions.cancel(patientId, toCancel.id, actorId);
      expect(
        (
          await prisma.batch.aggregate({
            where: { medicationId: id },
            _sum: { stock: true },
          })
        )._sum.stock,
      ).toBe(6);
      expect(
        (
          await prisma.prescription.findUniqueOrThrow({
            where: { id: toCancel.id },
          })
        ).status,
      ).toBe('CANCELLED');
    });
  });
});
