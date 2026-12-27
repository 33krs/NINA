import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import { CredentialAuthenticationService } from '../auth/credential-authentication.service';
import { RefreshRotationService } from '../auth/refresh-rotation.service';
import { SessionCreationService } from '../auth/session-creation.service';
import { canonicalizeUsername } from '../auth/username';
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

suite('accounts under repeated and concurrent requests', () => {
  let prisma: PrismaService;
  let accounts: AccountsService;

  const stored = (usernames: string[]) =>
    prisma.user.count({ where: { username: { in: usernames } } });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    accounts = new AccountsService(prisma);
  });

  afterAll(() => prisma?.$disconnect());

  it('saves one of two identical courses sent together, naming every row of the other', async () => {
    const usernames = ['a', 'b', 'c'].map(() => unique('cur'));
    const send = () => accounts.createCourse({ usernames, password: '123456' });

    const results = await Promise.allSettled([send(), send()]);

    expect(results.map(({ status }) => status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
      reason: {
        status: 400,
        response: {
          details: [
            { field: 'usernames.0' },
            { field: 'usernames.1' },
            { field: 'usernames.2' },
          ],
        },
      },
    });
    expect(await stored(usernames)).toBe(3);
  });

  it('creates none of a course that shares one name with another sent together', async () => {
    const shared = unique('cur');
    const left = [unique('cur'), shared];
    const right = [shared, unique('cur')];

    const results = await Promise.allSettled(
      [left, right].map((usernames) =>
        accounts.createCourse({ usernames, password: '123456' }),
      ),
    );

    expect(results.map(({ status }) => status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(await stored([...new Set([...left, ...right])])).toBe(2);
  });

  it('signs in a whole course at the same moment', async () => {
    const usernames = Array.from({ length: 60 }, () => unique('cla'));
    await accounts.createCourse({ usernames, password: '123456' });
    const sessions = new SessionCreationService(
      prisma,
      new CredentialAuthenticationService(prisma),
    );

    const opened = await Promise.all(
      usernames.map((username) => sessions.create(username, '123456', null)),
    );

    expect(opened.filter((session) => !session)).toHaveLength(0);
  }, 60_000);

  it('renews the sessions of a whole course at the same moment', async () => {
    const usernames = Array.from({ length: 60 }, () => unique('ren'));
    await accounts.createCourse({ usernames, password: '123456' });
    const sessions = new SessionCreationService(
      prisma,
      new CredentialAuthenticationService(prisma),
    );
    const opened = await Promise.all(
      usernames.map((username) => sessions.create(username, '123456', null)),
    );
    const rotation = new RefreshRotationService(prisma);

    const renewed = await Promise.all(
      opened.map((session) => rotation.rotate(session!.refreshToken)),
    );

    expect(renewed.filter((session) => !session)).toHaveLength(0);
  }, 60_000);

  it('refuses to renew a session opened before the password was changed', async () => {
    const [changed, kept] = [unique('stu'), unique('stu')];
    const credentials = new CredentialAuthenticationService(prisma);
    const sessions = new SessionCreationService(prisma, credentials);
    const open = async (username: string) => {
      const { id } = await accounts.createStudent({
        username,
        password: '123456',
      });
      const session = await sessions.create(username, '123456', null);
      return { id, refreshToken: session!.refreshToken };
    };
    const first = await open(changed);
    const second = await open(kept);

    await accounts.setPassword(first.id, 'nueva-clave');

    const rotation = new RefreshRotationService(prisma);
    expect(await rotation.rotate(first.refreshToken)).toBeNull();
    expect(await rotation.rotate(second.refreshToken)).not.toBeNull();
  });

  it('creates the accounts it proposes for a list of Chilean names', async () => {
    const family = unique('');
    const names = [
      `José Ñúñez ${family}`,
      `José Ñúñez ${family}`,
      `María José O'Higgins-Muñoz ${family}`,
      `Pérez Soto, Ana ${family}`,
      `María de los Ángeles Fernández Echeverría ${family}`,
      `María de los Ángeles Fernández Echeverría ${family}`,
    ];

    const proposed = (await accounts.proposeCourse(names)).map(
      ({ username }) => username,
    );
    await accounts.createCourse({ usernames: proposed, password: '123456' });
    const again = (await accounts.proposeCourse(names)).map(
      ({ username }) => username,
    );

    for (const username of [...proposed, ...again])
      expect(canonicalizeUsername(username)).toBe(username);
    expect(new Set([...proposed, ...again]).size).toBe(names.length * 2);
    expect(await stored(proposed)).toBe(names.length);
    expect(await stored(again)).toBe(0);
  });
});
