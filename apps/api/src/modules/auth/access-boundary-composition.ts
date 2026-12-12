import type { PrismaService } from '../../prisma/prisma.service';
import type { AccessBoundaryDependencies } from './access-boundary';
import { AccessCredentialService } from './access-credential.service';
import type { BrowserSessionCompositionConfig } from './browser-session-composition';
import { BrowserRequestPolicy } from './browser-request-policy';
import { SessionService } from './session.service';

/** Builds the guard dependencies from the same verifiers the browser session routes use. */
export function createAccessBoundary(
  prisma: PrismaService,
  config: Pick<
    BrowserSessionCompositionConfig,
    'accessCredentialConfig' | 'canonicalOrigin'
  >,
): AccessBoundaryDependencies {
  return {
    // Online verification: revocation and role changes apply to the next request.
    verifier: new AccessCredentialService(
      new SessionService(prisma),
      config.accessCredentialConfig,
    ),
    admission: new BrowserRequestPolicy(config.canonicalOrigin),
  };
}
