import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { verifyPassword } from '../auth/password-hash';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ID = '00000000-0000-4000-8000-000000000001';
const ROW = {
  id: ID,
  username: 'ana.perez',
  role: 'STUDENT',
  createdAt: new Date('2026-12-27T12:00:00Z'),
};
const VIEW = { ...ROW, createdAt: '2026-12-27T12:00:00.000Z' };
const SELECTION = { id: true, username: true, role: true, createdAt: true };

interface Created {
  data: { username: string; passwordHash: string; role: string };
}

interface Changed {
  where: object;
  data: { passwordHash: string; authVersion: object };
}

const PASSWORD = `/accounts/${ID}/password`;

interface Course {
  data: { username: string; passwordHash: string; role: string }[];
}

describe('accounts over HTTP (dependency doubles)', () => {
  const prisma = {
    user: {
      findMany: jest.fn(async (): Promise<unknown[]> => [ROW]),
      count: jest.fn(async () => 1),
      create: jest.fn<(args: Created) => Promise<typeof ROW>>(async () => ROW),
      update: jest.fn<(args: Changed) => Promise<typeof ROW>>(async () => ROW),
      createManyAndReturn: jest.fn<(args: Course) => Promise<unknown[]>>(
        async () => [ROW],
      ),
    },
    $transaction: jest.fn(
      async (work: Promise<unknown>[]): Promise<unknown[]> => Promise.all(work),
    ),
  };
  let app: INestApplication;
  let url: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.withAccessBoundary(() => ({
          verifier: {
            verifySession: async (value: unknown) =>
              typeof value === 'string'
                ? {
                    sessionId: ID,
                    account: {
                      id: ID,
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
      .overrideProvider('PHARMACY_REDIS')
      .useValue({ isOpen: false })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  beforeEach(() => jest.clearAllMocks());

  afterAll(async () => app?.close());

  const call = async (
    method: string,
    path: string,
    body?: object,
    role: string | null = 'INSTRUCTOR',
    csrf = true,
  ) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        origin: ORIGIN,
        ...(csrf ? { 'x-nina-csrf-protection': '1' } : {}),
        ...(role ? { cookie: `__Host-nina-access=t.${role}.x` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    const json = (text ? JSON.parse(text) : {}) as {
      data?: unknown;
      meta?: unknown;
      error?: {
        code: string;
        details?: { field: string; message: string }[];
      };
    };
    return { status: response.status, text, ...json };
  };

  const student = { username: 'ana.perez', password: '123456' };

  it('keeps students and strangers out of every account route', async () => {
    for (const [role, status] of [
      ['STUDENT', 403],
      [null, 401],
    ] as const) {
      expect((await call('GET', '/accounts', undefined, role)).status).toBe(
        status,
      );
      expect((await call('POST', '/accounts', student, role)).status).toBe(
        status,
      );
    }
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('lists students to an instructor, and instructors too to an administrator', async () => {
    for (const [role, visible] of [
      ['INSTRUCTOR', ['STUDENT']],
      ['ADMIN', ['STUDENT', 'INSTRUCTOR']],
    ] as const) {
      const answer = await call('GET', '/accounts?page=2', undefined, role);

      expect(answer).toMatchObject({
        status: 200,
        data: [VIEW],
        meta: { total: 1, page: 2, pageSize: 20 },
      });
      expect(prisma.user.findMany).toHaveBeenLastCalledWith({
        where: { role: { in: visible } },
        select: SELECTION,
        orderBy: [{ createdAt: 'desc' }, { username: 'asc' }],
        skip: 20,
        take: 20,
      });
    }
  });

  it('creates a student, whoever asks, and keeps only a hash of the password', async () => {
    for (const role of ['INSTRUCTOR', 'ADMIN']) {
      const answer = await call(
        'POST',
        '/accounts',
        { ...student, username: ' Ana.Perez ' },
        role,
      );

      expect(answer).toMatchObject({ status: 201, data: VIEW });
      const [{ data }] = prisma.user.create.mock.lastCall ?? [];
      expect(data).toMatchObject({ username: 'ana.perez', role: 'STUDENT' });
      expect(data.passwordHash).not.toContain('123456');
      await expect(verifyPassword('123456', data.passwordHash)).resolves.toBe(
        true,
      );
    }
  });

  it('takes no role and tells which field is wrong without repeating it', async () => {
    for (const [body, field] of [
      [{ ...student, role: 'ADMIN' }, 'role'],
      [{ ...student, password: '12345' }, 'password'],
      [{ ...student, username: 'a b' }, 'username'],
      [{ username: 'ana.perez' }, 'password'],
    ] as const) {
      const answer = await call('POST', '/accounts', body);

      expect(answer.status).toBe(400);
      expect(answer.error?.code).toBe('VALIDATION_FAILED');
      expect(answer.error?.details?.map((detail) => detail.field)).toContain(
        field,
      );
      expect(answer.text).not.toContain('12345');
    }
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('says that a user name is taken', async () => {
    prisma.user.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('taken', {
        code: 'P2002',
        clientVersion: '6',
      }),
    );

    const answer = await call('POST', '/accounts', student);

    expect(answer.status).toBe(409);
    expect(answer.error?.code).toBe('ACCOUNT_USERNAME_TAKEN');
  });

  it('lets only an administrator set a password', async () => {
    for (const [role, status] of [
      ['INSTRUCTOR', 403],
      ['STUDENT', 403],
      [null, 401],
    ] as const)
      expect(
        (await call('PUT', PASSWORD, { password: '123456' }, role)).status,
      ).toBe(status);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('sets the password of a student or instructor and closes their sessions', async () => {
    const answer = await call(
      'PUT',
      PASSWORD,
      { password: 'nueva-clave' },
      'ADMIN',
    );

    expect(answer).toMatchObject({ status: 200, data: VIEW });
    const [{ where, data }] = prisma.user.update.mock.lastCall ?? [];
    expect(where).toEqual({
      id: ID,
      role: { in: ['STUDENT', 'INSTRUCTOR'] },
    });
    expect(data.authVersion).toEqual({ increment: 1 });
    await expect(
      verifyPassword('nueva-clave', data.passwordHash),
    ).resolves.toBe(true);
  });

  it('refuses a short password, an unknown account and an id that is none', async () => {
    const short = await call('PUT', PASSWORD, { password: '12345' }, 'ADMIN');
    expect(short.error?.details?.map((detail) => detail.field)).toEqual([
      'password',
    ]);
    expect(
      (
        await call(
          'PUT',
          '/accounts/nobody/password',
          { password: '123456' },
          'ADMIN',
        )
      ).status,
    ).toBe(400);
    expect(prisma.user.update).not.toHaveBeenCalled();

    prisma.user.update.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('none', {
        code: 'P2025',
        clientVersion: '6',
      }),
    );
    const unknown = await call(
      'PUT',
      PASSWORD,
      { password: '123456' },
      'ADMIN',
    );
    expect([unknown.status, unknown.error?.code]).toEqual([
      404,
      'ACCOUNT_NOT_FOUND',
    ]);
  });

  const COURSE = '/accounts/course';
  const PROPOSAL = '/accounts/course-proposal';
  const course = { usernames: ['Ana.Perez', 'luis.soto'], password: '123456' };

  it('keeps students out of creating a course', async () => {
    for (const [path, body] of [
      [COURSE, course],
      [PROPOSAL, { names: ['Ana Pérez'] }],
    ] as const)
      expect((await call('POST', path, body, 'STUDENT')).status).toBe(403);
    expect(prisma.user.createManyAndReturn).not.toHaveBeenCalled();
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('proposes a user name for each name, without creating anything', async () => {
    prisma.user.findMany.mockResolvedValueOnce([{ username: 'ana.perez' }]);

    const answer = await call('POST', PROPOSAL, {
      names: [' Ana Pérez ', 'Luis Soto'],
    });

    expect(answer).toMatchObject({
      status: 200,
      data: [
        { name: 'Ana Pérez', username: 'ana.perez2' },
        { name: 'Luis Soto', username: 'luis.soto' },
      ],
    });
    expect(prisma.user.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('creates the course as students sharing one password', async () => {
    prisma.user.findMany.mockResolvedValueOnce([]);

    const answer = await call('POST', COURSE, course);

    expect(answer.status).toBe(201);
    const [{ data }] = prisma.user.createManyAndReturn.mock.lastCall ?? [];
    expect(data.map(({ username, role }) => [username, role])).toEqual([
      ['ana.perez', 'STUDENT'],
      ['luis.soto', 'STUDENT'],
    ]);
    for (const { passwordHash } of data)
      await expect(verifyPassword('123456', passwordHash)).resolves.toBe(true);
  });

  it('creates none when one is taken or repeated, and tells which', async () => {
    for (const [existing, usernames, fields] of [
      [['luis.soto'], course.usernames, ['usernames.1']],
      [[], ['ana', 'eva', 'ANA'], ['usernames.2']],
    ] as const) {
      prisma.user.findMany.mockResolvedValueOnce(
        existing.map((username) => ({ username })),
      );

      const answer = await call('POST', COURSE, { ...course, usernames });

      expect(answer.status).toBe(400);
      expect(answer.error?.code).toBe('VALIDATION_FAILED');
      expect(answer.error?.details?.map((detail) => detail.field)).toEqual(
        fields,
      );
    }
    expect(prisma.user.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('takes from 1 to 60 accounts with a usable name and password', async () => {
    const many = Array.from({ length: 61 }, (_, index) => `student${index}`);
    for (const [path, body] of [
      [COURSE, { ...course, usernames: [] }],
      [COURSE, { ...course, usernames: many }],
      [COURSE, { ...course, usernames: ['a b'] }],
      [COURSE, { ...course, password: '12345' }],
      [PROPOSAL, { names: [] }],
      [PROPOSAL, { names: many }],
      [PROPOSAL, { names: ['   '] }],
      [PROPOSAL, { names: ['a'.repeat(101)] }],
    ] as const)
      expect((await call('POST', path, body)).status).toBe(400);
    expect(prisma.user.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('refuses a write that does not come from the application', async () => {
    const answer = await call('POST', '/accounts', student, 'ADMIN', false);

    expect(answer.status).toBe(403);
    expect(prisma.user.create).not.toHaveBeenCalled();
  });
});
