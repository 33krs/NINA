import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import {
  SimulatedImmunizationPostgresRepository,
  type SimulatedImmunizationDatabase,
} from './simulated-immunization-postgres';
import { SimulatedImmunizationStore } from './simulated-immunization-store';

/** The Prisma adapter of the repository; every query runs parameterized. */
export function createSimulatedImmunizationDatabase(
  prisma: PrismaService,
): SimulatedImmunizationDatabase {
  return {
    query: (query) => prisma.$queryRaw(query),
    transaction: (work) =>
      prisma.$transaction((tx) =>
        work({
          execute: (query) => tx.$executeRaw(query),
          queryPatient: (query) => tx.$queryRaw(query),
          queryPayloadPatient: (query) => tx.$queryRaw(query),
          queryRecord: (query) => tx.$queryRaw(query),
        }),
      ),
  };
}

@Module({
  imports: [PrismaModule],
  providers: [
    {
      provide: SimulatedImmunizationPostgresRepository,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) =>
        new SimulatedImmunizationPostgresRepository(
          createSimulatedImmunizationDatabase(prisma),
        ),
    },
    {
      provide: SimulatedImmunizationStore,
      inject: [SimulatedImmunizationPostgresRepository],
      useFactory: (repository: SimulatedImmunizationPostgresRepository) =>
        new SimulatedImmunizationStore(repository),
    },
  ],
  exports: [
    SimulatedImmunizationPostgresRepository,
    SimulatedImmunizationStore,
  ],
})
export class SimulatedImmunizationModule {}
