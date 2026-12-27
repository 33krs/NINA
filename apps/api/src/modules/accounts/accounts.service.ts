import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type UserRole } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { paginated } from '../../common/paginated';
import { PrismaService } from '../../prisma/prisma.service';
import { hashPassword } from '../auth/password-hash';
import type { CreateAccountDto } from './account.dto';

export const ACCOUNTS_PAGE_SIZE = 20;

/** What a manager sees of an account: never its password hash. */
const ACCOUNT_VIEW = {
  id: true,
  username: true,
  role: true,
  createdAt: true,
} as const;

/** The accounts each role manages; a student reaches none of this. */
const MANAGED_ROLES: Record<UserRole, UserRole[]> = {
  ADMIN: ['STUDENT', 'INSTRUCTOR'],
  INSTRUCTOR: ['STUDENT'],
  STUDENT: [],
};

const failedWith = (error: unknown, code: string) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;

@Injectable()
export class AccountsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The newest first, so an account just created is on the first page. */
  async list(viewer: UserRole, page: number) {
    const where = { role: { in: MANAGED_ROLES[viewer] } };
    const [accounts, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: ACCOUNT_VIEW,
        orderBy: [{ createdAt: 'desc' }, { username: 'asc' }],
        skip: (page - 1) * ACCOUNTS_PAGE_SIZE,
        take: ACCOUNTS_PAGE_SIZE,
      }),
      this.prisma.user.count({ where }),
    ]);
    return paginated(accounts, {
      total,
      page,
      pageSize: ACCOUNTS_PAGE_SIZE,
    });
  }

  /** The role is fixed here: instructors and administrators come from the command. */
  async createStudent({ username, password }: CreateAccountDto) {
    const passwordHash = await hashPassword(password);
    try {
      return await this.prisma.user.create({
        data: { username, passwordHash, role: 'STUDENT' },
        select: ACCOUNT_VIEW,
      });
    } catch (error) {
      if (failedWith(error, 'P2002'))
        throw new ConflictException(
          apiError(
            ApiErrorCode.ACCOUNT_USERNAME_TAKEN,
            'That user name is taken',
          ),
        );
      throw error;
    }
  }

  /**
   * Only an administrator reaches this. A new `authVersion` ends every session
   * of the account; an administrator's own kind cannot be changed here.
   */
  async setPassword(id: string, password: string) {
    const passwordHash = await hashPassword(password);
    try {
      return await this.prisma.user.update({
        where: { id, role: { in: MANAGED_ROLES.ADMIN } },
        data: { passwordHash, authVersion: { increment: 1 } },
        select: ACCOUNT_VIEW,
      });
    } catch (error) {
      if (failedWith(error, 'P2025'))
        throw new NotFoundException(
          apiError(ApiErrorCode.ACCOUNT_NOT_FOUND, 'Account not found'),
        );
      throw error;
    }
  }
}
