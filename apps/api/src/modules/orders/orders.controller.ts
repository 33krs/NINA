import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import type { VerifiedAccessSession } from '../auth/access-credential.service';
import { CLINICAL_ROLES, CurrentAccount, Roles } from '../auth/access-boundary';
import { ListOrdersQueryDto } from './list-orders-query.dto';
import {
  AnnulOrderDto,
  CreateOrderDto,
  OrderVersionDto,
  ReplaceOrderDto,
} from './order.dto';
import { OrdersService } from './orders.service';

@Controller('orders')
@Roles(...CLINICAL_ROLES)
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  create(
    @Body() dto: CreateOrderDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.orders.create(dto, session.account.id);
  }

  @Get()
  list(@Query() query: ListOrdersQueryDto) {
    return this.orders.list(query);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.get(id);
  }

  @Put(':id')
  replace(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReplaceOrderDto,
  ) {
    return this.orders.replace(id, dto);
  }

  @Post(':id/submission')
  submit(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: OrderVersionDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.orders.submit(id, dto, session.account.id);
  }

  @Post(':id/annulment')
  annul(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AnnulOrderDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.orders.annul(id, dto, session.account.id);
  }
}
