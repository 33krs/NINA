import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { PageQueryDto } from '../../common/page-query';
import type { VerifiedAccessSession } from '../auth/access-credential.service';
import { CurrentAccount, Roles } from '../auth/access-boundary';
import {
  CreateAccountDto,
  CreateCourseDto,
  ProposeCourseDto,
  SetPasswordDto,
} from './account.dto';
import { AccountsService } from './accounts.service';

@Controller('accounts')
@Roles('ADMIN', 'INSTRUCTOR')
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(
    @Query() query: PageQueryDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.accounts.list(session.account.role, query.page ?? 1);
  }

  @Post()
  create(@Body() dto: CreateAccountDto) {
    return this.accounts.createStudent(dto);
  }

  @Post('course-proposal')
  @HttpCode(200)
  proposeCourse(@Body() dto: ProposeCourseDto) {
    return this.accounts.proposeCourse(dto.names);
  }

  @Post('course')
  createCourse(@Body() dto: CreateCourseDto) {
    return this.accounts.createCourse(dto);
  }

  @Put(':id/password')
  @Roles('ADMIN')
  setPassword(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetPasswordDto,
  ) {
    return this.accounts.setPassword(id, dto.password);
  }
}
