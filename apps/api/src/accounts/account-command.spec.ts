import { PassThrough, Writable } from 'node:stream';
import { describe, expect, it, jest } from '@jest/globals';
import { verifyPassword } from '../modules/auth/password-hash';
import { runAccountCommand, type AccountStore } from './account-command';

const LOCAL = 'postgresql://nina:nina@127.0.0.1:5432/nina_db';
const PASSWORD = 'a long practice passphrase';
const ADMIN = ['--username', 'Admin', '--role', 'ADMIN'];

interface Created {
  data: { username: string; passwordHash: string; role: string };
}

function store(failure?: unknown) {
  const create = jest.fn<(args: Created) => Promise<unknown>>(async () => {
    if (failure) throw failure;
    return {};
  });
  const connect = jest.fn(
    () =>
      ({
        user: { create },
        $disconnect: async () => undefined,
      }) as unknown as AccountStore,
  );
  return { create, connect };
}

function sink() {
  let text = '';
  const stream = new Writable({
    write(chunk, _encoding, done) {
      text += String(chunk);
      done();
    },
  });
  return { stream, text: () => text };
}

/** A pipe holding `typed`, or a terminal that will be typed `typed`. */
function keyboard(typed: string, isTTY = false) {
  const setRawMode = jest.fn();
  const stream = Object.assign(new PassThrough(), { isTTY, setRawMode });
  stream.end(typed);
  return { stream, setRawMode };
}

async function run(
  args: readonly string[],
  options: {
    url?: string | undefined;
    typed?: string;
    isTTY?: boolean;
    database?: ReturnType<typeof store>;
  } = {},
) {
  const database = options.database ?? store();
  const input = keyboard(options.typed ?? `${PASSWORD}\n`, options.isTTY);
  const output = sink();
  const error = sink();
  const code = await runAccountCommand(
    args,
    'url' in options ? options.url : LOCAL,
    { input: input.stream, output: output.stream, error: error.stream },
    database.connect,
  );
  return {
    code,
    output: output.text(),
    error: error.text(),
    database,
    setRawMode: input.setRawMode,
  };
}

describe('account:create', () => {
  it('creates the account from a piped password, without printing it', async () => {
    const result = await run(ADMIN);

    expect(result.code).toBe(0);
    expect(result.output).toBe('ACCOUNT_CREATED username=admin role=ADMIN\n');
    const { data } = result.database.create.mock.calls[0][0];
    expect([data.username, data.role]).toEqual(['admin', 'ADMIN']);
    expect(await verifyPassword(PASSWORD, data.passwordHash)).toBe(true);
    expect(result.output + result.error).not.toContain(PASSWORD);
    expect(result.output + result.error).not.toContain(data.passwordHash);
  });

  it('asks twice on a terminal, with the typing hidden', async () => {
    const result = await run(['--username=ana', '--role=STUDENT'], {
      typed: `${PASSWORD}\r${PASSWORD}\r`,
      isTTY: true,
    });

    expect(result.code).toBe(0);
    expect(result.error).toContain('Password: ');
    expect(result.error).toContain('Again: ');
    expect(result.output + result.error).not.toContain(PASSWORD);
    expect(result.setRawMode.mock.calls).toEqual([[true], [false]]);
  });

  it.each([
    ['two different passwords', `${PASSWORD}\r${PASSWORD}!\r`, 'differ'],
    ['Ctrl+C', '\u0003', 'No password given'],
    [
      'the up arrow instead of typing again',
      `${PASSWORD}\r\u001b[A\r`,
      'No password given',
    ],
  ])('writes nothing on %s at the terminal', async (_label, typed, said) => {
    const result = await run(ADMIN, { typed, isTTY: true });

    expect(result.code).toBe(1);
    expect(result.error).toContain(said);
    expect(result.database.connect).not.toHaveBeenCalled();
  });

  const USAGE = 'Usage: account:create -- --username';

  it.each([
    ['no options', [], {}, USAGE],
    ['no role', ['--username', 'ana'], {}, '--role must be ADMIN'],
    ['another role', ['--username=ana', '--role=ROOT'], {}, '--role must be'],
    ['a short username', ['--username=a', '--role=ADMIN'], {}, '--username'],
    ['a password option', [...ADMIN, `--password=${PASSWORD}`], {}, USAGE],
    ['a loose argument', [...ADMIN, PASSWORD], {}, USAGE],
    [
      'a remote database',
      ADMIN,
      { url: 'postgresql://nina:secret@db.example.com/nina' },
      'on this machine',
    ],
    ['no database', ADMIN, { url: undefined }, 'on this machine'],
    ['a short password', ADMIN, { typed: 'too short\n' }, '15 to 128'],
    ['no password', ADMIN, { typed: '' }, 'No password given'],
  ])('refuses %s before connecting', async (_label, args, options, said) => {
    const result = await run(args, options);

    expect(result.code).toBe(1);
    expect(result.error).toContain(said);
    expect(result.output).toBe('');
    expect(result.error).not.toContain(PASSWORD);
    expect(result.error).not.toContain('secret');
    expect(result.database.connect).not.toHaveBeenCalled();
  });

  it('says that the username is taken', async () => {
    const result = await run(ADMIN, { database: store({ code: 'P2002' }) });

    expect(result.code).toBe(1);
    expect(result.error).toContain('An account named admin already exists');
    expect(result.output).toBe('');
  });

  it.each([
    ['code', { code: 'P1001', message: LOCAL }],
    ['errorCode', { errorCode: 'P1001', message: LOCAL }],
  ])(
    'tells only the %s of another database failure',
    async (_name, failure) => {
      const result = await run(ADMIN, { database: store(failure) });

      expect(result.code).toBe(1);
      expect(result.error).toContain('Account not created (P1001)');
      expect(result.error).not.toContain(LOCAL);
    },
  );
});
