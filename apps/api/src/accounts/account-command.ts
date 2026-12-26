/**
 * Creates one local account: NINA has no screen or route for it. The password
 * is typed or piped, never an argument, which the shell history and the process
 * list would keep.
 */

import { createInterface } from 'node:readline';
import { Writable, type Readable } from 'node:stream';
import { parseArgs } from 'node:util';
import { UserRole } from '@prisma/client';
import { hashPassword } from '../modules/auth/password-hash';
import { canonicalizeUsername } from '../modules/auth/username';
import { PrismaService } from '../prisma/prisma.service';
import { isLocalDatabaseUrl } from '../seed/seed-options';

export interface AccountIo {
  readonly input: Readable & { isTTY?: boolean };
  /** Holds only the result. */
  readonly output: Writable;
  /** Questions and refusals. */
  readonly error: Writable;
}

export type AccountStore = Pick<PrismaService, 'user' | '$disconnect'>;

/** A reason to stop whose message is meant for the operator. */
class AccountRefused extends Error {}

const ROLES = Object.values(UserRole);
const USAGE = `Usage: account:create -- --username <name> --role <${ROLES.join('|')}>`;

function parse(args: readonly string[]) {
  let values: { username?: string; role?: string };
  try {
    ({ values } = parseArgs({
      args: [...args],
      options: { username: { type: 'string' }, role: { type: 'string' } },
    }));
  } catch {
    // Its message quotes the argument, which may be a password.
    throw new AccountRefused(USAGE);
  }
  if (values.username === undefined) throw new AccountRefused(USAGE);
  const role = ROLES.find((known) => known === values.role);
  if (!role)
    throw new AccountRefused(`--role must be ${ROLES.join(', ')}\n${USAGE}`);
  try {
    return { username: canonicalizeUsername(values.username), role };
  } catch {
    throw new AccountRefused(
      "--username takes 3 to 32 letters, digits, '.', '_' or '-', starting with a letter or digit",
    );
  }
}

/** One line from a pipe, or two that match from a terminal, typed unseen. */
async function readPassword({ input, error }: AccountIo): Promise<string> {
  const terminal = input.isTTY === true;
  // On a terminal readline echoes what is typed to its output: nowhere.
  const lines = createInterface({
    input,
    output: new Writable({ write: (_chunk, _encoding, done) => done() }),
    terminal,
    // The up arrow must not bring the first password back at "Again:".
    historySize: 0,
  });
  // Ctrl+C closes, which ends the reading below.
  lines.on('SIGINT', () => lines.close());
  const typed = lines[Symbol.asyncIterator]();
  const ask = async (question: string) => {
    if (terminal) error.write(question);
    const { value, done } = await typed.next();
    if (terminal) error.write('\n');
    if (done || !value) throw new AccountRefused('No password given');
    return value;
  };
  try {
    const password = await ask('Password: ');
    if (terminal && (await ask('Again: ')) !== password)
      throw new AccountRefused('The two passwords differ');
    return password;
  } finally {
    lines.close();
  }
}

async function hashOf(password: string): Promise<string> {
  try {
    return await hashPassword(password);
  } catch (error) {
    if (error instanceof Error && error.message === 'Invalid password input')
      throw new AccountRefused('The password needs 15 to 128 characters');
    throw error;
  }
}

/** A database error can quote connection details: only its code is told. */
function codeOf(error: unknown): string {
  const { code, errorCode } = (error ?? {}) as Record<string, unknown>;
  const known = code ?? errorCode;
  return typeof known === 'string' ? known : 'unknown error';
}

/** Runs `account:create` and returns its exit code. */
export async function runAccountCommand(
  args: readonly string[],
  databaseUrl: string | undefined,
  io: AccountIo,
  connect: () => AccountStore = () => new PrismaService(),
): Promise<number> {
  let username = '';
  try {
    const account = parse(args);
    username = account.username;
    if (!isLocalDatabaseUrl(databaseUrl))
      throw new AccountRefused(
        'Accounts are only created in a database on this machine: DATABASE_URL must be a postgresql:// URL whose host is localhost, 127.x.x.x or ::1',
      );
    const passwordHash = await hashOf(await readPassword(io));
    const store = connect();
    try {
      await store.user.create({ data: { ...account, passwordHash } });
    } finally {
      await store.$disconnect();
    }
    io.output.write(
      `ACCOUNT_CREATED username=${account.username} role=${account.role}\n`,
    );
    return 0;
  } catch (error) {
    let reason = `Account not created (${codeOf(error)})`;
    if (codeOf(error) === 'P2002')
      reason = `An account named ${username} already exists; nothing was changed`;
    if (error instanceof AccountRefused) reason = error.message;
    io.error.write(`${reason}\n`);
    return 1;
  }
}
