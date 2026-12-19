import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import { PATIENTS_PAGE_SIZE, PatientsService } from './patients.service';
import { paginated } from '../common/paginated';

describe('PatientsService', () => {
  const patient = {
    id: 'patient-id',
    rut: '12.345.678-9',
    firstName: 'Ada',
    lastName: 'Lovelace',
    dateOfBirth: new Date('1990-01-01T00:00:00.000Z'),
    familyId: null,
    status: 'ACTIVE' as const,
    statusChangedAt: null,
    createdAt: new Date('2024-01-01T00:00:00.000Z'),
    updatedAt: new Date('2024-01-01T00:00:00.000Z'),
  };

  const prisma = {
    patient: {
      create: jest.fn<() => Promise<unknown>>(),
      findMany: jest.fn<() => Promise<unknown>>(),
      count: jest.fn<() => Promise<unknown>>(),
      findUnique: jest.fn<() => Promise<unknown>>(),
      update: jest.fn<() => Promise<unknown>>(),
      updateMany: jest.fn<() => Promise<unknown>>(),
      delete: jest.fn<() => Promise<unknown>>(),
    },
    family: {
      findUnique: jest.fn<() => Promise<unknown>>(),
    },
    $queryRaw: jest.fn<(query: Prisma.Sql) => Promise<unknown>>(),
    // Like the real client: the array form awaits its operations and the
    // interactive form runs the callback against the transaction client.
    $transaction: jest.fn<
      (
        work: Promise<unknown>[] | ((tx: unknown) => Promise<unknown>),
        options?: unknown,
      ) => Promise<unknown>
    >(async (work) => (Array.isArray(work) ? Promise.all(work) : work(prisma))),
  };

  let service: PatientsService;

  beforeEach(() => {
    jest.clearAllMocks();
    // The row lock a write transaction takes first: an active patient.
    prisma.$queryRaw.mockResolvedValue([{ status: 'ACTIVE' }]);
    service = new PatientsService(prisma as never);
  });

  it('creates a patient and converts the birth date for Prisma', async () => {
    prisma.patient.create.mockResolvedValue(patient);

    await expect(
      service.create({
        rut: patient.rut,
        firstName: patient.firstName,
        lastName: patient.lastName,
        dateOfBirth: '1990-01-01T00:00:00.000Z',
        sex: 'FEMALE' as const,
        healthInsurance: 'NONE' as const,
      }),
    ).resolves.toEqual(patient);
    expect(prisma.patient.create).toHaveBeenCalledWith({
      data: {
        identificationType: 'RUN',
        rut: patient.rut,
        firstName: patient.firstName,
        lastName: patient.lastName,
        sex: 'FEMALE',
        healthInsurance: 'NONE',
        dateOfBirth: new Date('1990-01-01T00:00:00.000Z'),
        isSimulated: true,
      },
    });
  });

  describe('family link', () => {
    const FAMILY_ID = '11111111-1111-4111-8111-111111111111';
    const newPatient = {
      rut: patient.rut,
      firstName: patient.firstName,
      lastName: patient.lastName,
      dateOfBirth: '1990-01-01T00:00:00.000Z',
      sex: 'FEMALE' as const,
      healthInsurance: 'NONE' as const,
    };

    it('links a new patient to a simulated family', async () => {
      prisma.family.findUnique.mockResolvedValue({ id: FAMILY_ID });
      prisma.patient.create.mockResolvedValue(patient);

      await service.create({ ...newPatient, familyId: FAMILY_ID });

      expect(prisma.family.findUnique).toHaveBeenCalledWith({
        where: { id: FAMILY_ID, isSimulated: true },
        select: { id: true },
      });
      expect(prisma.patient.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          familyId: FAMILY_ID,
          isSimulated: true,
        }),
      });
    });

    it('refuses a missing or real family on create and creates nothing', async () => {
      prisma.family.findUnique.mockResolvedValue(null);

      const attempt = service.create({ ...newPatient, familyId: FAMILY_ID });
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toMatchObject({
        response: {
          code: 'INVALID_FAMILY_REFERENCE',
          message: `Family with id ${FAMILY_ID} was not found`,
        },
      });
      expect(prisma.patient.create).not.toHaveBeenCalled();
    });

    it('does not look up a family when none is given', async () => {
      prisma.patient.create.mockResolvedValue(patient);
      prisma.patient.findUnique.mockResolvedValue(patient);
      prisma.patient.update.mockResolvedValue(patient);

      await service.create(newPatient);
      await service.update('patient-id', { firstName: 'Grace' });

      expect(prisma.family.findUnique).not.toHaveBeenCalled();
    });

    it('keeps an explicit null familyId as before, without a lookup', async () => {
      prisma.patient.create.mockResolvedValue(patient);
      prisma.patient.findUnique.mockResolvedValue(patient);
      prisma.patient.update.mockResolvedValue(patient);

      await service.create({ ...newPatient, familyId: null } as never);
      await service.update('patient-id', { familyId: null } as never);

      expect(prisma.family.findUnique).not.toHaveBeenCalled();
      expect(prisma.patient.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ familyId: null }),
      });
      expect(prisma.patient.update).toHaveBeenCalledWith({
        where: { id: 'patient-id', isSimulated: true },
        data: { familyId: null },
      });
    });

    it('links an existing patient to a simulated family', async () => {
      prisma.patient.findUnique.mockResolvedValue(patient);
      prisma.family.findUnique.mockResolvedValue({ id: FAMILY_ID });
      prisma.patient.update.mockResolvedValue(patient);

      await service.update('patient-id', { familyId: FAMILY_ID });

      expect(prisma.patient.update).toHaveBeenCalledWith({
        where: { id: 'patient-id', isSimulated: true },
        data: { familyId: FAMILY_ID },
      });
    });

    it('refuses a missing or real family on update and changes nothing', async () => {
      prisma.patient.findUnique.mockResolvedValue(patient);
      prisma.family.findUnique.mockResolvedValue(null);

      await expect(
        service.update('patient-id', { familyId: FAMILY_ID }),
      ).rejects.toMatchObject({
        response: { code: 'INVALID_FAMILY_REFERENCE' },
      });
      expect(prisma.patient.update).not.toHaveBeenCalled();
    });

    it('reports a missing patient before judging the family', async () => {
      prisma.patient.findUnique.mockResolvedValue(null);

      await expect(
        service.update('missing', { familyId: FAMILY_ID }),
      ).rejects.toMatchObject({ response: { code: 'PATIENT_NOT_FOUND' } });
      expect(prisma.family.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('list and search', () => {
    const ORDER = [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }];

    beforeEach(() => {
      prisma.patient.findMany.mockResolvedValue([patient]);
      prisma.patient.count.mockResolvedValue(45);
    });

    it('returns the first page of simulated patients in a stable order', async () => {
      const result = await service.findAll({});

      expect(result).toEqual(
        paginated([patient], {
          total: 45,
          page: 1,
          pageSize: PATIENTS_PAGE_SIZE,
        }),
      );
      expect(prisma.patient.findMany).toHaveBeenCalledWith({
        where: { isSimulated: true, status: 'ACTIVE' },
        orderBy: ORDER,
        skip: 0,
        take: PATIENTS_PAGE_SIZE,
      });
      expect(prisma.patient.count).toHaveBeenCalledWith({
        where: { isSimulated: true, status: 'ACTIVE' },
      });
    });

    it.each<['ACTIVE' | 'PASSIVE' | 'ALL', Record<string, unknown>]>([
      ['PASSIVE', { isSimulated: true, status: 'PASSIVE' }],
      ['ALL', { isSimulated: true }],
      ['ACTIVE', { isSimulated: true, status: 'ACTIVE' }],
    ])('lists by status %s', async (status, where) => {
      await service.findAll({ status });

      expect(prisma.patient.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where }),
      );
      expect(prisma.patient.count).toHaveBeenCalledWith({ where });
    });

    it('reads the page and its total in one repeatable-read transaction', async () => {
      await service.findAll({ page: 2 });

      // Two reads outside a snapshot could disagree after a concurrent write.
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.$transaction).toHaveBeenCalledWith(
        [expect.anything(), expect.anything()],
        { isolationLevel: 'RepeatableRead' },
      );
    });

    it('skips the earlier pages', async () => {
      const result = await service.findAll({ page: 3 });

      expect(result.meta).toEqual({
        total: 45,
        page: 3,
        pageSize: PATIENTS_PAGE_SIZE,
      });
      expect(prisma.patient.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 2 * PATIENTS_PAGE_SIZE,
          take: PATIENTS_PAGE_SIZE,
        }),
      );
    });

    describe('with search terms', () => {
      const other = { ...patient, id: 'patient-2' };
      // The raw queries answer by their text: the total and the page of ids.
      const answer = (ids: string[], total: number) =>
        prisma.$queryRaw.mockImplementation(async (query) =>
          query.sql.includes('count(*)')
            ? [{ total }]
            : ids.map((id) => ({ id })),
        );
      const rawQueries = () =>
        prisma.$queryRaw.mock.calls.map(([query]) => query);
      const pageQuery = () =>
        rawQueries().find((query) => !query.sql.includes('count(*)'))!;

      beforeEach(() => {
        prisma.$queryRaw.mockReset();
        answer([other.id, patient.id], 45);
        prisma.patient.findMany.mockResolvedValue([patient, other]);
      });

      it('resolves the ids, the total and the rows in one repeatable-read transaction', async () => {
        const result = await service.findAll({ search: 'ada' });

        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
          isolationLevel: 'RepeatableRead',
        });
        expect(prisma.patient.count).not.toHaveBeenCalled();
        expect(prisma.patient.findMany).toHaveBeenCalledWith({
          where: { id: { in: [other.id, patient.id] } },
        });
        // Prisma gives the rows in any order; the page keeps the SQL order.
        expect(result).toEqual(
          paginated([other, patient], {
            total: 45,
            page: 1,
            pageSize: PATIENTS_PAGE_SIZE,
          }),
        );
      });

      it('matches every term against the RUT or an unaccented name, ignoring case', async () => {
        await service.findAll({ search: '  muñoz   José ' });

        const { sql, values } = pageQuery();
        expect(sql.match(/unaccent\(/g)).toHaveLength(8);
        expect(sql.match(/strpos\(/g)).toHaveLength(6);
        expect(sql).toContain('"isSimulated"');
        // Per term: the RUT, then the first name and the last name.
        expect(values.slice(0, 6)).toEqual([
          'muñoz',
          'muñoz',
          'muñoz',
          'José',
          'José',
          'José',
        ]);
        // Between the two terms, before them (the simulated flag) and after
        // them (the status).
        expect(sql.match(/\bAND\b/g)).toHaveLength(3);
      });

      it('searches the active patients by default, and the others on request', async () => {
        await service.findAll({ search: 'ada' });
        const active = pageQuery();
        expect(active.sql).toContain('p."status" = ');
        expect(active.values).toContain('ACTIVE');

        prisma.$queryRaw.mockClear();
        await service.findAll({ search: 'ada', status: 'PASSIVE' });
        expect(pageQuery().values).toContain('PASSIVE');

        prisma.$queryRaw.mockClear();
        await service.findAll({ search: 'ada', status: 'ALL' });
        const all = pageQuery();
        expect(all.sql).not.toContain('"status"');
        expect(all.values).not.toContain('ACTIVE');
        // The total counts the same patients as the page.
        const total = rawQueries().find((query) =>
          query.sql.includes('count(*)'),
        )!;
        expect(total.sql).not.toContain('"status"');
      });

      it('orders like the plain list and pages with a limit and an offset', async () => {
        await service.findAll({ search: 'ada', page: 3 });

        const { sql, values } = pageQuery();
        expect(sql).toMatch(
          /ORDER BY p\."lastName" ASC, p\."firstName" ASC, p\."id" ASC/,
        );
        expect(values.slice(-2)).toEqual([
          PATIENTS_PAGE_SIZE,
          2 * PATIENTS_PAGE_SIZE,
        ]);
        const total = rawQueries().find((query) =>
          query.sql.includes('count(*)'),
        )!;
        expect(total.sql).not.toContain('LIMIT');
      });

      it('reads wildcard characters as plain text because it never builds a pattern', async () => {
        await service.findAll({ search: '50%_\\x' });

        const { sql, values } = pageQuery();
        // `unaccent` turns a full-width percent sign into a real one, so a LIKE
        // pattern built from folded text would turn into a wildcard.
        expect(sql).not.toMatch(/LIKE/i);
        expect(values.slice(0, 3)).toEqual(['50%_\\x', '50%_\\x', '50%_\\x']);
      });

      it('never puts the search text in the SQL, only in parameters', async () => {
        await service.findAll({ search: `'; DROP TABLE "Patient"; --` });

        for (const { sql } of rawQueries()) {
          expect(sql).not.toMatch(/DROP|--/);
        }
      });

      it('answers an empty page with the total and reads no rows', async () => {
        answer([], 45);

        const result = await service.findAll({ search: 'ada', page: 9 });

        expect(result).toEqual(
          paginated([], { total: 45, page: 9, pageSize: PATIENTS_PAGE_SIZE }),
        );
        expect(prisma.patient.findMany).not.toHaveBeenCalled();
      });
    });

    it('ignores a blank search and never drops the simulated filter', async () => {
      await service.findAll({ search: '   ' });

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(prisma.patient.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { isSimulated: true, status: 'ACTIVE' },
        }),
      );
    });
  });

  it('returns a not-found error for an unknown id', async () => {
    prisma.patient.findUnique.mockResolvedValue(null);

    await expect(service.findOne('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.findOne('missing')).rejects.toMatchObject({
      response: { code: 'PATIENT_NOT_FOUND' },
    });
  });

  describe('repeated RUT', () => {
    const input = {
      rut: '12.345.678-9',
      firstName: 'Ada',
      lastName: 'Lovelace',
      dateOfBirth: '1990-01-01',
      sex: 'FEMALE' as const,
      healthInsurance: 'NONE' as const,
    };
    const violation = (target: unknown, modelName?: string) =>
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
        meta: { ...(modelName ? { modelName } : {}), target },
      });
    const taken = {
      response: {
        code: 'PATIENT_RUT_TAKEN',
        message: 'A patient with that RUT already exists',
      },
    };

    it.each([
      ['the fields', ['rut']],
      ['the index name', 'Patient_rut_key'],
    ])(
      'answers 409 on create when the database names %s',
      async (_, target) => {
        prisma.patient.create.mockRejectedValue(violation(target, 'Patient'));

        const failure = service.create(input);

        await expect(failure).rejects.toBeInstanceOf(ConflictException);
        await expect(failure).rejects.toMatchObject(taken);
      },
    );

    it('answers 409 on update when the new RUT is held by another patient', async () => {
      prisma.patient.findUnique.mockResolvedValue(patient);
      prisma.patient.update.mockRejectedValue(violation(['rut']));

      const failure = service.update('patient-id', { rut: input.rut });

      await expect(failure).rejects.toBeInstanceOf(ConflictException);
      await expect(failure).rejects.toMatchObject(taken);
    });

    it.each([
      ['another field', ['id']],
      ['another index name', 'Patient_pkey'],
      ['a composite key', ['id', 'isSimulated']],
      ['no target', undefined],
    ])('rethrows a unique violation on %s unchanged', async (_, target) => {
      const error = violation(target);
      prisma.patient.create.mockRejectedValue(error);

      await expect(service.create(input)).rejects.toBe(error);
    });

    it('rethrows a unique violation of another model unchanged', async () => {
      const error = violation(['rut'], 'Family');
      prisma.patient.create.mockRejectedValue(error);

      await expect(service.create(input)).rejects.toBe(error);
    });

    it.each([
      [
        'another Prisma error',
        () =>
          new Prisma.PrismaClientKnownRequestError('Missing', {
            code: 'P2025',
            clientVersion: 'test',
          }),
      ],
      ['a plain error', () => new Error('connection lost')],
    ])('rethrows %s unchanged, on create and on update', async (_, make) => {
      const error = make();
      prisma.patient.findUnique.mockResolvedValue(patient);
      prisma.patient.create.mockRejectedValue(error);
      prisma.patient.update.mockRejectedValue(error);

      await expect(service.create(input)).rejects.toBe(error);
      await expect(
        service.update('patient-id', { firstName: 'Augusta' }),
      ).rejects.toBe(error);
    });
  });

  describe('family on the patient read', () => {
    const family = {
      id: 'family-id',
      code: 'FAM-001',
      address: 'Calle Falsa 123',
      socialRiskLevel: 2,
    };

    it('reads a simulated patient with the four public fields of its family', async () => {
      prisma.patient.findUnique.mockResolvedValue({ ...patient, family });

      await expect(service.findOne('patient-id')).resolves.toEqual({
        ...patient,
        family,
      });
      expect(prisma.patient.findUnique).toHaveBeenCalledWith({
        where: { id: 'patient-id', isSimulated: true },
        include: {
          family: {
            select: {
              id: true,
              code: true,
              address: true,
              socialRiskLevel: true,
            },
          },
        },
      });
    });

    it('answers a null family for a patient without one', async () => {
      prisma.patient.findUnique.mockResolvedValue({ ...patient, family: null });

      await expect(service.findOne('patient-id')).resolves.toMatchObject({
        family: null,
      });
    });

    it('keeps the existence check of update and delete free of the family', async () => {
      prisma.patient.findUnique.mockResolvedValue(patient);
      prisma.patient.update.mockResolvedValue(patient);
      prisma.patient.delete.mockResolvedValue(patient);

      await service.update('patient-id', { firstName: 'Augusta' });
      await service.remove('patient-id');

      expect(prisma.patient.findUnique).toHaveBeenCalledTimes(2);
      for (const [query] of prisma.patient.findUnique.mock.calls)
        expect(query).toEqual({
          where: { id: 'patient-id', isSimulated: true },
        });
    });
  });

  it('treats a real patient as not found for every by-id operation', async () => {
    // A real patient never matches the simulated-only lookup, so Prisma returns null.
    prisma.patient.findUnique.mockResolvedValue(null);

    for (const operation of [
      () => service.findOne('real-patient-id'),
      () => service.update('real-patient-id', { firstName: 'Augusta' }),
      () => service.remove('real-patient-id'),
    ]) {
      await expect(operation()).rejects.toBeInstanceOf(NotFoundException);
    }
    expect(prisma.patient.findUnique).toHaveBeenCalledWith({
      where: { id: 'real-patient-id', isSimulated: true },
    });
    expect(prisma.patient.update).not.toHaveBeenCalled();
    expect(prisma.patient.delete).not.toHaveBeenCalled();
  });

  describe('passivating and reactivating', () => {
    const passive = { ...patient, status: 'PASSIVE' as const };

    it('passivates an active patient and stamps the change', async () => {
      prisma.patient.findUnique
        .mockResolvedValueOnce(patient)
        .mockResolvedValueOnce({ ...passive, family: null });
      prisma.patient.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.passivate('patient-id');

      // Guarded by the status it read, so two requests cannot both flip it.
      expect(prisma.patient.updateMany).toHaveBeenCalledWith({
        where: { id: 'patient-id', isSimulated: true, status: 'ACTIVE' },
        data: { status: 'PASSIVE', statusChangedAt: expect.any(Date) },
      });
      expect(result).toMatchObject({ id: 'patient-id', status: 'PASSIVE' });
    });

    it('reactivates a passive patient', async () => {
      prisma.patient.findUnique
        .mockResolvedValueOnce(passive)
        .mockResolvedValueOnce({ ...patient, family: null });
      prisma.patient.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.reactivate('patient-id');

      expect(prisma.patient.updateMany).toHaveBeenCalledWith({
        where: { id: 'patient-id', isSimulated: true, status: 'PASSIVE' },
        data: { status: 'ACTIVE', statusChangedAt: expect.any(Date) },
      });
      expect(result).toMatchObject({ status: 'ACTIVE' });
    });

    it.each<['passivate' | 'reactivate', 'ACTIVE' | 'PASSIVE']>([
      ['passivate', 'PASSIVE'],
      ['reactivate', 'ACTIVE'],
    ])(
      'is idempotent: %s on a patient already %s writes nothing',
      async (operation, status) => {
        prisma.patient.findUnique.mockResolvedValue({ ...patient, status });

        await expect(service[operation]('patient-id')).resolves.toMatchObject({
          status,
        });
        expect(prisma.patient.updateMany).not.toHaveBeenCalled();
      },
    );

    it('answers with the current patient when another request flipped it first', async () => {
      prisma.patient.findUnique
        .mockResolvedValueOnce(patient)
        .mockResolvedValueOnce({ ...passive, family: null });
      prisma.patient.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.passivate('patient-id')).resolves.toMatchObject({
        status: 'PASSIVE',
      });
    });

    it('treats a real patient as not found', async () => {
      prisma.patient.findUnique.mockResolvedValue(null);

      for (const operation of ['passivate', 'reactivate'] as const)
        await expect(service[operation]('real-id')).rejects.toBeInstanceOf(
          NotFoundException,
        );
      expect(prisma.patient.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('update of a passive patient', () => {
    it('answers 409 PATIENT_PASSIVE from the read, without opening a transaction', async () => {
      prisma.patient.findUnique.mockResolvedValue({
        ...patient,
        status: 'PASSIVE',
      });

      const failure = service.update('patient-id', { firstName: 'Augusta' });

      await expect(failure).rejects.toBeInstanceOf(ConflictException);
      await expect(failure).rejects.toMatchObject({
        response: { code: 'PATIENT_PASSIVE' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.patient.update).not.toHaveBeenCalled();
    });

    it('locks the row FOR UPDATE before it writes, inside the transaction', async () => {
      prisma.patient.findUnique.mockResolvedValue(patient);
      prisma.patient.update.mockResolvedValue(patient);

      await service.update('patient-id', { firstName: 'Augusta' });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      const [query, lockedId] = prisma.$queryRaw.mock.calls[0] as unknown as [
        TemplateStringsArray,
        string,
      ];
      // A share lock would let two edits wait for each other.
      expect(query.join('?')).toMatch(/FOR UPDATE/);
      expect(lockedId).toBe('patient-id');
      expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.patient.update.mock.invocationCallOrder[0],
      );
    });

    it('answers 409 PATIENT_PASSIVE when it became passive after the read, and writes nothing', async () => {
      // Active at the read, passive at the lock: no later read can disagree.
      prisma.patient.findUnique.mockResolvedValue(patient);
      prisma.$queryRaw.mockResolvedValue([{ status: 'PASSIVE' }]);

      const failure = service.update('patient-id', { firstName: 'Augusta' });

      await expect(failure).rejects.toBeInstanceOf(ConflictException);
      await expect(failure).rejects.toMatchObject({
        response: { code: 'PATIENT_PASSIVE' },
      });
      expect(prisma.patient.update).not.toHaveBeenCalled();
    });

    it('answers 404 when the patient is gone at the lock, and writes nothing', async () => {
      prisma.patient.findUnique.mockResolvedValue(patient);
      prisma.$queryRaw.mockResolvedValue([]);

      await expect(
        service.update('patient-id', { firstName: 'Augusta' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.patient.update).not.toHaveBeenCalled();
    });
  });

  it('updates and deletes a patient by id', async () => {
    prisma.patient.findUnique.mockResolvedValue(patient);
    prisma.patient.update.mockResolvedValue(patient);
    prisma.patient.delete.mockResolvedValue(patient);

    await expect(
      service.update('patient-id', { firstName: 'Augusta' }),
    ).resolves.toEqual(patient);
    expect(prisma.patient.update).toHaveBeenCalledWith({
      where: { id: 'patient-id', isSimulated: true },
      data: { firstName: 'Augusta' },
    });
    await expect(service.remove('patient-id')).resolves.toEqual(patient);
    expect(prisma.patient.delete).toHaveBeenCalledWith({
      where: { id: 'patient-id', isSimulated: true },
    });
  });
});
