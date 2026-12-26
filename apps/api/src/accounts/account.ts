import process from 'node:process';
import { runAccountCommand } from './account-command';

/** `node dist/accounts/account --username <name> --role <role>`. */
void runAccountCommand(process.argv.slice(2), process.env.DATABASE_URL, {
  input: process.stdin,
  output: process.stdout,
  error: process.stderr,
}).then((code) => {
  process.exitCode = code;
});
