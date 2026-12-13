/* global __dirname */
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../prisma/prisma.service';
import { PATIENTS_PAGE_SIZE, PatientsService } from './patients.service';

// Opt-in like appointments.live.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`. The real service searches it directly,
// so the migration, the SQL and the paging are all exercised together.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('patient search against a real database', () => {
  const run = randomUUID().slice(0, 8);
  // Every name carries the run, so other rows in the database never match.
  const tag = `q${run.replace(/\d/g, 'x')}`;
  const ZETA_COUNT = 2 * PATIENTS_PAGE_SIZE + 5;
  let prisma: PrismaService;
  let service: PatientsService;

  const create = (
    key: string,
    firstName: string,
    lastName: string,
    isSimulated = true,
  ) =>
    prisma.patient.create({
      data: {
        rut: `srch-${run}-${key}`,
        firstName,
        lastName,
        dateOfBirth: new Date('1990-01-01T00:00:00Z'),
        isSimulated,
      },
    });
  const names = async (search: string) =>
    (await service.findAll({ search })).items.map(
      (patient) => `${patient.firstName} ${patient.lastName}`,
    );

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    service = new PatientsService(prisma);
    await create('a', 'José', `Muñoz${tag}`);
    await create('b', 'Jose', `Munoz${tag}`);
    await create('c', 'Ana', `Núñez${tag}`);
    await create('D', 'Bruno', `Peña${tag}`);
    await create('e', 'Ñandú', `Rojas${tag}`);
    await create('f', 'Carla', `Cien%${tag}`);
    await create('g', 'Diego', `Cienx${tag}`);
    await create('h', 'Eva', `Back\\slash${tag}`);
    await create('real', 'José', `Muñoz${tag}`, false);
    // Names that tie on both fields, so only the `id` tie-break orders them.
    for (let index = 0; index < ZETA_COUNT; index++) {
      await create(`z${index}`, `Zed${index % 3}`, `Zeta${tag}`);
    }
  });

  afterAll(async () => {
    await prisma.patient.deleteMany({
      where: { rut: { startsWith: `srch-${run}-` } },
    });
    await prisma.$disconnect();
  });

  it.each([`munoz${tag}`, `muñoz${tag}`, `MUNOZ${tag}`, `MUÑOZ${tag}`, `muño`])(
    'finds Muñoz and Munoz alike for "%s" and never a real patient',
    async (search) => {
      const found = (await names(search)).filter((name) => name.includes(tag));

      expect(found).toEqual([`Jose Munoz${tag}`, `José Muñoz${tag}`].sort());
    },
  );

  it('finds an accented first name from its plain spelling and back', async () => {
    expect(await names(`nandu`)).toEqual(
      expect.arrayContaining([`Ñandú Rojas${tag}`]),
    );
    expect(await names(`ñandú`)).toEqual(
      expect.arrayContaining([`Ñandú Rojas${tag}`]),
    );
    expect(await names(`pena${tag}`)).toEqual([`Bruno Peña${tag}`]);
    expect(await names(`NUNEZ${tag}`)).toEqual([`Ana Núñez${tag}`]);
  });

  it('requires every whitespace-separated term, accents ignored', async () => {
    expect(await names(`  jose   munoz${tag} `)).toEqual([
      `Jose Munoz${tag}`,
      `José Muñoz${tag}`,
    ]);
    expect(await names(`jose nunez${tag}`)).toEqual([]);
  });

  it('still matches the RUT', async () => {
    expect(await names(`srch-${run}-d`)).toEqual([`Bruno Peña${tag}`]);
    expect(await names(`SRCH-${run}-D`)).toEqual([`Bruno Peña${tag}`]);
  });

  it('reads a percent sign, an underscore and a backslash literally', async () => {
    expect(await names(`cien%${tag}`)).toEqual([`Carla Cien%${tag}`]);
    expect(await names(`cien_${tag}`)).toEqual([]);
    expect(await names(`back\\slash${tag}`)).toEqual([`Eva Back\\slash${tag}`]);
  });

  it('keeps a full-width percent sign, underscore and backslash literal after folding', async () => {
    // unaccent() maps these to the ASCII wildcard characters, so folding must
    // never feed a LIKE pattern: they only find the characters they fold to.
    const found = async (search: string) =>
      (await names(search)).filter((name) => name.includes(tag));

    expect(await found(`％${tag}`)).toEqual([`Carla Cien%${tag}`]);
    expect(await found(`＿${tag}`)).toEqual([]);
    expect(await found(`＼${tag}`)).toEqual([]);
    expect(await found('％')).toEqual([`Carla Cien%${tag}`]);
  });

  it('treats a term of only combining marks like a blank search', async () => {
    const blank = await service.findAll({});

    expect((await service.findAll({ search: '\u0301' })).meta.total).toBe(
      blank.meta.total,
    );
  });

  describe('the migration', () => {
    // The extension may already exist outside the search_path, and CREATE
    // EXTENSION IF NOT EXISTS would then skip it and report success.
    const migration = readFileSync(
      resolve(
        __dirname,
        '../../prisma/migrations/20261212200000_patient_search_unaccent/migration.sql',
      ),
      'utf8',
    );
    const check = migration.match(/DO \$\$[\s\S]*?\$\$;/)?.[0];

    it('has a check that unaccent folds accents', () => {
      expect(check).toBeDefined();
    });

    it('passes where unaccent is visible', async () => {
      await expect(prisma.$executeRawUnsafe(check!)).resolves.toBeDefined();
    });

    it('fails with a clear error where unaccent is not on the search_path', async () => {
      const run = prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SET LOCAL search_path = pg_catalog');
        await tx.$executeRawUnsafe(check!);
      });

      await expect(run).rejects.toThrow(
        /unaccent\(\) is not on the search_path/,
      );
    });
  });

  it('answers the same page, total and order as the plain search for plain text', async () => {
    const plain = (page: number) =>
      prisma.$transaction(
        [
          prisma.patient.findMany({
            where: {
              isSimulated: true,
              lastName: { contains: `zeta${tag}`, mode: 'insensitive' },
            },
            orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
            skip: (page - 1) * PATIENTS_PAGE_SIZE,
            take: PATIENTS_PAGE_SIZE,
          }),
          prisma.patient.count({
            where: {
              isSimulated: true,
              lastName: { contains: `zeta${tag}`, mode: 'insensitive' },
            },
          }),
        ],
        { isolationLevel: 'RepeatableRead' },
      );

    for (const page of [1, 2, 3, 4]) {
      const [expected, total] = await plain(page);
      const actual = await service.findAll({ search: `zeta${tag}`, page });

      expect(actual.items).toEqual(expected);
      expect(actual.meta).toEqual({
        total,
        page,
        pageSize: PATIENTS_PAGE_SIZE,
      });
    }
    expect((await service.findAll({ search: `zeta${tag}` })).meta.total).toBe(
      ZETA_COUNT,
    );
  });

  it('never loses a plain match: every Prisma result is also found', async () => {
    // Each term is paired with the run tag, so the result stays inside this
    // run's rows and inside three pages.
    const matching = (term: string) => ({
      OR: [
        { rut: { contains: term, mode: 'insensitive' as const } },
        { firstName: { contains: term, mode: 'insensitive' as const } },
        { lastName: { contains: term, mode: 'insensitive' as const } },
      ],
    });
    for (const term of ['zeta', 'jose', 'a', 'e', '-', 'ed1']) {
      const plain = await prisma.patient.findMany({
        where: { isSimulated: true, AND: [matching(term), matching(tag)] },
        select: { id: true },
      });
      const found = new Set<string>();
      for (const page of [1, 2, 3]) {
        const result = await service.findAll({
          search: `${term} ${tag}`,
          page,
        });
        for (const patient of result.items) found.add(patient.id);
      }

      expect(plain.length).toBeGreaterThan(0);
      for (const { id } of plain) expect(found.has(id)).toBe(true);
    }
  });
});
