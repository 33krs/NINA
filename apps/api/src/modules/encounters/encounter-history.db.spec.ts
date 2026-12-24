import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import { ENCOUNTERS_PAGE_SIZE, EncountersService } from './encounters.service';
import {
  professionalIdOf,
  seedProfessional,
} from '../../testing/professional.fixture';

// Opt-in like appointments.live.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`. The real EncountersService reads it
// directly, so the query itself decides the order and the page boundaries.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('patient encounter history against a real database', () => {
  const run = randomUUID();
  const simulatedId = randomUUID();
  const otherId = randomUUID();
  const realId = randomUUID();
  const professionalId = professionalIdOf(`hist-${run}`);
  // Many encounters share a date, so only the `id` tie-break keeps pages stable.
  const COUNT = 2 * ENCOUNTERS_PAGE_SIZE + 5;
  let prisma: PrismaService;
  let service: EncountersService;

  const patient = (id: string, isSimulated: boolean) =>
    prisma.patient.create({
      data: {
        id,
        rut: `hist-${run}-${id}`,
        firstName: 'History',
        lastName: 'Fixture',
        dateOfBirth: new Date('1990-01-01T00:00:00Z'),
        isSimulated,
      },
    });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await seedProfessional(prisma, `hist-${run}`);
    service = new EncountersService(prisma);
    await patient(simulatedId, true);
    await patient(otherId, true);
    await patient(realId, false);
    const encounter = (patientId: string, index: number) => ({
      patientId,
      professionalId,
      date: new Date(Date.UTC(2035, 4, 1 + (index % 5))),
      status: 'COMPLETED' as const,
    });
    await prisma.encounter.createMany({
      data: [
        ...Array.from({ length: COUNT }, (_, index) =>
          encounter(simulatedId, index),
        ),
        ...Array.from({ length: 3 }, (_, index) => encounter(otherId, index)),
        encounter(realId, 0),
      ],
    });
  });

  afterAll(async () => {
    await prisma.encounter.deleteMany({ where: { professionalId } });
    await prisma.patient.deleteMany({
      where: { rut: { startsWith: `hist-${run}-` } },
    });
    await prisma.$disconnect();
  });

  it('pages every encounter exactly once, newest first, with a stable order', async () => {
    const pages = [];
    for (const page of [1, 2, 3]) {
      pages.push(await service.listForPatient(simulatedId, page));
    }

    expect(pages.map((page) => page.items.length)).toEqual([
      ENCOUNTERS_PAGE_SIZE,
      ENCOUNTERS_PAGE_SIZE,
      5,
    ]);
    for (const [index, page] of pages.entries()) {
      expect(page.meta).toEqual({
        total: COUNT,
        page: index + 1,
        pageSize: ENCOUNTERS_PAGE_SIZE,
      });
    }
    const rows = pages.flatMap((page) => page.items);
    expect(new Set(rows.map((row) => row.id)).size).toBe(COUNT);
    expect(rows.every((row) => row.patientId === simulatedId)).toBe(true);
    // Dates never go up across the page boundaries.
    for (let index = 1; index < rows.length; index++) {
      expect(rows[index].date.getTime()).toBeLessThanOrEqual(
        rows[index - 1].date.getTime(),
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
      pageSize: ENCOUNTERS_PAGE_SIZE,
    });
  });

  it("counts only the patient's own encounters", async () => {
    const result = await service.listForPatient(otherId);

    expect(result.items).toHaveLength(3);
    expect(result.meta.total).toBe(3);
  });

  it('answers 404 for a real patient even though it has encounters', async () => {
    await expect(service.listForPatient(realId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
