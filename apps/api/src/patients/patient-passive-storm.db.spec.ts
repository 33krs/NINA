import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { env } from 'node:process';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { URL } from 'node:url';
import { AppModule } from '../app.module';
import { BrowserRequestPolicy } from '../modules/auth/browser-request-policy';
import { PrismaService } from '../prisma/prisma.service';
import {
  professionalIdOf,
  seedProfessional,
} from '../testing/professional.fixture';

// Opt-in (see patient-passive-http.db.spec.ts, including the loopback Redis). The race specs hold a lock to
// force one interleaving; this one lets the real application race: every kind
// of write against a passivation, started at random moments, and the patient's
// rows must be the same once the passivation answered as after every write
// finished. Without the row locks, a few rounds in a hundred fail.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;
const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ROUNDS = 60;

suite('a passivation racing every write', () => {
  const run = randomUUID().slice(0, 8);
  const actorId = randomUUID();
  let app: INestApplication;
  let prisma: PrismaService;
  let base: string;

  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        cookie: '__Host-nina-access=STUDENT.access.token',
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body ?? {}),
    });
    await response.text();
    return response.status;
  };
  const snapshot = async (patientId: string) => {
    const hash = createHash('md5');
    for (const table of [
      'Patient',
      'Appointment',
      'Encounter',
      'VitalSignsReading',
      'HealthControlRecord',
      'SimulatedImmunization',
      'Odontogram',
    ]) {
      const column = table === 'Patient' ? 'id' : 'patientId';
      const rows = await prisma.$queryRawUnsafe<{ j: string }[]>(
        `SELECT to_jsonb(t)::text j FROM "${table}" t WHERE "${column}" = $1`,
        patientId,
      );
      hash.update(JSON.stringify(rows.map((row) => row.j).sort()));
    }
    return hash.digest('hex');
  };

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await seedProfessional(prisma, `storm-${run}`);
    await prisma.$executeRaw`INSERT INTO "User" ("id", "username", "passwordHash", "role", "updatedAt") VALUES (${actorId}::uuid, ${`storm.${run}`}, 'x', 'STUDENT'::"UserRole", now())`;
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.withAccessBoundary(() => ({
          verifier: {
            verifySession: async () =>
              ({
                sessionId: randomUUID(),
                account: {
                  id: actorId,
                  username: 'storm',
                  role: 'STUDENT',
                  authVersion: 0,
                },
              }) as never,
          },
          admission: new BrowserRequestPolicy(ORIGIN),
        })),
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it('never lets a write land after the passivation answered', async () => {
    const id = (
      await prisma.patient.create({
        data: {
          rut: `storm-${run}`,
          firstName: 'Storm',
          lastName: run,
          dateOfBirth: new Date('1990-01-01'),
          isSimulated: true,
        },
      })
    ).id;
    const professionalId = professionalIdOf(`storm-${run}`);
    const hours = (n: number) => ({
      startTime: new Date(Date.UTC(2051, 0, 1) + n * 3_600_000),
      endTime: new Date(Date.UTC(2051, 0, 1) + n * 3_600_000 + 1_800_000),
    });
    let refused = 0;
    let accepted = 0;
    for (let round = 0; round < ROUNDS; round += 1) {
      await call('POST', `/patients/${id}/reactivate`);
      const [free, booked] = await Promise.all(
        [0, 1].map((k) =>
          prisma.appointment.create({
            data: {
              patientId: id,
              professionalId,
              ...hours(round * 4 + k),
              status: 'PENDING',
            },
          }),
        ),
      );
      const encounter = await prisma.encounter.create({
        data: {
          appointmentId: booked.id,
          patientId: id,
          professionalId,
          date: booked.startTime,
          status: 'IN_PROGRESS',
        },
      });
      const later = (work: () => Promise<number>) =>
        delay(Math.random() * 12).then(work);
      const writes = [
        later(() =>
          call('POST', `/patients/${id}/vital-signs`, {
            heartRateBpm: 60 + round,
          }),
        ),
        later(() =>
          call('POST', `/patients/${id}/health-controls`, {
            definitionId: 'general-control',
            answers: { performedBy: 'NURSE', observations: 'Control' },
          }),
        ),
        later(() =>
          call('POST', `/patients/${id}/immunizations`, {
            vaccineCode: `S${round}`,
            dateAdministered: '2026-01-01',
          }),
        ),
        later(() =>
          call('PUT', `/patients/${id}/odontogram`, {
            teethStates: { '15': round % 2 ? 'ok' : 'caries' },
          }),
        ),
        later(() =>
          call('PATCH', `/patients/${id}`, { firstName: `S${round}` }),
        ),
        later(() =>
          call('POST', '/appointments', {
            patientId: id,
            professionalId,
            ...hours(1000 + round),
            status: 'PENDING',
          }).then((s) => s),
        ),
        later(() =>
          call('POST', '/encounters', {
            appointmentId: free.id,
            status: 'IN_PROGRESS',
          }),
        ),
        later(() =>
          call('PATCH', `/encounters/${encounter.id}`, {
            soapPlan: `p${round}`,
          }),
        ),
      ];
      const passivation = await later(() =>
        call('POST', `/patients/${id}/passivate`),
      );
      expect(passivation).toBe(200);
      const answered = await snapshot(id);
      const statuses = await Promise.all(writes);
      expect(await snapshot(id)).toBe(answered);
      for (const status of statuses) {
        expect([200, 201, 409]).toContain(status);
        if (status === 409) refused += 1;
        else accepted += 1;
      }
    }
    // The race was real: some writes won it, some lost it.
    expect(refused).toBeGreaterThan(0);
    expect(accepted).toBeGreaterThan(0);
    // Sixty rounds do not fit the default five seconds on a slow runner.
  }, 30_000);
});
