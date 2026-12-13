import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CreatePatientDto } from './dto/create-patient.dto';
import { ListPatientsQueryDto } from './dto/list-patients-query.dto';
import { UpdatePatientDto } from './dto/update-patient.dto';
import { PrismaService } from '../prisma/prisma.service';
import { ApiErrorCode, apiError } from '../common/api-error';
import { paginated } from '../common/paginated';

// Every role works only with simulated patients; real patients behave as absent.
const SIMULATED = { isSimulated: true } as const;

// The family a patient sheet shows. Every /families route is denied to all roles
// (D8), so the patient read carries these four fields and nothing else of it.
const FAMILY_FIELDS = {
  id: true,
  code: true,
  address: true,
  socialRiskLevel: true,
} as const;

export const PATIENTS_PAGE_SIZE = 20;

// The unique index on Patient.rut, which the init migration named so.
const RUT_INDEX = 'Patient_rut_key';

/**
 * Prisma reports the index it hit as the fields (`['rut']`) or, for some
 * clients, as its name. Any other unique violation is not a repeated RUT.
 */
function isRutViolation(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2002'
  )
    return false;
  const { modelName, target } = error.meta ?? {};
  if (modelName !== undefined && modelName !== 'Patient') return false;
  return Array.isArray(target)
    ? target.length === 1 && target[0] === 'rut'
    : target === RUT_INDEX;
}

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
    return this.writeUniqueRut(() =>
      this.prisma.patient.create({
        data: {
          ...patientData,
          dateOfBirth: new Date(dateOfBirth),
          ...SIMULATED,
        },
      }),
    );
  }

  // Patient.rut is unique across real and simulated patients, so a repeated RUT
  // is answered the same whichever kind holds it: the message never says which.
  private async writeUniqueRut<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (!isRutViolation(error)) throw error;
      throw new ConflictException(
        apiError(
          ApiErrorCode.PATIENT_RUT_TAKEN,
          'A patient with that RUT already exists',
        ),
      );
    }
  }

  // Every whitespace-separated term must match the RUT or a name, so a full
  // name finds its patient. The order ends in `id`, which keeps pages stable.
  async findAll({ search, page = 1 }: ListPatientsQueryDto) {
    const terms = search?.trim().split(/\s+/).filter(Boolean) ?? [];
    const skip = (page - 1) * PATIENTS_PAGE_SIZE;
    const { items, total } =
      terms.length === 0
        ? await this.listPage(skip)
        : await this.searchPage(terms, skip);
    return paginated(items, { total, page, pageSize: PATIENTS_PAGE_SIZE });
  }

  // One snapshot, so a concurrent write cannot make the page and its total
  // disagree.
  private async listPage(skip: number) {
    const [items, total] = await this.prisma.$transaction(
      [
        this.prisma.patient.findMany({
          where: SIMULATED,
          orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
          skip,
          take: PATIENTS_PAGE_SIZE,
        }),
        this.prisma.patient.count({ where: SIMULATED }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return { items, total };
  }

  // Prisma's `contains` cannot call `unaccent`, so a search resolves its page
  // of ids and its total in SQL and then reads the rows through Prisma, which
  // keeps the response shape of the plain list. The search text only ever
  // travels as a parameter, and all three reads share one snapshot.
  //
  // A term is matched with a plain substring test on folded, lower-cased text,
  // never with a LIKE pattern: `unaccent` turns a full-width `％` into a real
  // `%`, so a pattern built from folded text would become a wildcard.
  private searchPage(terms: string[], skip: number) {
    const matches = Prisma.join(
      terms.map(
        (term) => Prisma.sql`(strpos(lower(p."rut"), lower(${term})) > 0
          OR strpos(lower(unaccent(p."firstName")), lower(unaccent(${term}))) > 0
          OR strpos(lower(unaccent(p."lastName")), lower(unaccent(${term}))) > 0)`,
      ),
      ' AND ',
    );
    const filter = Prisma.sql`FROM "Patient" p WHERE p."isSimulated" AND ${matches}`;
    return this.prisma.$transaction(
      async (tx) => {
        const [{ total }] = await tx.$queryRaw<{ total: number }[]>(
          Prisma.sql`SELECT count(*)::int AS total ${filter}`,
        );
        const ids = (
          await tx.$queryRaw<{ id: string }[]>(
            Prisma.sql`SELECT p."id" ${filter}
              ORDER BY p."lastName" ASC, p."firstName" ASC, p."id" ASC
              LIMIT ${PATIENTS_PAGE_SIZE} OFFSET ${skip}`,
          )
        ).map(({ id }) => id);
        if (ids.length === 0) return { items: [], total };
        const rows = await tx.patient.findMany({ where: { id: { in: ids } } });
        const byId = new Map(rows.map((row) => [row.id, row]));
        return {
          items: ids.flatMap((id) => byId.get(id) ?? []),
          total,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  private patientNotFound(id: string) {
    return new NotFoundException(
      apiError(
        ApiErrorCode.PATIENT_NOT_FOUND,
        `Patient with id ${id} was not found`,
      ),
    );
  }

  // The existence check of update and remove: they never read the family.
  private async requireSimulated(id: string) {
    const patient = await this.prisma.patient.findUnique({
      where: { id, ...SIMULATED },
    });
    if (!patient) throw this.patientNotFound(id);
    return patient;
  }

  async findOne(id: string) {
    const patient = await this.prisma.patient.findUnique({
      where: { id, ...SIMULATED },
      include: { family: { select: FAMILY_FIELDS } },
    });
    if (!patient) throw this.patientNotFound(id);
    return patient;
  }

  async update(id: string, input: UpdatePatientDto) {
    await this.requireSimulated(id);
    const { dateOfBirth, ...patientData } = input;
    if (patientData.familyId != null)
      await this.assertSimulatedFamily(patientData.familyId);
    return this.writeUniqueRut(() =>
      this.prisma.patient.update({
        where: { id, ...SIMULATED },
        data: {
          ...patientData,
          ...(dateOfBirth === undefined
            ? {}
            : { dateOfBirth: new Date(dateOfBirth) }),
        },
      }),
    );
  }

  async remove(id: string) {
    await this.requireSimulated(id);
    return this.prisma.patient.delete({ where: { id, ...SIMULATED } });
  }
}
