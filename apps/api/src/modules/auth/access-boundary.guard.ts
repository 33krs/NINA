import {
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole } from '@prisma/client';
import type { VerifiedAccessSession } from './access-credential.service';
import {
  ACCESS_BOUNDARY,
  PUBLIC_ROUTE,
  ROUTE_ROLES,
  attachVerifiedSession,
  type AccessBoundaryDependencies,
} from './access-boundary';
import { BrowserSessionCookieReader } from './browser-session-cookie-reader';

const SAFE_METHODS = new Set(['GET', 'HEAD']);

/**
 * Global fail-closed boundary: verified browser session, then route roles,
 * then same-origin admission for state changes.
 */
@Injectable()
export class AccessBoundaryGuard implements CanActivate {
  private readonly cookies = new BrowserSessionCookieReader();

  constructor(
    private readonly reflector: Reflector,
    @Optional()
    @Inject(ACCESS_BOUNDARY)
    private readonly boundary?: AccessBoundaryDependencies,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') throw new UnauthorizedException();
    const request = context.switchToHttp().getRequest<{ method?: unknown }>();
    const targets = [context.getHandler(), context.getClass()];

    // Public covers GET only; automatic HEAD handling stays protected.
    if (
      request.method === 'GET' &&
      this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, targets) === true
    )
      return true;

    if (!this.boundary) throw new UnauthorizedException();
    const token = this.cookies.read(request)?.accessToken;
    if (!token) throw new UnauthorizedException();

    let session: VerifiedAccessSession | null = null;
    try {
      session = await this.boundary.verifier.verifySession(token);
    } catch {
      session = null;
    }
    if (!session) throw new UnauthorizedException();

    const roles = this.reflector.getAllAndOverride<
      readonly UserRole[] | undefined
    >(ROUTE_ROLES, targets);
    if (!roles?.includes(session.account.role)) throw new ForbiddenException();

    if (
      !SAFE_METHODS.has(request.method as string) &&
      !this.boundary.admission.allowsStateChange(request)
    )
      throw new ForbiddenException();

    attachVerifiedSession(request, session);
    return true;
  }
}
