import { Controller, Get } from '@nestjs/common';
import { CLINICAL_ROLES, Roles } from '../auth/access-boundary';
import { VACCINES } from './vaccine-catalog';

/** The catalogue a vaccine is searched in; it is short, so it is sent whole. */
@Controller('vaccines')
@Roles(...CLINICAL_ROLES)
export class VaccinesController {
  @Get()
  list() {
    return VACCINES;
  }
}
