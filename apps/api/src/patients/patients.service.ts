import {
  BadRequestException,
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
  // travels as a parameter. All three reads share one snapshot.
  private searchPage(terms: string[], skip: number) {
    const matches = Prisma.join(
      terms.map((term) => {
        const pattern = `%${term}%`;
        return Prisma.sql`(p."rut" ILIKE ${pattern}
          OR unaccent(p."firstName") ILIKE unaccent(${pattern})
          OR unaccent(p."lastName") ILIKE unaccent(${pattern}))`;
      }),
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
