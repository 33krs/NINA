import process from 'node:process';
import console from 'node:console';
import { SimulatedImmunizationPostgresRepository } from '../modules/immunization/simulated-immunization-postgres';
import { createSimulatedImmunizationDatabase } from '../modules/immunization/simulated-immunization.module';
import { PharmacyDispatchService } from '../modules/pharmacy/pharmacy-dispatch.service';
import type { PharmacyLockService } from '../modules/pharmacy/pharmacy-lock.service';
import { PrismaService } from '../prisma/prisma.service';
import { buildSeedPlan } from './seed-plan';
import {
  SeedUsageError,
  assertLocalDatabaseUrl,
  parseSeedArgs,
} from './seed-options';
import {
  SeedIncompleteError,
  SeedRefusedError,
  writeSeed,
} from './seed-writer';

/** The seed runs alone on its database: it needs no Redis lock. */
const unlocked = {
  withPrescriptionLock: <T>(_id: string, work: () => Promise<T>) => work(),
} as Pick<PharmacyLockService, 'withPrescriptionLock'> as PharmacyLockService;

/**
 * Loads the twenty practice patients into a local database:
 * `node dist/seed/seed [--anchor YYYY-MM-DD]`. See the API README.
 */
async function main(): Promise<void> {
  const options = parseSeedArgs(process.argv.slice(2));
  assertLocalDatabaseUrl(process.env.DATABASE_URL);
  const prisma = new PrismaService();
  try {
    await prisma.$connect();
    const counts = await writeSeed(
      prisma,
      {
        dispatches: new PharmacyDispatchService(prisma, unlocked),
        immunizations: new SimulatedImmunizationPostgresRepository(
          createSimulatedImmunizationDatabase(prisma),
        ),
      },
      buildSeedPlan(options),
    );
    console.log(
      `SEED_COMPLETED ${Object.entries(counts)
        .map(([name, count]) => `${name}=${count}`)
        .join(' ')}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((error: unknown) => {
  if (
    error instanceof SeedUsageError ||
    error instanceof SeedRefusedError ||
    error instanceof SeedIncompleteError
  )
    console.error(error.message);
  else if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
  )
    // Database driver errors can quote connection details: only the code.
    console.error(`Seed failed (${error.code})`);
  else
    console.error(
      `Seed failed: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
  process.exitCode = 1;
});
