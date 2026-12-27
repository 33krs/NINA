import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import { CredentialAuthenticationService } from '../auth/credential-authentication.service';
import { SessionCreationService } from '../auth/session-creation.service';
import { SessionService } from '../auth/session.service';
import { AccountsService } from './accounts.service';

// Opt-in like the other database specs.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const suite =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  new URL(url).hostname === '127.0.0.1'
    ? describe
    : describe.skip;

const unique = (prefix: string) => `${prefix}${randomUUID().slice(0, 8)}`;

suite('accounts against a real database', () => {
  let prisma: PrismaService;
  let accounts: AccountsService;

  const signIn = (username: string, password: string) =>
    new CredentialAuthenticationService(prisma).authenticate(
      username,
      password,
    );
  const names = async (viewer: 'ADMIN' | 'INSTRUCTOR') =>
    (await accounts.list(viewer, 1)).items.map(({ username }) => username);

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    accounts = new AccountsService(prisma);
  });

  afterAll(() => prisma?.$disconnect());

  it('creates a student that signs in, and never overwrites it', async () => {
    const username = unique('stu');

    const created = await accounts.createStudent({
      username,
      password: '123456',
    });

    expect(created).toMatchObject({ username, role: 'STUDENT' });
    expect(created).not.toHaveProperty('passwordHash');
    expect(await signIn(username, '123456')).toMatchObject({
      role: 'STUDENT',
    });
    await expect(
      accounts.createStudent({ username, password: 'another one' }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'ACCOUNT_USERNAME_TAKEN' },
    });
    expect(await signIn(username, '123456')).not.toBeNull();
  });

  it('shows each viewer the accounts it may see, the newest first', async () => {
    const [instructor, admin, student] = ['ins', 'adm', 'stu'].map(unique);
    for (const [username, role] of [
      [instructor, 'INSTRUCTOR'],
      [admin, 'ADMIN'],
    ] as const)
      await prisma.user.create({
        data: { username, role, passwordHash: 'not-a-real-hash' },
      });
    await accounts.createStudent({ username: student, password: '123456' });

    const seenByInstructor = await names('INSTRUCTOR');
    const seenByAdmin = await names('ADMIN');

    expect(seenByInstructor[0]).toBe(student);
    expect(seenByInstructor).not.toContain(instructor);
    expect(seenByAdmin.slice(0, 2)).toEqual([student, instructor]);
    expect(seenByAdmin).not.toContain(admin);
  });

  it('changes a password, closing the sessions opened with the old one', async () => {
    const username = unique('stu');
    const { id } = await accounts.createStudent({
      username,
      password: '123456',
    });
    const session = await new SessionCreationService(
      prisma,
      new CredentialAuthenticationService(prisma),
    ).create(username, '123456', null);
    const open = () =>
      new SessionService(prisma).validate(
        session?.id,
        id,
        session?.account.authVersion,
      );
    expect(await open()).not.toBeNull();

    await accounts.setPassword(id, 'nueva-clave');

    expect(await open()).toBeNull();
    expect(await signIn(username, '123456')).toBeNull();
    expect(await signIn(username, 'nueva-clave')).not.toBeNull();
  });

  it('leaves the password of an administrator alone', async () => {
    const username = unique('adm');
    const { id } = await prisma.user.create({
      data: { username, role: 'ADMIN', passwordHash: 'not-a-real-hash' },
    });

    await expect(accounts.setPassword(id, '123456')).rejects.toMatchObject({
      status: 404,
      response: { code: 'ACCOUNT_NOT_FOUND' },
    });
    expect(
      await prisma.user.findUnique({
        where: { id },
        select: { passwordHash: true, authVersion: true },
      }),
    ).toEqual({ passwordHash: 'not-a-real-hash', authVersion: 0 });
  });

  it('creates a whole course or none of it', async () => {
    const [first, second, third] = ['cur', 'cur', 'cur'].map(unique);

    await accounts.createCourse({
      usernames: [first, second],
      password: '123456',
    });

    expect(await signIn(first, '123456')).toMatchObject({ role: 'STUDENT' });
    expect(await signIn(second, '123456')).toMatchObject({ role: 'STUDENT' });
    await expect(
      accounts.createCourse({
        usernames: [third, second],
        password: '123456',
      }),
    ).rejects.toMatchObject({
      status: 400,
      response: { details: [{ field: 'usernames.1' }] },
    });
    expect(await prisma.user.count({ where: { username: third } })).toBe(0);
    const [{ username }] = await accounts.proposeCourse([first]);
    expect(username).toBe(`${first}2`);
  });
});
