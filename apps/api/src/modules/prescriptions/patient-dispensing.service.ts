import {
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { PrismaService } from '../../prisma/prisma.service';
import type { DispatchDto } from './dispatch.dto';
import { PharmacyDispatchService } from '../pharmacy/pharmacy-dispatch.service';
import {
  DispatchReversalService,
  type ReversalRequest,
} from '../pharmacy/dispatch-reversal.service';
import { PrescriptionsService } from './prescriptions.service';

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
 * A dispatch of a patient's prescription: it must be that simulated patient's.
 * Stock and the rest of the rules live in pharmacy.
 */
@Injectable()
export class PatientDispensingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatches: PharmacyDispatchService,
    private readonly prescriptions: PrescriptionsService,
    private readonly reversals: DispatchReversalService,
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

  /** Undoes the latest dispatch, and answers what the prescription became. */
  async reverse(patientId: string, request: ReversalRequest) {
    await this.requireOwned(patientId, request.prescriptionId);
    try {
      await this.reversals.reverse(request);
    } catch (error) {
      throw refusalOf(error);
    }
    return this.prescriptions.get(request.prescriptionId);
  }
}
