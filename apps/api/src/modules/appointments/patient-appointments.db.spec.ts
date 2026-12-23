import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import {
  APPOINTMENTS_PAGE_SIZE,
  AppointmentsService,
} from './appointments.service';
import {
  professionalIdOf,
  seedProfessional,
} from '../../testing/professional.fixture';

// Opt-in like appointments.live.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`. The real AppointmentsService reads it
// directly, so the query itself decides the order and the page boundaries.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('patient appointments against a real database', () => {
  const run = randomUUID();
  const simulatedId = randomUUID();
  const otherId = randomUUID();
  const realId = randomUUID();
  const professional = (index: number) =>
    professionalIdOf(`pa-${run}-${index}`);
  // Many appointments share a start time, so only the `id` tie-break keeps pages
  // stable. Each has its own professional: the exact slot is unique per one.
  const COUNT = 2 * APPOINTMENTS_PAGE_SIZE + 5;
  let prisma: PrismaService;
  let service: AppointmentsService;

  const patient = (id: string, isSimulated: boolean) =>
    prisma.patient.create({
      data: {
        id,
        rut: `pa-${run}-${id}`,
        firstName: 'Appointments',
        lastName: 'Fixture',
        dateOfBirth: new Date('1990-01-01T00:00:00Z'),
        isSimulated,
      },
    });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    service = new AppointmentsService(prisma, {} as never);
    await patient(simulatedId, true);
    await patient(otherId, true);
    await patient(realId, false);
    for (let index = 0; index <= COUNT + 3; index += 1)
      await seedProfessional(prisma, `pa-${run}-${index}`);
    const appointment = (patientId: string, index: number) => {
      const startTime = new Date(Date.UTC(2035, 4, 1 + (index % 5), 9));
      return {
        patientId,
        professionalId: professional(index),
        startTime,
        endTime: new Date(startTime.getTime() + 30 * 60 * 1000),
        status: 'CONFIRMED' as const,
      };
    };
    // The other patient and the real one use indexes past COUNT, so no
    // professional repeats a slot across patients.
    await prisma.appointment.createMany({
      data: [
        ...Array.from({ length: COUNT }, (_, index) =>
          appointment(simulatedId, index),
        ),
        ...Array.from({ length: 3 }, (_, index) =>
          appointment(otherId, COUNT + index),
        ),
        appointment(realId, COUNT + 3),
      ],
    });
  });

  afterAll(async () => {
    await prisma.encounter.deleteMany({
      where: { patient: { rut: { startsWith: `pa-${run}-` } } },
    });
    await prisma.appointment.deleteMany({
      where: { patientId: { in: [simulatedId, otherId, realId] } },
    });
    await prisma.patient.deleteMany({
      where: { rut: { startsWith: `pa-${run}-` } },
    });
    await prisma.$disconnect();
  });

  it('pages every appointment exactly once, newest first, with a stable order', async () => {
    const pages = [];
    for (const page of [1, 2, 3]) {
      pages.push(await service.listForPatient(simulatedId, page));
    }

    expect(pages.map((page) => page.items.length)).toEqual([
      APPOINTMENTS_PAGE_SIZE,
      APPOINTMENTS_PAGE_SIZE,
      5,
    ]);
    for (const [index, page] of pages.entries()) {
      expect(page.meta).toEqual({
        total: COUNT,
        page: index + 1,
        pageSize: APPOINTMENTS_PAGE_SIZE,
      });
    }
    const rows = pages.flatMap((page) => page.items);
    expect(new Set(rows.map((row) => row.id)).size).toBe(COUNT);
    expect(rows.every((row) => row.patientId === simulatedId)).toBe(true);
    // Start times never go up across the page boundaries.
    for (let index = 1; index < rows.length; index++) {
      expect(rows[index].startTime.getTime()).toBeLessThanOrEqual(
        rows[index - 1].startTime.getTime(),
      );
    }
    // The same page, read again, is the same rows in the same order.
    const again = await service.listForPatient(simulatedId, 2);
    expect(again.items.map((row) => row.id)).toEqual(
      pages[1].items.map((row) => row.id),
    );
  });

  it('answers an empty page, with the total, past the last one', async () => {
    const result = await service.listForPatient(simulatedId, 4);

    expect(result.items).toEqual([]);
    expect(result.meta).toEqual({
      total: COUNT,
      page: 4,
      pageSize: APPOINTMENTS_PAGE_SIZE,
    });
  });

  it("counts only the patient's own appointments", async () => {
    const result = await service.listForPatient(otherId);

    expect(result.items).toHaveLength(3);
    expect(result.meta.total).toBe(3);
  });

  it('says which appointments already have an encounter, without the count', async () => {
    const [none, one, two] = await prisma.appointment.findMany({
      where: { patientId: otherId },
      orderBy: { id: 'asc' },
    });
    const encounter = (appointmentId: string) =>
      prisma.encounter.create({
        data: {
          appointmentId,
          patientId: otherId,
          professionalId: professional(COUNT),
          date: new Date(),
          status: 'IN_PROGRESS',
        },
      });
    await encounter(one.id);
    await encounter(two.id);

    const result = await service.listForPatient(otherId);

    expect(
      Object.fromEntries(result.items.map((row) => [row.id, row.hasEncounter])),
    ).toEqual({ [none.id]: false, [one.id]: true, [two.id]: true });
    expect(result.items[0]).not.toHaveProperty('_count');
    expect(result.meta.total).toBe(3);
  });

  it('answers 404 for a real patient even though it has appointments', async () => {
    await expect(service.listForPatient(realId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
