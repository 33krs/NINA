import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { CLINICAL_ROLES, Roles } from '../auth/access-boundary';
import { HistoryQueryDto } from './history-query.dto';
import { StockService } from './stock.service';

@Controller('stock')
@Roles(...CLINICAL_ROLES)
export class StockController {
  constructor(private readonly stock: StockService) {}

  @Get()
  list() {
    return this.stock.list();
  }

  @Get(':medicationId/history')
  history(
    @Param('medicationId', ParseUUIDPipe) medicationId: string,
    @Query() query: HistoryQueryDto,
  ) {
    return this.stock.history(medicationId, query);
  }
}
