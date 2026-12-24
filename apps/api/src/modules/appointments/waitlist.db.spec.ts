import { ConflictException, NotFoundException } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { PrismaService } from '../../prisma/prisma.service';
import { WaitlistService } from './waitlist.service';
import { seedProfessional } from '../../testing/professional.fixture';

const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const suite =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' ? describe : describe.skip;

suite('appointment waitlist against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const actorId = randomUUID();
  let prisma: PrismaService;
  let service: WaitlistService;
  let patients = 0;

  const patient = async (
    data: { isSimulated?: boolean; status?: 'ACTIVE' | 'PASSIVE' } = {},
  ) => {
    patients += 1;
    return (
      await prisma.patient.create({
        data: {
          rut: `wl-${run}-${patients}`,
          firstName: 'Waiting',
          lastName: `Patient ${patients}`,
          dateOfBirth: new Date('1990-01-01'),
          isSimulated: true,
          // The database asks a passive patient for the time it became one.
          ...(data.status === 'PASSIVE' ? { statusChangedAt: new Date() } : {}),
          ...data,
        },
      })
    ).id;
  };
  const add = (patientId: string, professionalId: string) =>
    service.add({ patientId, professionalId }, actorId);
  const waiting = async (professionalId: string) =>
    (await service.list(professionalId)).map((entry) => entry.patient.id);

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    service = new WaitlistService(prisma);
    await prisma.user.create({
      data: {
        id: actorId,
        username: `wl${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
  });

  afterAll(async () => {
    await prisma?.waitlistEntry.deleteMany({ where: { createdById: actorId } });
    await prisma?.$disconnect();
  });

  it('lists a professional’s patients, oldest first, with who added them', async () => {
    const professional = await seedProfessional(prisma, `p1-${run}`);
    const first = await patient();
    const second = await patient();
    await add(first, professional);
    await add(second, professional);
    await add(second, await seedProfessional(prisma, `other-${run}`));

    expect(await waiting(professional)).toEqual([first, second]);
    expect(
      await prisma.waitlistEntry.count({
        where: { professionalId: professional, createdById: actorId },
      }),
    ).toBe(2);
  });

  it('keeps a patient once when added twice at the same time', async () => {
    const professional = await seedProfessional(prisma, `p2-${run}`);
    const id = await patient();

    const results = await Promise.allSettled([
      add(id, professional),
      add(id, professional),
    ]);

    const refused = results.filter((result) => result.status === 'rejected');
    expect(refused).toHaveLength(1);
    expect(refused[0].reason).toBeInstanceOf(ConflictException);
    expect(await waiting(professional)).toEqual([id]);
  });

  it('refuses a passive, a real and a missing patient', async () => {
    const professional = await seedProfessional(prisma, `p3-${run}`);
    const passive = await patient({ status: 'PASSIVE' });
    const real = await patient({ isSimulated: false });

    await expect(add(passive, professional)).rejects.toThrow(ConflictException);
    await expect(add(real, professional)).rejects.toThrow(NotFoundException);
    await expect(add(randomUUID(), professional)).rejects.toThrow(
      NotFoundException,
    );
    expect(await waiting(professional)).toEqual([]);
  });

  it('removes an entry once, also of a patient who became passive', async () => {
    const professional = await seedProfessional(prisma, `p4-${run}`);
    const id = await patient();
    const entry = await add(id, professional);
    await prisma.patient.update({
      where: { id },
      data: { status: 'PASSIVE', statusChangedAt: new Date() },
    });

    await service.remove(entry.id);

    expect(await waiting(professional)).toEqual([]);
    await expect(service.remove(entry.id)).rejects.toThrow(NotFoundException);
  });
});
