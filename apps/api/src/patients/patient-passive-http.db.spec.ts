import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { env } from 'node:process';
import type { AddressInfo } from 'node:net';
import { URL } from 'node:url';
import { AppModule } from '../app.module';
import { BrowserRequestPolicy } from '../modules/auth/browser-request-policy';
import { PrismaService } from '../prisma/prisma.service';
import {
  professionalIdOf,
  seedProfessional,
} from '../testing/professional.fixture';

// Opt-in like patient-passive-writes.db.spec.ts: a private loopback database
// that already ran `prisma migrate deploy`, and the loopback Redis that
// `appointments.live.spec.ts` needs (reserving an appointment takes a lock there). The whole application answers over
// HTTP, so the status codes, the error codes and the role checks are the ones a
// client sees, and a refused write is proven to leave the patient's rows as
// they were (a hash of every table that points to the patient).
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';

interface Body {
  data?: Record<string, string | null>;
  error?: { code: string };
  meta?: { total: number };
}
const ROLES = ['ADMIN', 'INSTRUCTOR', 'STUDENT'] as const;

suite('passive patients over HTTP against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const userIds = {
    ADMIN: randomUUID(),
    INSTRUCTOR: randomUUID(),
    STUDENT: randomUUID(),
  } as Record<string, string>;
  let app: INestApplication;
  let prisma: PrismaService;
  let base: string;
  let counter = 0;

  const slot = () => {
    const start = new Date(Date.UTC(2050, 0, 1, 0, 0) + counter++ * 3_600_000);
    return {
      startTime: start.toISOString(),
      endTime: new Date(start.getTime() + 1_800_000).toISOString(),
    };
  };
  const call = async (
    method: string,
    path: string,
    options: { role?: string; body?: unknown } = {},
  ) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        cookie: `__Host-nina-access=${options.role ?? 'STUDENT'}.access.token`,
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        'content-type': 'application/json',
      },
      ...(method === 'GET' || method === 'DELETE'
        ? {}
        : { body: JSON.stringify(options.body ?? {}) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: (text ? JSON.parse(text) : null) as Body | null,
    };
  };
  const newPatient = async (extra: Record<string, unknown> = {}) =>
    (
      await prisma.patient.create({
        data: {
          rut: `${run}-${counter++}`,
          firstName: 'Http',
          lastName: `Passive-${run}`,
          dateOfBirth: new Date('1990-01-01'),
          isSimulated: true,
          ...extra,
        },
      })
    ).id;
  /** A hash of every row that belongs to the patient. */
  const snapshot = async (patientId: string) => {
    const queries = [
      `SELECT to_jsonb(t)::text j FROM "Patient" t WHERE id = $1`,
      ...[
        'Appointment',
        'Encounter',
        'VitalSignsReading',
        'HealthControlRecord',
        'SimulatedImmunization',
        'SimulationAuditEvent',
        'Odontogram',
      ].map(
        (table) =>
          `SELECT to_jsonb(t)::text j FROM "${table}" t WHERE "patientId" = $1`,
      ),
      `SELECT to_jsonb(r)::text j FROM "OdontogramRevision" r WHERE "odontogramId" IN (SELECT id FROM "Odontogram" WHERE "patientId" = $1)`,
    ];
    const hash = createHash('md5');
    for (const query of queries) {
      const rows = await prisma.$queryRawUnsafe<{ j: string }[]>(
        query,
        patientId,
      );
      hash.update(JSON.stringify(rows.map((row) => row.j).sort()));
    }
    return hash.digest('hex');
  };

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await seedProfessional(prisma, `h-${run}`);
    for (const role of ROLES)
      await prisma.$executeRaw`INSERT INTO "User" ("id", "username", "passwordHash", "role", "updatedAt") VALUES (${userIds[role]}::uuid, ${`http.${role.toLowerCase()}.${run}`}, 'x', ${role}::"UserRole", now())`;
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.withAccessBoundary(() => ({
          verifier: {
            verifySession: async (value: unknown) => {
              const role = /^([A-Z]+)\.access\.token$/.exec(String(value))?.[1];
              if (role !== 'GUEST' && !ROLES.some((known) => known === role))
                return null;
              return {
                sessionId: randomUUID(),
                account: {
                  id: userIds[role as string] ?? userIds.STUDENT,
                  username: String(role).toLowerCase(),
                  // GUEST is a role no route admits.
                  role,
                  authVersion: 0,
                },
              } as never;
            },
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

  it('passivates and reactivates for the clinical roles, and repeating changes nothing', async () => {
    const id = await newPatient();
    const first = await call('POST', `/patients/${id}/passivate`);
    expect(first.body?.data).toMatchObject({ status: 'PASSIVE' });
    const before = await snapshot(id);
    for (const role of ROLES) {
      const again = await call('POST', `/patients/${id}/passivate`, { role });
      expect(again.status).toBe(200);
      expect(again.body?.data?.statusChangedAt).toBe(
        first.body?.data?.statusChangedAt,
      );
    }
    expect(await snapshot(id)).toBe(before); // not even updatedAt moved
    const back = await call('POST', `/patients/${id}/reactivate`);
    expect(back.body?.data).toMatchObject({ status: 'ACTIVE' });
    const reactivated = await snapshot(id);
    await call('POST', `/patients/${id}/reactivate`);
    expect(await snapshot(id)).toBe(reactivated);
    // Reactivating a patient that was never passive stamps nothing.
    const never = await newPatient();
    const res = await call('POST', `/patients/${never}/reactivate`);
    expect(res.body?.data?.statusChangedAt).toBeNull();
  });

  it('answers 404 for an unknown or real patient, 400 for a malformed id and 403 for a role no route admits', async () => {
    const real = await newPatient({ isSimulated: false });
    const realBefore = await snapshot(real);
    for (const route of ['passivate', 'reactivate']) {
      for (const id of [randomUUID(), real]) {
        const res = await call('POST', `/patients/${id}/${route}`);
        expect([res.status, res.body?.error?.code]).toEqual([
          404,
          'PATIENT_NOT_FOUND',
        ]);
      }
      expect((await call('POST', `/patients/nope/${route}`)).status).toBe(400);
      const active = await newPatient();
      const denied = await call('POST', `/patients/${active}/${route}`, {
        role: 'GUEST',
      });
      expect(denied.status).toBe(403);
    }
    expect(await snapshot(real)).toBe(realBefore);
  });

  it('lists active patients by default, the others on request, and refuses an unknown status', async () => {
    const tag = `Listing${run}`;
    const active = await newPatient({ lastName: tag });
    const passive = await newPatient({ lastName: tag });
    await call('POST', `/patients/${passive}/passivate`);
    const totals: Record<string, number> = {};
    for (const status of ['', 'ACTIVE', 'PASSIVE', 'ALL']) {
      const res = await call(
        'GET',
        `/patients?search=${tag}${status ? `&status=${status}` : ''}`,
      );
      totals[status] = res.body?.meta?.total ?? -1;
      const ids = (res.body?.data as unknown as { id: string }[]).map(
        (p) => p.id,
      );
      expect(ids.includes(active)).toBe(status !== 'PASSIVE');
      expect(ids.includes(passive)).toBe(
        status === 'PASSIVE' || status === 'ALL',
      );
    }
    expect(totals).toEqual({ '': 1, ACTIVE: 1, PASSIVE: 1, ALL: 2 });
    for (const bad of ['DELETED', 'active', '', 'ACTIVE&status=PASSIVE']) {
      const res = await call('GET', `/patients?status=${bad}`);
      expect([res.status, res.body?.error?.code]).toEqual([
        400,
        'VALIDATION_FAILED',
      ]);
    }
  });

  it('refuses every write to a passive patient with nothing written, and still reads and cancels', async () => {
    const id = await newPatient();
    const openAppointment = await prisma.appointment.create({
      data: {
        patientId: id,
        professionalId: professionalIdOf(`h-${run}`),
        ...datesOf(slot()),
        status: 'PENDING',
      },
    });
    const bookedAppointment = await prisma.appointment.create({
      data: {
        patientId: id,
        professionalId: professionalIdOf(`h-${run}`),
        ...datesOf(slot()),
        status: 'PENDING',
      },
    });
    const encounter = await prisma.encounter.create({
      data: {
        appointmentId: bookedAppointment.id,
        patientId: id,
        professionalId: professionalIdOf(`h-${run}`),
        date: bookedAppointment.startTime,
        status: 'IN_PROGRESS',
      },
    });
    await call('POST', `/patients/${id}/vital-signs`, {
      body: { heartRateBpm: 70 },
    });
    await call('PUT', `/patients/${id}/odontogram`, {
      body: { teethStates: { '11': 'ok' } },
    });
    await call('POST', `/patients/${id}/passivate`);
    const writes: Array<[string, string, string, unknown]> = [
      [
        'POST',
        '/appointments',
        'reserve',
        {
          patientId: id,
          professionalId: professionalIdOf(`h-${run}`),
          ...slot(),
          status: 'PENDING',
        },
      ],
      [
        'POST',
        '/encounters',
        'create encounter',
        { appointmentId: openAppointment.id, status: 'IN_PROGRESS' },
      ],
      [
        'PATCH',
        `/encounters/${encounter.id}`,
        'update encounter',
        { soapPlan: 'x' },
      ],
      [
        'POST',
        `/patients/${id}/vital-signs`,
        'vital signs',
        { heartRateBpm: 80 },
      ],
      [
        'POST',
        `/patients/${id}/health-controls`,
        'health control',
        {
          definitionId: 'general-control',
          answers: { performedBy: 'NURSE', observations: 'Control' },
        },
      ],
      [
        'POST',
        `/patients/${id}/immunizations`,
        'immunization',
        { vaccineCode: 'BCG', dateAdministered: '2026-01-01' },
      ],
      [
        'PUT',
        `/patients/${id}/odontogram`,
        'odontogram',
        { teethStates: { '12': 'ok' } },
      ],
      ['PATCH', `/patients/${id}`, 'patient data', { firstName: 'Changed' }],
      ['PATCH', `/patients/${id}`, 'empty patch', {}],
    ];
    for (const [method, path, label, body] of writes) {
      const before = await snapshot(id);
      const res = await call(method, path, { body });
      expect([label, res.status, res.body?.error?.code]).toEqual([
        label,
        409,
        'PATIENT_PASSIVE',
      ]);
      expect(await snapshot(id)).toBe(before);
    }
    const reads = [
      `/patients/${id}`,
      `/patients/${id}/vital-signs`,
      `/patients/${id}/health-controls`,
      `/patients/${id}/encounters`,
      `/patients/${id}/immunizations`,
      `/patients/${id}/odontogram`,
      `/patients/${id}/odontogram/history`,
      `/patients/${id}/appointments`,
    ];
    for (const path of reads)
      expect((await call('GET', path)).status).toBe(200);
    const cancel = await call(
      'PATCH',
      `/appointments/${openAppointment.id}/cancel`,
    );
    expect([cancel.status, cancel.body?.data?.status]).toEqual([
      200,
      'CANCELLED',
    ]);
    // A newborn is another patient: a passive mother does not block it.
    const newborn = await call('POST', '/patients', {
      body: {
        identificationType: 'NEWBORN_NO_RUN',
        motherId: id,
        firstName: 'Baby',
        lastName: `Passive-${run}`,
        dateOfBirth: '2026-12-01',
        sex: 'FEMALE',
        healthInsurance: 'NONE',
      },
    });
    expect(newborn.status).toBe(201);
    await call('POST', `/patients/${id}/reactivate`);
    expect(
      (
        await call('POST', `/patients/${id}/vital-signs`, {
          body: { heartRateBpm: 81 },
        })
      ).status,
    ).toBe(201);
  });

  it('keeps DELETE closed for every role', async () => {
    const id = await newPatient();
    await call('POST', `/patients/${id}/passivate`);
    const before = await snapshot(id);
    for (const role of [...ROLES, 'GUEST'])
      expect((await call('DELETE', `/patients/${id}`, { role })).status).toBe(
        403,
      );
    expect(await snapshot(id)).toBe(before);
  });
});

function datesOf(range: { startTime: string; endTime: string }) {
  return {
    startTime: new Date(range.startTime),
    endTime: new Date(range.endTime),
  };
}
