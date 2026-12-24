import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { seedProfessional } from '../../testing/professional.fixture';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const suite =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' ? describe : describe.skip;

suite('appointment waitlist end to end', () => {
  const run = randomUUID().slice(0, 8);
  const actorId = randomUUID();
  let prisma: PrismaService;
  let app: INestApplication;
  let base: string;
  let n = 0;

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    await prisma.user.create({
      data: {
        id: actorId,
        username: `wlp${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.withAccessBoundary(() => ({
          verifier: {
            verifySession: async (value: unknown) =>
              typeof value === 'string' && value.startsWith('t.')
                ? {
                    sessionId: randomUUID(),
                    account: {
                      id: actorId,
                      username: 'u',
                      role: value.split('.')[1] as 'STUDENT',
                      authVersion: 0,
                    },
                  }
                : null,
          },
          admission: new BrowserRequestPolicy(ORIGIN),
        })),
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider('APPOINTMENT_REDIS')
      .useValue({ isOpen: false })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await prisma?.waitlistEntry.deleteMany({ where: { createdById: actorId } });
    await app?.close();
    await prisma?.$disconnect();
  });

  const call = async (
    method: string,
    path: string,
    body?: object,
    role = 'STUDENT',
    headers: Record<string, string> = {
      origin: ORIGIN,
      'x-nina-csrf-protection': '1',
    },
  ) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        cookie: `__Host-nina-access=t.${role}.x`,
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    const json = text ? JSON.parse(text) : null;
    return {
      status: response.status,
      text,
      code: json?.error?.code,
      data: json?.data,
    };
  };

  const patient = async (extra: object = {}) =>
    (
      await prisma.patient.create({
        data: {
          rut: `wlp-${run}-${(n += 1)}`,
          firstName: 'P',
          lastName: `L${n}`,
          dateOfBirth: new Date('1990-01-01'),
          isSimulated: true,
          ...extra,
        },
      })
    ).id;

  it('covers the S3 status codes, order and response shape', async () => {
    const professionalId = await seedProfessional(prisma, `s3-${run}`);
    const a = await patient();
    const b = await patient();
    const real = await patient({ isSimulated: false });
    const passive = await patient({
      status: 'PASSIVE',
      statusChangedAt: new Date(),
    });
    const post = (patientId: string) =>
      call('POST', '/waitlist', { patientId, professionalId });
    const first = await post(a);
    await post(b);
    expect(first.status).toBe(201);
    expect(Object.keys(first.data).sort()).toEqual([
      'createdAt',
      'id',
      'patient',
      'professionalId',
    ]);
    expect(await post(a)).toMatchObject({
      status: 409,
      code: 'WAITLIST_ENTRY_EXISTS',
    });
    expect(await post(passive)).toMatchObject({
      status: 409,
      code: 'PATIENT_PASSIVE',
    });
    expect(await post(real)).toMatchObject({
      status: 404,
      code: 'PATIENT_NOT_FOUND',
    });
    expect(await post(randomUUID())).toMatchObject({
      status: 404,
      code: 'PATIENT_NOT_FOUND',
    });
    const list = await call(
      'GET',
      `/waitlist?professionalId=${professionalId}`,
    );
    expect(
      list.data.map((e: { patient: { id: string } }) => e.patient.id),
    ).toEqual([a, b]);
    const gone = await call('DELETE', `/waitlist/${first.data.id}`);
    expect(gone).toMatchObject({ status: 204, text: '' });
    expect(await call('DELETE', `/waitlist/${first.data.id}`)).toMatchObject({
      status: 404,
      code: 'WAITLIST_ENTRY_NOT_FOUND',
    });
  });

  it('enforces roles, CSRF and strict input', async () => {
    const professionalId = await seedProfessional(prisma, `auth-${run}`);
    const patientId = await patient();
    for (const role of ['ADMIN', 'INSTRUCTOR', 'STUDENT'])
      expect(
        (
          await call(
            'GET',
            `/waitlist?professionalId=${professionalId}`,
            undefined,
            role,
          )
        ).status,
      ).toBe(200);
    expect(
      (await call('GET', `/waitlist?professionalId=x`, undefined, 'OTHER'))
        .status,
    ).toBe(403);
    expect(
      (await call('POST', '/waitlist', { patientId, professionalId }, 'OTHER'))
        .status,
    ).toBe(403);
    expect(
      (await call('DELETE', `/waitlist/${randomUUID()}`, undefined, 'OTHER'))
        .status,
    ).toBe(403);
    expect(
      (
        await call(
          'POST',
          '/waitlist',
          { patientId, professionalId },
          'STUDENT',
          {},
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await call(
          'DELETE',
          `/waitlist/${randomUUID()}`,
          undefined,
          'STUDENT',
          {},
        )
      ).status,
    ).toBe(403);
    for (const extra of ['createdById', 'createdAt', 'patientSimulated', 'id'])
      expect(
        (
          await call('POST', '/waitlist', {
            patientId,
            professionalId,
            [extra]: 'x',
          })
        ).status,
      ).toBe(400);
    expect(
      (await call('GET', '/waitlist?professionalId=a&professionalId=b')).status,
    ).toBe(400);
    expect(
      (await call('GET', `/waitlist?professionalId=${'x'.repeat(129)}`)).status,
    ).toBe(400);
    expect(
      await prisma.waitlistEntry.count({ where: { professionalId } }),
    ).toBe(0);
  });

  it('keeps one entry under many duplicate POSTs', async () => {
    const professionalId = await seedProfessional(prisma, `dup-${run}`);
    const patientId = await patient();
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        call('POST', '/waitlist', { patientId, professionalId }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([
      201,
      ...Array(11).fill(409),
    ]);
    expect(
      await prisma.waitlistEntry.count({ where: { professionalId } }),
    ).toBe(1);
  });

  it('answers one 204 and one 404 to concurrent DELETEs', async () => {
    const professionalId = await seedProfessional(prisma, `del-${run}`);
    for (let i = 0; i < 10; i += 1) {
      const { data } = await call('POST', '/waitlist', {
        patientId: await patient(),
        professionalId,
      });
      const results = await Promise.all([
        call('DELETE', `/waitlist/${data.id}`),
        call('DELETE', `/waitlist/${data.id}`),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([204, 404]);
    }
  });

  it('makes a POST wait for an in-flight passivation and then refuses it', async () => {
    const professionalId = await seedProfessional(prisma, `pas-${run}`);
    const patientId = await patient();
    let commit!: () => void;
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const release = new Promise<void>((r) => (commit = r));
    const passivation = prisma.$transaction(async (tx) => {
      await tx.patient.update({
        where: { id: patientId },
        data: { status: 'PASSIVE', statusChangedAt: new Date() },
      });
      locked();
      await release;
    });
    await isLocked;
    let settled = false;
    const post = call('POST', '/waitlist', {
      patientId,
      professionalId,
    }).finally(() => (settled = true));
    await sleep(500);
    expect(settled).toBe(false);
    commit();
    await passivation;
    expect(await post).toMatchObject({ status: 409, code: 'PATIENT_PASSIVE' });
    expect(
      await prisma.waitlistEntry.count({ where: { professionalId } }),
    ).toBe(0);
  });
});
