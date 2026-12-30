/* global __dirname */
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { env } from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { AppointmentLockService } from './appointment-lock.service';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const suite =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' ? describe : describe.skip;

suite('the professional rules over HTTP and in the migration', () => {
  const run = randomUUID().slice(0, 8);
  const actorId = randomUUID();
  let prisma: PrismaService;
  let app: INestApplication;
  let base: string;
  let n = 0;

  const professional = async (isActive = true) =>
    (
      await prisma.professional.create({
        data: { name: `Rules ${run}`, profession: 'PHYSICIAN', isActive },
      })
    ).id;
  const patient = async () =>
    (
      await prisma.patient.create({
        data: {
          rut: `par-${run}-${(n += 1)}`,
          firstName: 'Synthetic',
          lastName: 'Rules',
          dateOfBirth: new Date('1990-01-01'),
          isSimulated: true,
        },
      })
    ).id;

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    await prisma.user.create({
      data: {
        id: actorId,
        username: `para${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.withAccessBoundary(() => ({
          verifier: {
            verifySession: async () => ({
              sessionId: randomUUID(),
              account: {
                id: actorId,
                username: 'u',
                role: 'STUDENT' as const,
                authVersion: 0,
              },
            }),
          },
          admission: new BrowserRequestPolicy(ORIGIN),
        })),
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider('APPOINTMENT_REDIS')
      .useValue({ isOpen: false })
      .overrideProvider(AppointmentLockService)
      .useValue({
        acquire: async () => true,
        release: async () => undefined,
      })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  const call = async (method: string, path: string, body?: object) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        cookie: '__Host-nina-access=t.STUDENT.x',
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = (await response.json()) as { error?: { code?: string } };
    return { status: response.status, code: json.error?.code };
  };
  const booking = (patientId: string, professionalId: string) => ({
    patientId,
    professionalId,
    startTime: '2027-06-01T12:00:00.000Z',
    endTime: '2027-06-01T12:30:00.000Z',
    status: 'PENDING',
  });

  it('S3: 404 for a missing or inactive professional, 400 for a non-UUID', async () => {
    const patientId = await patient();
    for (const professionalId of [randomUUID(), await professional(false)]) {
      const notFound = { status: 404, code: 'PROFESSIONAL_NOT_FOUND' };
      expect(
        await call('POST', '/appointments', booking(patientId, professionalId)),
      ).toEqual(notFound);
      expect(
        await call('POST', '/waitlist', { patientId, professionalId }),
      ).toEqual(notFound);
    }
    const invalid = { status: 400, code: 'VALIDATION_FAILED' };
    expect(
      await call('POST', '/appointments', booking(patientId, 'dr-house')),
    ).toEqual(invalid);
    expect(
      await call('POST', '/waitlist', {
        patientId,
        professionalId: 'dr-house',
      }),
    ).toEqual(invalid);
    for (const path of [
      '/waitlist?professionalId=dr-house',
      '/appointments?professionalId=dr-house&from=2027-06-01T00:00:00Z&to=2027-06-02T00:00:00Z',
    ])
      expect(await call('GET', path)).toEqual(invalid);
    expect(await prisma.appointment.count({ where: { patientId } })).toBe(0);
    expect(await prisma.waitlistEntry.count({ where: { patientId } })).toBe(0);
  });

  it('S3: a write waits for a deactivation in flight and is then refused', async () => {
    const professionalId = await professional();
    const patientId = await patient();
    const other = new PrismaService({ datasourceUrl: url });
    let status: number | undefined;
    let attempt: Promise<void> = Promise.resolve();
    try {
      await other.$transaction(async (tx) => {
        await tx.professional.update({
          where: { id: professionalId },
          data: { isActive: false },
        });
        attempt = call(
          'POST',
          '/appointments',
          booking(patientId, professionalId),
        ).then((answer) => {
          status = answer.status;
        });
        await sleep(400);
        expect(status).toBeUndefined();
      });
      await attempt;
    } finally {
      await other.$disconnect();
    }
    expect(status).toBe(404);
  });

  it('keeps what a deactivated professional booked: listed and cancellable', async () => {
    const professionalId = await professional();
    const patientId = await patient();
    await call(
      'POST',
      '/appointments',
      booking(patientId, professionalId.toUpperCase()),
    );
    await prisma.professional.update({
      where: { id: professionalId },
      data: { isActive: false },
    });
    const stored = await prisma.appointment.findFirstOrThrow({
      where: { patientId },
    });
    expect(stored.professionalId).toBe(professionalId);
    expect(
      await call(
        'GET',
        `/appointments?professionalId=${professionalId}&from=2027-06-01T00:00:00Z&to=2027-06-02T00:00:00Z`,
      ),
    ).toEqual({ status: 200, code: undefined });
    expect(
      await call('PATCH', `/appointments/${stored.id}/cancel`, {}),
    ).toEqual({ status: 200, code: undefined });
    await expect(
      prisma.professional.delete({ where: { id: professionalId } }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  // S4: runs the statements of the migration on minimal tables of the previous
  // shape, inside a schema of their own that is always rolled back.
  const migrate = async (professionalIds: (id: string) => string[]) => {
    const file = readFileSync(
      join(
        __dirname,
        '../../../prisma/migrations/20261227120000_professional_account/migration.sql',
      ),
      'utf8',
    );
    const statements = file
      .replace(/^--.*$/gm, '')
      .split(/;\s*(?=ALTER TABLE|$)/)
      .map((statement) => statement.trim())
      .filter(Boolean);
    const id = randomUUID();
    const schema = `mig_${randomUUID().slice(0, 8)}`;
    const done = new Error('rollback');
    let stored: string[] = [];
    try {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`CREATE SCHEMA ${schema}`);
        await tx.$executeRawUnsafe(`SET LOCAL search_path TO ${schema}`);
        await tx.$executeRawUnsafe(
          `CREATE TABLE "User" ("id" UUID PRIMARY KEY)`,
        );
        await tx.$executeRawUnsafe(`INSERT INTO "User" VALUES ('${id}')`);
        for (const table of ['Appointment', 'Encounter', 'WaitlistEntry'])
          await tx.$executeRawUnsafe(
            `CREATE TABLE "${table}" ("professionalId" TEXT NOT NULL)`,
          );
        for (const value of professionalIds(id))
          await tx.$executeRawUnsafe(
            `INSERT INTO "Appointment" VALUES ('${value}')`,
          );
        for (const statement of statements)
          await tx.$executeRawUnsafe(statement);
        const rows = await tx.$queryRawUnsafe<{ professionalId: string }[]>(
          `SELECT "professionalId"::text AS "professionalId" FROM "Appointment"`,
        );
        stored = rows.map((row) => row.professionalId);
        throw done;
      });
    } catch (error) {
      if (error !== done) throw error;
    }
    return { id, stored };
  };

  it('S4: converts matched rows, whatever their case', async () => {
    const { id, stored } = await migrate((known) => [
      known,
      known.toUpperCase(),
    ]);
    expect(stored).toEqual([id, id]);
  });

  it('S4: stops with a clear message on a row that names no account', async () => {
    await expect(migrate((known) => [known, 'dr-house'])).rejects.toThrow(
      'professionalId of 1 row(s) in Appointment, Encounter or WaitlistEntry is not an account id',
    );
  });

  // Runs the migration of the table of professionals on minimal tables of the
  // previous shape, in a schema of its own that is always rolled back.
  it('turns every referenced account into a professional with its id', async () => {
    const statements = readFileSync(
      join(
        __dirname,
        '../../../prisma/migrations/20261231220000_professionals/migration.sql',
      ),
      'utf8',
    )
      .replace(/^--.*$/gm, '')
      .split(';')
      .map((statement) => statement.trim())
      .filter(Boolean);
    const [booked, waiting, writer, unused] = Array.from({ length: 4 }, () =>
      randomUUID(),
    );
    const done = new Error('rollback');
    let professionals: object[] = [];
    let recorders: object[] = [];
    try {
      await prisma.$transaction(async (tx) => {
        const run = (sql: string) => tx.$executeRawUnsafe(sql);
        const schema = `mig_${randomUUID().slice(0, 8)}`;
        await run(`CREATE SCHEMA ${schema}`);
        await run(`SET LOCAL search_path TO ${schema}`);
        await run(
          `CREATE TABLE "User" ("id" UUID PRIMARY KEY, "username" TEXT, "isActive" BOOLEAN)`,
        );
        for (const [id, name, active] of [
          [booked, 'ana', true],
          [waiting, 'bruno', false],
          [writer, 'carla', true],
          [unused, 'dora', true],
        ])
          await run(
            `INSERT INTO "User" VALUES ('${id}', '${name}', ${active})`,
          );
        for (const [table, id] of [
          ['Appointment', booked],
          ['Encounter', writer],
          ['WaitlistEntry', waiting],
        ]) {
          await run(
            `CREATE TABLE "${table}" ("professionalId" UUID NOT NULL, CONSTRAINT "${table}_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "User"("id"))`,
          );
          await run(`INSERT INTO "${table}" VALUES ('${id}')`);
        }
        for (const statement of statements) await run(statement);
        professionals = await tx.$queryRawUnsafe(
          `SELECT "id"::text, "name", "profession"::text, "isActive" FROM "Professional" ORDER BY "name"`,
        );
        recorders = await tx.$queryRawUnsafe(
          `SELECT "recordedById" FROM "Encounter"`,
        );
        throw done;
      });
    } catch (error) {
      if (error !== done) throw error;
    }
    expect(professionals).toEqual([
      { id: booked, name: 'ana', profession: 'OTHER', isActive: true },
      { id: waiting, name: 'bruno', profession: 'OTHER', isActive: false },
      { id: writer, name: 'carla', profession: 'OTHER', isActive: true },
    ]);
    // Who wrote an old encounter is not known, and is not made up.
    expect(recorders).toEqual([{ recordedById: null }]);
  });
});
