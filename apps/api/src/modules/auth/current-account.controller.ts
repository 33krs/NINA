import { Controller, Get, Header } from '@nestjs/common';
import type { UserRole } from '@prisma/client';
import type { VerifiedAccessSession } from './access-credential.service';
import { CLINICAL_ROLES, CurrentAccount, Roles } from './access-boundary';

/** What the browser may know about its own session account. */
export interface CurrentAccountView {
  readonly id: string;
  readonly username: string;
  readonly role: UserRole;
}

@Controller('auth')
@Roles(...CLINICAL_ROLES)
export class CurrentAccountController {
  /** The account of the verified session. Session ids and auth versions stay on the server. */
  @Get('me')
  @Header('Cache-Control', 'no-store')
  me(@CurrentAccount() session: VerifiedAccessSession): CurrentAccountView {
    const { id, username, role } = session.account;
    return { id, username, role };
  }
}
