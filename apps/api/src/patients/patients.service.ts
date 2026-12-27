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
import { chileDay } from '../common/calendar-day';
import type { ValidationDetail } from '../common/validation-exception';
import {
  identificationViolations,
  normalizeIdentification,
} from './patient-identification';
import { storedDiagnosis } from '../modules/encounters/diagnosis-catalog';
import { firstProblemsViolations } from '../modules/health-problems/health-problems';
import {
  backgroundContent,
  familyHistoryRows,
  isEmptyBackground,
  type BackgroundInput,
} from './patient-background';
import { gestationEdit, gestationViolations } from './patient-gestation';
import { insuranceEdit, insuranceViolations } from './patient-insurance';
import type { PatientListStatus } from './patient-status';
import { lockActivePatient, patientPassive } from './patient-write-lock';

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

// A list shows the active patients unless it asks for the passive ones or all.
const listedWhere = (status: PatientListStatus) =>
  status === 'ALL' ? SIMULATED : { ...SIMULATED, status };

// The unique indexes on Patient: the RUT (named so by the init migration) and
// the foreign document (country and number together).
const RUT_INDEX = 'Patient_rut_key';
const DOCUMENT_INDEX =
  'Patient_foreignDocumentCountry_foreignDocumentNumber_key';
const DOCUMENT_FIELDS = ['foreignDocumentCountry', 'foreignDocumentNumber'];

/**
 * Which unique index of Patient a write hit. Prisma reports it as the fields
 * (`['rut']`) or, for some clients, as its name; any other violation is none.
 */
function uniqueViolation(error: unknown): 'rut' | 'document' | null {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2002'
  )
    return null;
  const { modelName, target } = error.meta ?? {};
  if (modelName !== undefined && modelName !== 'Patient') return null;
  if (Array.isArray(target)) {
    if (target.length === 1 && target[0] === 'rut') return 'rut';
    if (
      target.length === DOCUMENT_FIELDS.length &&
      DOCUMENT_FIELDS.every((field) => target.includes(field))
    )
      return 'document';
    return null;
  }
  if (target === RUT_INDEX) return 'rut';
  if (target === DOCUMENT_INDEX) return 'document';
  return null;
}

function refuse(violations: ValidationDetail[]): never {
  throw new BadRequestException({
    message: violations.map((violation) => violation.message),
    details: violations,
  });
}

/** The background and the problems a patient is created with, as nested writes. */
function primaryRecord(
  background: BackgroundInput | undefined,
  problems: { code?: string; text?: string; startedOn?: string }[],
  today: string,
  recordedById: string | undefined,
) {
  const { familyHistory, ...texts } = backgroundContent(background ?? {});
  const recorded = !isEmptyBackground({ familyHistory, ...texts });
  if (!recorded && problems.length === 0) return {};
  if (recordedById === undefined)
    throw new Error('A primary record needs the account that wrote it');
  return {
    ...(recorded && {
      background: {
        create: {
          ...texts,
          updatedById: recordedById,
          familyHistory: { create: familyHistoryRows(familyHistory) },
        },
      },
    }),
    ...(problems.length > 0 && {
      healthProblems: {
        create: problems.map(({ startedOn, ...diagnosis }) => ({
          ...storedDiagnosis(diagnosis),
          startedOn: new Date(`${startedOn ?? today}T00:00:00.000Z`),
          recordedById,
        })),
      },
    }),
  };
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

  // The mother of a newborn without RUN is another simulated patient. The
  // database keeps her of the same kind too; this answers with a clear 400.
  private async assertSimulatedMother(motherId: string) {
    const mother = await this.prisma.patient.findUnique({
      where: { id: motherId, ...SIMULATED },
      select: { id: true },
    });
    if (!mother)
      throw new BadRequestException(
        apiError(
          ApiErrorCode.INVALID_MOTHER_REFERENCE,
          `Mother with id ${motherId} was not found`,
        ),
      );
  }

  /**
   * Stores a patient, with its background and active problems when they are
   * given: one statement of Prisma, so either everything is stored or nothing.
   * `recordedById` is who wrote them, and only they need it.
   */
  async create(input: CreatePatientDto, recordedById?: string) {
    const {
      dateOfBirth,
      background,
      problems = [],
      ...rest
    } = normalizeIdentification({
      ...input,
      identificationType: input.identificationType ?? 'RUN',
    });
    const born = new Date(dateOfBirth);
    const today = chileDay(new Date());
    const violations = [
      ...identificationViolations(rest),
      ...insuranceViolations(rest),
      ...gestationViolations(rest),
      ...firstProblemsViolations(
        problems,
        born.toISOString().slice(0, 10),
        today,
      ),
    ];
    if (violations.length) refuse(violations);
    if (rest.motherId !== undefined)
      await this.assertSimulatedMother(rest.motherId);
    const patientData = rest;
    if (patientData.familyId != null)
      await this.assertSimulatedFamily(patientData.familyId);
    return this.writeUniqueRut(() =>
      this.prisma.patient.create({
        data: {
          ...patientData,
          dateOfBirth: born,
          ...SIMULATED,
          ...primaryRecord(background, problems, today, recordedById),
        },
      }),
    );
  }

  // Patient.rut, and the foreign document, are unique across real and simulated
  // patients, so a repeated one is answered the same whichever kind holds it:
  // the message never says which.
  private async writeUniqueRut<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      const hit = uniqueViolation(error);
      if (hit === 'rut')
        throw new ConflictException(
          apiError(
            ApiErrorCode.PATIENT_RUT_TAKEN,
            'A patient with that RUT already exists',
          ),
        );
      if (hit === 'document')
        throw new ConflictException(
          apiError(
            ApiErrorCode.PATIENT_DOCUMENT_TAKEN,
            'A patient with that foreign document already exists',
          ),
        );
      throw error;
    }
  }

  // Every whitespace-separated term must match the RUT or a name, so a full
  // name finds its patient. The order ends in `id`, which keeps pages stable.
  async findAll({ search, page = 1, status = 'ACTIVE' }: ListPatientsQueryDto) {
    const terms = search?.trim().split(/\s+/).filter(Boolean) ?? [];
    const skip = (page - 1) * PATIENTS_PAGE_SIZE;
    const { items, total } =
      terms.length === 0
        ? await this.listPage(skip, status)
        : await this.searchPage(terms, skip, status);
    return paginated(items, { total, page, pageSize: PATIENTS_PAGE_SIZE });
  }

  // One snapshot, so a concurrent write cannot make the page and its total
  // disagree.
  private async listPage(skip: number, status: PatientListStatus) {
    const [items, total] = await this.prisma.$transaction(
      [
        this.prisma.patient.findMany({
          where: listedWhere(status),
          orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
          skip,
          take: PATIENTS_PAGE_SIZE,
        }),
        this.prisma.patient.count({ where: listedWhere(status) }),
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
  private searchPage(terms: string[], skip: number, status: PatientListStatus) {
    const matches = Prisma.join(
      terms.map(
        (term) => Prisma.sql`(strpos(lower(p."rut"), lower(${term})) > 0
          OR strpos(lower(unaccent(p."firstName")), lower(unaccent(${term}))) > 0
          OR strpos(lower(unaccent(p."lastName")), lower(unaccent(${term}))) > 0)`,
      ),
      ' AND ',
    );
    const statusFilter =
      status === 'ALL'
        ? Prisma.empty
        : Prisma.sql` AND p."status" = ${status}::"PatientStatus"`;
    const filter = Prisma.sql`FROM "Patient" p WHERE p."isSimulated" AND ${matches}${statusFilter}`;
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
    const current = await this.requireSimulated(id);
    // An early answer, before the family lookup. What makes the refusal atomic
    // with the write is the row lock taken below.
    if (current.status === 'PASSIVE') throw patientPassive();
    const {
      dateOfBirth,
      healthInsurance,
      fonasaTier,
      gestationalWeeksAtBirth,
      gestationalDaysAtBirth,
      ...patientData
    } = input;
    const insurance = insuranceEdit({ healthInsurance, fonasaTier });
    if (!('data' in insurance)) refuse(insurance.violations);
    const gestation = gestationEdit({
      gestationalWeeksAtBirth,
      gestationalDaysAtBirth,
    });
    if (!('data' in gestation)) refuse(gestation.violations);
    if (patientData.familyId != null)
      await this.assertSimulatedFamily(patientData.familyId);
    // A RUT given to a patient without RUN makes it a RUN patient: the mother
    // link and the foreign document no longer identify it.
    const becomesRun =
      patientData.rut !== undefined && current.identificationType !== 'RUN';
    return this.writeUniqueRut(() =>
      this.prisma.$transaction(async (tx) => {
        // FOR UPDATE, not SHARE: this transaction writes the row it locks, and
        // two share locks that both want to write would wait for each other.
        // Holding the row also keeps a passivation, and its reactivation, from
        // slipping between the status check and the write.
        await lockActivePatient(tx, id, { lock: 'UPDATE' });
        return tx.patient.update({
          where: { id, ...SIMULATED },
          data: {
            ...patientData,
            ...insurance.data,
            ...gestation.data,
            ...(becomesRun
              ? {
                  identificationType: 'RUN' as const,
                  motherId: null,
                  motherName: null,
                  motherRut: null,
                  foreignDocumentNumber: null,
                  foreignDocumentCountry: null,
                }
              : {}),
            ...(dateOfBirth === undefined
              ? {}
              : { dateOfBirth: new Date(dateOfBirth) }),
          },
        });
      }),
    );
  }

  // Idempotent: a patient already in the target status is returned as it is.
  // The write is guarded by the status it read, so two requests cannot both
  // flip it, and it takes the row lock that the writes of a patient wait on.
  private async changeStatus(id: string, status: 'ACTIVE' | 'PASSIVE') {
    const current = await this.requireSimulated(id);
    if (current.status !== status)
      await this.prisma.patient.updateMany({
        where: { id, ...SIMULATED, status: current.status },
        data: { status, statusChangedAt: new Date() },
      });
    return this.findOne(id);
  }

  passivate(id: string) {
    return this.changeStatus(id, 'PASSIVE');
  }

  reactivate(id: string) {
    return this.changeStatus(id, 'ACTIVE');
  }

  async remove(id: string) {
    await this.requireSimulated(id);
    return this.prisma.patient.delete({ where: { id, ...SIMULATED } });
  }
}
