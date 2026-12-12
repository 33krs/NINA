import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CreatePatientDto } from './dto/create-patient.dto';
import { UpdatePatientDto } from './dto/update-patient.dto';
import { PrismaService } from '../prisma/prisma.service';
import { ApiErrorCode, apiError } from '../common/api-error';

// Every role works only with simulated patients; real patients behave as absent.
const SIMULATED = { isSimulated: true } as const;

@Injectable()
export class PatientsService {
  constructor(private readonly prisma: PrismaService) {}

  // A patient links only to a family of the same kind. The database enforces it
  // too; this check answers with a clear 400 instead of a constraint failure.
  // A real family gets the same answer as a missing one. An explicit null is not
  // a link, so it is stored as before (it unlinks the patient on update).
  private async assertSimulatedFamily(familyId: string) {
    const family = await this.prisma.family.findUnique({
      where: { id: familyId, ...SIMULATED },
      select: { id: true },
    });
    if (!family) {
      throw new BadRequestException(
        apiError(
          ApiErrorCode.INVALID_FAMILY_REFERENCE,
          `Family with id ${familyId} was not found`,
        ),
      );
    }
  }

  async create(input: CreatePatientDto) {
    const { dateOfBirth, ...patientData } = input;
    if (patientData.familyId != null)
      await this.assertSimulatedFamily(patientData.familyId);
    return this.prisma.patient.create({
      data: {
        ...patientData,
        dateOfBirth: new Date(dateOfBirth),
        ...SIMULATED,
      },
    });
  }

  findAll() {
    return this.prisma.patient.findMany({ where: SIMULATED });
  }

  async findOne(id: string) {
    const patient = await this.prisma.patient.findUnique({
      where: { id, ...SIMULATED },
    });
    if (!patient) {
      throw new NotFoundException(
        apiError(
          ApiErrorCode.PATIENT_NOT_FOUND,
          `Patient with id ${id} was not found`,
        ),
      );
    }
    return patient;
  }

  async update(id: string, input: UpdatePatientDto) {
    await this.findOne(id);
    const { dateOfBirth, ...patientData } = input;
    if (patientData.familyId != null)
      await this.assertSimulatedFamily(patientData.familyId);
    return this.prisma.patient.update({
      where: { id, ...SIMULATED },
      data: {
        ...patientData,
        ...(dateOfBirth === undefined
          ? {}
          : { dateOfBirth: new Date(dateOfBirth) }),
      },
    });
  }

  async remove(id: string) {
    await this.findOne(id);
    return this.prisma.patient.delete({ where: { id, ...SIMULATED } });
  }
}
