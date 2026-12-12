import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { CreatePatientDto } from './dto/create-patient.dto';
import { ListPatientsQueryDto } from './dto/list-patients-query.dto';
import { UpdatePatientDto } from './dto/update-patient.dto';
import { PrismaService } from '../prisma/prisma.service';
import { ApiErrorCode, apiError } from '../common/api-error';
import { paginated } from '../common/paginated';

// Every role works only with simulated patients; real patients behave as absent.
const SIMULATED = { isSimulated: true } as const;

export const PATIENTS_PAGE_SIZE = 20;

// Prisma's `contains` hands the text to LIKE unescaped, so `%` and `_` would act
// as wildcards. Escaping them (and the escape character) makes a term literal.
const escapeLike = (term: string) => term.replace(/[\\%_]/g, '\\$&');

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

  // Every whitespace-separated term must match the RUT or a name, so a full
  // name finds its patient. The order ends in `id`, which keeps pages stable.
  async findAll({ search, page = 1 }: ListPatientsQueryDto) {
    const terms =
      search?.trim().split(/\s+/).filter(Boolean).map(escapeLike) ?? [];
    const where: Prisma.PatientWhereInput = {
      ...SIMULATED,
      ...(terms.length === 0
        ? {}
        : {
            AND: terms.map((term) => ({
              OR: [
                { rut: { contains: term, mode: 'insensitive' as const } },
                { firstName: { contains: term, mode: 'insensitive' as const } },
                { lastName: { contains: term, mode: 'insensitive' as const } },
              ],
            })),
          }),
    };
    // One snapshot, so a concurrent write cannot make the page and its total
    // disagree.
    const [items, total] = await this.prisma.$transaction(
      [
        this.prisma.patient.findMany({
          where,
          orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
          skip: (page - 1) * PATIENTS_PAGE_SIZE,
          take: PATIENTS_PAGE_SIZE,
        }),
        this.prisma.patient.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return paginated(items, { total, page, pageSize: PATIENTS_PAGE_SIZE });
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
