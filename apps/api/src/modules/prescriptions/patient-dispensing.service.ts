import { Injectable, NotFoundException } from '@nestjs/common';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { PrismaService } from '../../prisma/prisma.service';
import { LockedPharmacyDispensingService } from '../pharmacy/locked-pharmacy-dispensing.service';
import type { DispenseItemDto } from './dispense-item.dto';
import { findPrescription } from './prescriptions.service';

/**
 * A delivery asked from a patient's sheet: the prescription must be that
 * simulated patient's. Stock and the rest of the rules live in pharmacy.
 */
@Injectable()
export class PatientDispensingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dispensing: LockedPharmacyDispensingService,
  ) {}

  async dispense(
    patientId: string,
    prescriptionId: string,
    itemId: string,
    { quantity, eventId }: DispenseItemDto,
    dispensedById: string,
  ) {
    const patient = await this.prisma.patient.findUnique({
      where: { id: patientId, isSimulated: true },
      select: { id: true },
    });
    if (!patient)
      throw new NotFoundException(
        apiError(ApiErrorCode.PATIENT_NOT_FOUND, 'Patient not found'),
      );
    // A prescription never changes patient, so this needs no lock.
    const owned = await this.prisma.prescription.count({
      where: { id: prescriptionId, patientId },
    });
    if (!owned)
      throw new NotFoundException(
        apiError(ApiErrorCode.PRESCRIPTION_NOT_FOUND, 'Prescription not found'),
      );
    await this.dispensing.dispenseItem({
      prescriptionId,
      itemId,
      quantity,
      eventId,
      dispensedById,
    });
    return findPrescription(this.prisma, prescriptionId);
  }
}
