import {
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { PrismaService } from '../../prisma/prisma.service';
import { LockedPharmacyDispensingService } from '../pharmacy/locked-pharmacy-dispensing.service';
import type { DispenseItemDto } from './dispense-item.dto';
import type { DispatchDto } from './dispatch.dto';
import { PharmacyDispatchService } from '../pharmacy/pharmacy-dispatch.service';
import {
  findPrescription,
  PrescriptionsService,
} from './prescriptions.service';

/** The database refusals that the dispensing itself does not name. */
function refusalOf(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return error;
  // The same event sent at once to two prescriptions: the second one's insert.
  if (
    error.code === 'P2002' &&
    error.meta?.modelName === 'PrescriptionDispensing'
  )
    return new ConflictException(
      apiError(
        ApiErrorCode.DISPENSING_EVENT_MISMATCH,
        'Event ID belongs to another prescription',
      ),
    );
  // The transaction outlived its time, waiting for a lock as a rule. Should it
  // have committed anyway, sending the same event again answers without repeating.
  if (error.code === 'P2028')
    return new ServiceUnavailableException(
      apiError(
        ApiErrorCode.DISPENSING_SERVICE_UNAVAILABLE,
        'Dispensing service unavailable',
      ),
    );
  return error;
}

/**
 * A delivery asked from a patient's sheet: the prescription must be that
 * simulated patient's. Stock and the rest of the rules live in pharmacy.
 */
@Injectable()
export class PatientDispensingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dispensing: LockedPharmacyDispensingService,
    private readonly dispatches: PharmacyDispatchService,
    private readonly prescriptions: PrescriptionsService,
  ) {}

  /** The prescription must be that simulated patient's. */
  private async requireOwned(patientId: string, prescriptionId: string) {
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
  }

  /** Delivers the whole prescription at once, and answers what it became. */
  async dispatch(
    patientId: string,
    prescriptionId: string,
    { recipient, homeDelivery, ...body }: DispatchDto,
    dispensedById: string,
  ) {
    await this.requireOwned(patientId, prescriptionId);
    try {
      await this.dispatches.dispatch({
        ...body,
        prescriptionId,
        dispensedById,
        ...(recipient
          ? {
              recipient: {
                rut: recipient.rut,
                name: recipient.name,
                relationship: recipient.relationship,
              },
            }
          : {}),
        ...(homeDelivery
          ? {
              homeDelivery: {
                responsible: homeDelivery.responsible,
                at: new Date(homeDelivery.at),
              },
            }
          : {}),
      });
    } catch (error) {
      throw refusalOf(error);
    }
    return this.prescriptions.get(prescriptionId);
  }

  async dispense(
    patientId: string,
    prescriptionId: string,
    itemId: string,
    { quantity, eventId }: DispenseItemDto,
    dispensedById: string,
  ) {
    await this.requireOwned(patientId, prescriptionId);
    // A UUID means the same in any case, but the pharmacy matches it exactly:
    // repeat the stored spelling, or write the next one in lower case.
    const stored = await this.prisma.prescriptionDispensing.findFirst({
      where: { prescriptionId, id: { equals: eventId, mode: 'insensitive' } },
      select: { id: true },
    });
    try {
      await this.dispensing.dispenseItem({
        prescriptionId,
        itemId,
        quantity,
        eventId: stored?.id ?? eventId.toLowerCase(),
        dispensedById,
      });
    } catch (error) {
      throw refusalOf(error);
    }
    return findPrescription(this.prisma, prescriptionId);
  }
}
