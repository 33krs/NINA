import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../prisma/prisma.service';
import { PatientsService } from './patients.service';

// Opt-in like patient-rut.db.spec.ts: a private loopback database that already
// ran `prisma migrate deploy`. The real service and the real schema decide, so
// the identification CHECKs, the mother foreign key and the document index are
// exercised.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('patient identification against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const created: string[] = [];
  let prisma: PrismaService;
  let service: PatientsService;
  let motherId: string;
  let realId: string;

  const names = (name: string) => ({
    firstName: name,
    lastName: `Id-${run}`,
    dateOfBirth: '2026-12-01',
    sex: 'FEMALE' as const,
    healthInsurance: 'NONE' as const,
  });
  const keep = <T extends { id: string }>(patient: T) => {
    created.push(patient.id);
    return patient;
  };

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    service = new PatientsService(prisma);
    motherId = keep(
      await service.create({ ...names('Mother'), rut: `id-${run}-m` }),
    ).id;
    realId = keep(
      await prisma.patient.create({
        data: {
          rut: `id-${run}-r`,
          firstName: 'Real',
          lastName: `Id-${run}`,
          dateOfBirth: new Date('1990-01-01'),
          isSimulated: false,
        },
      }),
    ).id;
  });

  afterAll(async () => {
    if (!prisma) return;
    // Children first: the mother foreign key restricts deleting a mother.
    await prisma.patient.deleteMany({
      where: { id: { in: created }, motherId: { not: null } },
    });
    await prisma.patient.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
  });

  it('stores a newborn without RUN linked to the mother, and a foreigner by document', async () => {
    const newborn = keep(
      await service.create({
        ...names('Newborn'),
        identificationType: 'NEWBORN_NO_RUN',
        motherId,
      }),
    );
    const foreigner = keep(
      await service.create({
        ...names('Foreigner'),
        identificationType: 'FOREIGN_NO_RUN',
        foreignDocumentNumber: ` P-${run} `,
        foreignDocumentCountry: 'PE',
      }),
    );

    expect(newborn).toMatchObject({
      identificationType: 'NEWBORN_NO_RUN',
      rut: null,
      motherId,
      sex: 'FEMALE',
    });
    expect(foreigner).toMatchObject({
      identificationType: 'FOREIGN_NO_RUN',
      rut: null,
      foreignDocumentNumber: `P-${run}`,
      foreignDocumentCountry: 'PE',
    });
  });

  it('answers a repeated foreign document with 409', async () => {
    const input = {
      ...names('Twice'),
      identificationType: 'FOREIGN_NO_RUN' as const,
      foreignDocumentNumber: `T-${run}`,
      foreignDocumentCountry: 'AR',
    };
    keep(await service.create(input));

    await expect(service.create(input)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('refuses a real mother before writing', async () => {
    await expect(
      service.create({
        ...names('Orphan'),
        identificationType: 'NEWBORN_NO_RUN',
        motherId: realId,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('assigning a RUT makes a newborn a RUN patient and drops the mother link', async () => {
    const newborn = keep(
      await service.create({
        ...names('Grows'),
        identificationType: 'NEWBORN_NO_RUN',
        motherId,
      }),
    );

    await expect(
      service.update(newborn.id, { rut: `id-${run}-g` }),
    ).resolves.toMatchObject({
      identificationType: 'RUN',
      rut: `id-${run}-g`,
      motherId: null,
    });
  });

  it('a refused RUT assignment leaves the newborn untouched', async () => {
    const newborn = keep(
      await service.create({
        ...names('Waits'),
        identificationType: 'NEWBORN_NO_RUN',
        motherId,
      }),
    );

    // The mother's RUT is taken.
    await expect(
      service.update(newborn.id, { rut: `id-${run}-m` }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      prisma.patient.findUniqueOrThrow({ where: { id: newborn.id } }),
    ).resolves.toMatchObject({
      identificationType: 'NEWBORN_NO_RUN',
      rut: null,
      motherId,
    });
  });

  it('a document freed by a RUT assignment can be registered again', async () => {
    const document = {
      identificationType: 'FOREIGN_NO_RUN' as const,
      foreignDocumentNumber: `F-${run}`,
      foreignDocumentCountry: 'BO',
    };
    const first = keep(
      await service.create({ ...names('First'), ...document }),
    );
    await service.update(first.id, { rut: `id-${run}-f` });

    await expect(
      service.create({ ...names('Second'), ...document }).then(keep),
    ).resolves.toMatchObject(document);
  });

  it('the database refuses an identifier that does not match the type', async () => {
    const base = {
      firstName: 'Raw',
      lastName: `Id-${run}`,
      dateOfBirth: new Date('2026-12-01'),
      isSimulated: true,
    };
    for (const data of [
      { ...base, identificationType: 'RUN' as const },
      { ...base, identificationType: 'NEWBORN_NO_RUN' as const },
      {
        ...base,
        identificationType: 'NEWBORN_NO_RUN' as const,
        motherId,
        rut: `id-${run}-x`,
      },
      {
        ...base,
        identificationType: 'FOREIGN_NO_RUN' as const,
        foreignDocumentNumber: `R-${run}`,
      },
      {
        ...base,
        identificationType: 'FOREIGN_NO_RUN' as const,
        foreignDocumentNumber: `R-${run}`,
        foreignDocumentCountry: 'pe',
      },
      {
        ...base,
        identificationType: 'FOREIGN_NO_RUN' as const,
        foreignDocumentNumber: ` R-${run}`,
        foreignDocumentCountry: 'PE',
      },
    ])
      await expect(prisma.patient.create({ data })).rejects.toThrow(
        /check|constraint/i,
      );
  });

  it('the database keeps a simulated newborn with a simulated mother only', async () => {
    await expect(
      prisma.patient.create({
        data: {
          identificationType: 'NEWBORN_NO_RUN',
          motherId: realId,
          firstName: 'Mixed',
          lastName: `Id-${run}`,
          dateOfBirth: new Date('2026-12-01'),
          isSimulated: true,
        },
      }),
    ).rejects.toThrow(/foreign key|constraint/i);
  });
});
