import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { PageQueryDto } from '../../common/page-query';
import type { VerifiedAccessSession } from '../auth/access-credential.service';
import { CLINICAL_ROLES, CurrentAccount, Roles } from '../auth/access-boundary';
import {
  ClosePrescriptionDto,
  RejectPrescriptionDto,
} from './close-prescription.dto';
import {
  CreatePaperPrescriptionDto,
  CreatePrescriptionDto,
} from './create-prescription.dto';
import { DispatchDto } from './dispatch.dto';
import { ListPrescriptionsQueryDto } from './list-prescriptions-query.dto';
import { ReverseDispatchDto } from './reverse-dispatch.dto';
import { PatientDispensingService } from './patient-dispensing.service';
import { PrescriptionsService } from './prescriptions.service';

@Controller('medications')
@Roles(...CLINICAL_ROLES)
export class MedicationsController {
  constructor(private readonly prescriptions: PrescriptionsService) {}

  @Get()
  list() {
    return this.prescriptions.catalog();
  }

  @Get('depleted')
  depleted() {
    return this.prescriptions.depleted();
  }
}

/** The queue of pharmacy. */
@Controller('prescriptions')
@Roles(...CLINICAL_ROLES)
export class PrescriptionsController {
  constructor(private readonly prescriptions: PrescriptionsService) {}

  @Get()
  list(@Query() query: ListPrescriptionsQueryDto) {
    return this.prescriptions.queue(query);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.prescriptions.get(id);
  }

  @Get(':id/dispatch-options')
  dispatchOptions(@Param('id', ParseUUIDPipe) id: string) {
    return this.prescriptions.dispatchOptions(id);
  }
}

@Controller('patients/:patientId/prescriptions')
@Roles(...CLINICAL_ROLES)
export class PatientPrescriptionsController {
  constructor(
    private readonly prescriptions: PrescriptionsService,
    private readonly dispensing: PatientDispensingService,
  ) {}

  @Get()
  list(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Query() { page }: PageQueryDto,
  ) {
    return this.prescriptions.listForPatient(patientId, page);
  }

  @Post()
  prescribe(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Body() dto: CreatePrescriptionDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.prescriptions.prescribe(patientId, dto, session.account.id);
  }

  @Post('paper')
  registerFromPaper(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Body() dto: CreatePaperPrescriptionDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.prescriptions.registerFromPaper(
      patientId,
      dto,
      session.account.id,
    );
  }

  @Post(':prescriptionId/dispatches')
  dispatch(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Param('prescriptionId', ParseUUIDPipe) prescriptionId: string,
    @Body() dto: DispatchDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.dispensing.dispatch(
      patientId,
      prescriptionId,
      dto,
      session.account.id,
    );
  }

  @Post(':prescriptionId/dispatches/:dispatchId/reversal')
  reverse(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Param('prescriptionId', ParseUUIDPipe) prescriptionId: string,
    @Param('dispatchId', ParseUUIDPipe) dispatchId: string,
    @Body() { reason }: ReverseDispatchDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.dispensing.reverse(patientId, {
      prescriptionId,
      dispensingId: dispatchId,
      reason,
      reversedById: session.account.id,
    });
  }

  @Post(':prescriptionId/cancel')
  @HttpCode(200)
  cancel(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Param('prescriptionId', ParseUUIDPipe) prescriptionId: string,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.prescriptions.cancel(
      patientId,
      prescriptionId,
      session.account.id,
    );
  }

  @Post(':prescriptionId/close')
  @HttpCode(200)
  close(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Param('prescriptionId', ParseUUIDPipe) prescriptionId: string,
    @Body() { reason }: ClosePrescriptionDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.prescriptions.close(
      patientId,
      prescriptionId,
      reason,
      session.account.id,
    );
  }

  @Post(':prescriptionId/reject')
  @HttpCode(200)
  reject(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Param('prescriptionId', ParseUUIDPipe) prescriptionId: string,
    @Body() { reason }: RejectPrescriptionDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.prescriptions.reject(
      patientId,
      prescriptionId,
      reason,
      session.account.id,
    );
  }
}
