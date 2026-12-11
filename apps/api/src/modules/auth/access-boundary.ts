import {
  createParamDecorator,
  SetMetadata,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import type { UserRole } from '@prisma/client';
import type { VerifiedAccessSession } from './access-credential.service';

/** Injection token for the dependencies the global access boundary needs. */
export const ACCESS_BOUNDARY = Symbol('ACCESS_BOUNDARY');

/** Without these dependencies, the boundary denies every non-public route. */
export interface AccessBoundaryDependencies {
  readonly verifier: {
    verifySession(token: unknown): Promise<VerifiedAccessSession | null>;
  };
  readonly admission: { allowsStateChange(request: unknown): boolean };
}

export const PUBLIC_ROUTE = 'nina:access-boundary:public';
export const ROUTE_ROLES = 'nina:access-boundary:roles';

/** Decision D1: every role works with simulated patients only. */
export const CLINICAL_ROLES = [
  'ADMIN',
  'INSTRUCTOR',
  'STUDENT',
] as const satisfies readonly UserRole[];

/** Admits anonymous GET requests to the decorated handler. */
export const Public = () => SetMetadata(PUBLIC_ROUTE, true);

/** Roles allowed after authentication; a route without roles is denied. */
export const Roles = (...roles: UserRole[]) =>
  SetMetadata(ROUTE_ROLES, Object.freeze([...roles]));

// A module-private key: headers and earlier middleware cannot forge it.
const VERIFIED_SESSION = Symbol('nina.verifiedAccessSession');

export function attachVerifiedSession(
  request: object,
  session: VerifiedAccessSession,
): void {
  (request as Record<symbol, unknown>)[VERIFIED_SESSION] = session;
}

export function verifiedSessionOf(
  request: unknown,
): VerifiedAccessSession | undefined {
  if (typeof request !== 'object' || request === null) return undefined;
  return (request as Record<symbol, VerifiedAccessSession | undefined>)[
    VERIFIED_SESSION
  ];
}

/** The session the access boundary verified for this request. */
export const CurrentAccount = createParamDecorator(
  (_data: unknown, context: ExecutionContext): VerifiedAccessSession => {
    const session = verifiedSessionOf(context.switchToHttp().getRequest());
    // Unreachable behind the guard; fail closed if a route skips it.
    if (!session) throw new UnauthorizedException();
    return session;
  },
);
