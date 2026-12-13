/* global __dirname */
import { describe, expect, it } from '@jest/globals';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const PRISMA = join(__dirname, '../../../prisma');
const INDEX = 'Encounter_appointmentId_linked_key';

// One appointment, one encounter, enforced by the database. Prisma cannot
// express a partial unique index, and a plain `@unique` on the foreign key would
// turn `Appointment.encounters` into a one-to-one relation, so the rule lives in
// a migration and `schema.prisma` must not declare it. This guard runs in the
// ordinary suite; `encounter-appointment-index.db.spec.ts` proves the behavior
// against a real database.
describe('encounter uniqueness per appointment', () => {
  const schema = readFileSync(join(PRISMA, 'schema.prisma'), 'utf8');
  const sql = readdirSync(join(PRISMA, 'migrations'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((name) =>
      readFileSync(join(PRISMA, 'migrations', name, 'migration.sql'), 'utf8'),
    )
    .join('\n')
    // Comments (the duplicates query and the rollback, for two) do not run.
    .replace(/^\s*--.*$/gm, '');

  it('declares no unique on Encounter.appointmentId in the Prisma schema', () => {
    const model = /model Encounter \{[^}]*\}/.exec(schema)?.[0] ?? '';
    const code = model.replace(/^\s*\/\/.*$/gm, '');

    expect(code).toContain('appointmentId');
    expect(code).not.toMatch(/@unique|@@unique/);
  });

  it('keeps many encounters per appointment as the shape of the relation', () => {
    const model = /model Appointment \{[^}]*\}/.exec(schema)?.[0] ?? '';

    expect(model).toMatch(/^\s*encounters\s+Encounter\[\]/m);
  });

  it('creates a partial unique index that skips encounters without an appointment', () => {
    expect(sql).toMatch(
      new RegExp(
        `CREATE UNIQUE INDEX "${INDEX}"\\s+ON "Encounter"\\("appointmentId"\\)\\s+WHERE "appointmentId" IS NOT NULL;`,
      ),
    );
  });

  it('never drops or renames the index in a later migration', () => {
    const touch = (verb: string) =>
      new RegExp(
        `${verb}\\s+(?:CONCURRENTLY\\s+)?(?:IF\\s+EXISTS\\s+)?(?:"?public"?\\.)?"${INDEX}"`,
        'gi',
      );
    const lastAt = (re: RegExp) =>
      Math.max(-1, ...[...sql.matchAll(re)].map((match) => match.index));
    const created = lastAt(
      new RegExp(`CREATE\\s+UNIQUE\\s+INDEX\\s+"${INDEX}"`, 'gi'),
    );

    expect(created).toBeGreaterThan(-1);
    expect(lastAt(touch('DROP\\s+INDEX'))).toBeLessThan(created);
    expect(lastAt(touch('ALTER\\s+INDEX'))).toBe(-1);
  });
});
