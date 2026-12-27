import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import { oneItemDispatches } from '../../testing/one-item-dispatch.fixture';
import {
  professionalIdOf,
  seedAccount,
  seedProfessional,
} from '../../testing/professional.fixture';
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

suite('external prescriptions against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const patientId = randomUUID();
  let actorId: string;
  let encounterId: string;
  let prisma: PrismaService;
  let service: PrescriptionsService;
  let count = 0;

  /** A medication of its own for each case; with no stock it is depleted. */
  const medication = async (stock = 0) => {
    count += 1;
    const { id } = await prisma.medication.create({
      data: {
        code: `EX-${run}-${count}`,
        name: `External ${count}`,
        activePrinciple: 'Test',
        ...(stock
          ? {
              batches: {
                create: {
                  lotNumber: `EX-${run}-${count}`,
                  expirationDate: new Date('2040-01-01'),
                  stock,
                },
              },
            }
          : {}),
      },
    });
    return id;
  };
  const prescribe = (
    medicationId: string,
    extra: { external?: boolean; type?: 'CHRONIC' } = { external: true },
  ) =>
    service.prescribe(
      patientId,
      {
        encounterId,
        ...extra,
        items: [{ medicationId, quantity: 10 }],
      },
      actorId,
    );
  const refused = { response: { code: 'PRESCRIPTION_EXTERNAL' } };

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    await seedProfessional(prisma, `ex-${run}`);
    actorId = await seedAccount(prisma, `ex-${run}`);
    service = new PrescriptionsService(prisma);
    await prisma.patient.create({
      data: {
        id: patientId,
        rut: `ex-${run}`,
        firstName: 'External',
        lastName: 'Prescription',
        dateOfBirth: new Date('1990-01-01'),
        isSimulated: true,
      },
    });
    encounterId = (
      await prisma.encounter.create({
        data: {
          patientId,
          professionalId: professionalIdOf(`ex-${run}`),
          date: new Date('2035-04-01T10:00:00Z'),
          status: 'IN_PROGRESS',
        },
      })
    ).id;
  });

  // Every run uses its own ids in a disposable database.
  afterAll(() => prisma?.$disconnect());

  it('takes a depleted medication and holds no stock', async () => {
    const depleted = await prescribe(await medication());
    expect(depleted).toMatchObject({ external: true, state: 'EXTERNAL' });

    const stocked = await medication(10);
    expect((await prescribe(stocked)).items[0]).toMatchObject({
      reservedQuantity: 0,
      unreservedQuantity: 0,
      dueQuantity: 0,
    });
    // Every unit is still there for one pharmacy delivers.
    const own = await prescribe(stocked, {});
    expect(own).toMatchObject({ external: false, state: 'TO_DISPATCH' });
    expect(own.items[0].reservedQuantity).toBe(10);
  });

  it('delivers a split type whole, with no periodic delivery', async () => {
    const chronic = await prescribe(await medication(), {
      external: true,
      type: 'CHRONIC',
    });
    expect(chronic.nextDispatchDate).toBeNull();
    expect(chronic.items[0].deliveryQuantity).toBeNull();
  });

  it('is in the record of the patient and not in the queue of pharmacy', async () => {
    const { id } = await prescribe(await medication());
    const queued = await service.queue({ patientId });
    expect(queued.items.map((item) => item.id)).not.toContain(id);
    const record = await service.listForPatient(patientId);
    expect(record.items.map((item) => item.id)).toContain(id);
    await expect(service.get(id)).resolves.toMatchObject({ external: true });
  });

  it('is never dispatched, closed nor rejected', async () => {
    const stocked = await medication(10);
    const { id, items } = await prescribe(stocked);
    await expect(service.dispatchOptions(id)).rejects.toMatchObject(refused);
    await expect(
      oneItemDispatches(prisma).deliver({
        prescriptionId: id,
        itemId: items[0].id,
        quantity: 1,
      }),
    ).rejects.toMatchObject(refused);
    await expect(
      service.close(patientId, id, 'Treatment ended', actorId),
    ).rejects.toMatchObject(refused);
    await expect(
      service.reject(patientId, id, 'Not ours', actorId),
    ).rejects.toMatchObject(refused);
  });

  it('is cancelled like any other, and stays external', async () => {
    const { id } = await prescribe(await medication());
    await expect(service.cancel(patientId, id, actorId)).resolves.toMatchObject(
      { state: 'CANCELLED', external: true },
    );
  });

  it('expires like any other', async () => {
    const { id } = await prescribe(await medication());
    await prisma.prescription.update({
      where: { id },
      data: { validUntil: new Date('2000-01-01') },
    });
    await expect(service.get(id)).resolves.toMatchObject({
      state: 'EXPIRED',
      external: true,
    });
  });

  it('is only written in an encounter, the database too', async () => {
    await expect(
      prisma.prescription.create({
        data: { patientId, status: 'ISSUED', isExternal: true },
      }),
    ).rejects.toThrow('Prescription_external_check');
  });
});
