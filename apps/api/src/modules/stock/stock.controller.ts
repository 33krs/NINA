import { Controller, Get } from '@nestjs/common';
import { CLINICAL_ROLES, Roles } from '../auth/access-boundary';
import { StockService } from './stock.service';

@Controller('stock')
@Roles(...CLINICAL_ROLES)
export class StockController {
  constructor(private readonly stock: StockService) {}

  @Get()
  list() {
    return this.stock.list();
  }
}
