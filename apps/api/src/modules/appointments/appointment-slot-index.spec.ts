/* global __dirname */
import { describe, expect, it } from '@jest/globals';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const PRISMA = join(__dirname, '../../../prisma');
const FULL = 'Appointment_professionalId_startTime_endTime_key';
const ACTIVE = 'Appointment_professionalId_startTime_endTime_active_key';

// Decision D9: a cancelled appointment must not hold its exact slot. Prisma
// cannot express a partial unique index, so the rule lives in a migration, and
// `schema.prisma` must not declare `@@unique` again: Prisma would recreate the
// full index and the bug would return. This guard runs in the ordinary suite;
// `appointments.live.spec.ts` proves the behavior against a real database.
describe('appointment slot uniqueness', () => {
  const sql = readdirSync(join(PRISMA, 'migrations'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((name) =>
      readFileSync(join(PRISMA, 'migrations', name, 'migration.sql'), 'utf8'),
    )
    .join('\n')
    // Comments (the rollback steps, for one) are not part of what runs.
    .replace(/^\s*--.*$/gm, '');

  it('declares no unique on the Appointment model in the Prisma schema', () => {
    const schema = readFileSync(join(PRISMA, 'schema.prisma'), 'utf8');
    const model = /model Appointment \{[^}]*\}/.exec(schema)?.[0] ?? '';

    expect(model).toContain('professionalId');
    // A declaration, not a comment that explains why there is none.
    expect(model).not.toMatch(/^\s*@@unique\(/m);
  });

  it('never drops or renames the partial index in a later migration', () => {
    const touch = (verb: string) =>
      new RegExp(
        `${verb}\\s+(?:CONCURRENTLY\\s+)?(?:IF\\s+EXISTS\\s+)?(?:"?public"?\\.)?"${ACTIVE}"`,
        'gi',
      );
    const lastAt = (re: RegExp) =>
      Math.max(-1, ...[...sql.matchAll(re)].map((match) => match.index));
    const created = lastAt(
      new RegExp(`CREATE\\s+UNIQUE\\s+INDEX\\s+"${ACTIVE}"`, 'gi'),
    );

    expect(lastAt(touch('DROP\\s+INDEX'))).toBeLessThan(created);
    expect(lastAt(touch('ALTER\\s+INDEX'))).toBe(-1);
  });

  it('ends with the full index dropped and a partial one that skips CANCELLED', () => {
    expect(sql.lastIndexOf(`DROP INDEX "${FULL}"`)).toBeGreaterThan(
      sql.lastIndexOf(`CREATE UNIQUE INDEX "${FULL}"`),
    );
    expect(sql).toMatch(
      new RegExp(
        `CREATE UNIQUE INDEX "${ACTIVE}"[^;]*\\("professionalId", "startTime", "endTime"\\)[^;]*WHERE "status" <> 'CANCELLED';`,
      ),
    );
  });
});
