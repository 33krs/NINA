import type { Express } from 'express';
import type { PrismaService } from '../../prisma/prisma.service';
import {
  AccessCredentialService,
  type AccessCredentialConfig,
} from '../auth/access-credential.service';
import { SessionService } from '../auth/session.service';
import { SimulationAccessPolicy } from './simulation-access-policy';
import { SimulatedPatientPostgresReader } from './simulated-patient-reader';
import {
  SimulationOperations,
  type SimulationPatientClassifier,
  type SimulationRecordStore,
} from './simulation-operations';
import {
  createSimulationHttpHandlers,
  type SimulationHttpConfig,
} from './simulation-http';

export interface SimulationMountConfig extends SimulationHttpConfig {
  readonly accessCredentialConfig: AccessCredentialConfig;
}

/** Mount only these exact simulation routes before other body parsers. */
export function mountSimulationRoutes(
  app: Express,
  prisma: PrismaService,
  config: SimulationMountConfig,
  classifier: SimulationPatientClassifier,
  records: SimulationRecordStore,
): void {
  const sessions = new SessionService(prisma);
  const access = new AccessCredentialService(
    sessions,
    config.accessCredentialConfig,
  );
  const patients = new SimulatedPatientPostgresReader({
    list: (query) => prisma.$queryRaw(query),
    find: (query) => prisma.$queryRaw(query),
  });
  const operations = new SimulationOperations(
    new SimulationAccessPolicy(access),
    patients,
    records,
    classifier,
  );
  const handlers = createSimulationHttpHandlers(operations, config);
  app.post(/^\/simulation\/patients\/list$/, handlers.listPatients);
  app.post(/^\/simulation\/patients\/classify$/, handlers.classify);
  app.post(/^\/simulation\/immunizations\/list$/, handlers.listImmunizations);
  app.post(/^\/simulation\/immunizations\/register$/, handlers.register);
}
