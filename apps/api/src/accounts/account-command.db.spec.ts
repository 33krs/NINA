import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { PassThrough, Writable } from 'node:stream';
import { URL } from 'node:url';
import { CredentialAuthenticationService } from '../modules/auth/credential-authentication.service';
import { PrismaService } from '../prisma/prisma.service';
import { runAccountCommand } from './account-command';

// Opt-in like the other database specs.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('account:create against a real database', () => {
  const username = `acc${randomUUID().slice(0, 8)}`;
  const password = 'a long practice passphrase';
  let prisma: PrismaService;

  const create = async (name: string, role: string, typed: string) => {
    const input = new PassThrough();
    input.end(`${typed}\n`);
    const quiet = new Writable({ write: (_chunk, _encoding, done) => done() });
    return runAccountCommand(
      ['--username', name, '--role', role],
      url,
      { input, output: quiet, error: quiet },
      () => new PrismaService({ datasourceUrl: url }),
    );
  };

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('creates an account that signs in, and never overwrites it', async () => {
    const signIn = () =>
      new CredentialAuthenticationService(prisma).authenticate(
        username,
        password,
      );

    expect(await create(username, 'INSTRUCTOR', password)).toBe(0);
    expect(await signIn()).toMatchObject({ username, role: 'INSTRUCTOR' });

    expect(await create(username.toUpperCase(), 'ADMIN', `${password}!`)).toBe(
      1,
    );
    expect(await signIn()).toMatchObject({ username, role: 'INSTRUCTOR' });
  });
});
