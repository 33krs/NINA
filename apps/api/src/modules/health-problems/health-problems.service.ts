import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { chileDay } from '../../common/calendar-day';
import { paginated } from '../../common/paginated';
import type { ValidationDetail } from '../../common/validation-exception';
import { lockActivePatient } from '../../patients/patient-write-lock';
import { ageInYears } from '../health-controls/health-control-definitions';
import { PrismaService } from '../../prisma/prisma.service';
import {
  HEALTH_PROBLEMS_PAGE_SIZE,
  addProblemViolations,
  dayOf,
  healthProblemView,
  resolveProblemViolations,
} from './health-problems';
import { storedDiagnosis } from '../encounters/diagnosis-catalog';
import { gesGuarantees } from './ges';
import { patientRisk } from './patient-risk';

const ROW_SELECT = {
  id: true,
  code: true,
  text: true,
  status: true,
  startedOn: true,
  resolvedOn: true,
} as const;

function refuse(violations: ValidationDetail[]): never {
  throw new BadRequestException({
    message: violations.map((violation) => violation.message),
    details: violations,
  });
}

/** A DATE column is written as midnight UTC of the day. */
const dayDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

/**
 * Health problems of simulated patients (docs/health-problems.md). A problem
 * is added and then resolved; it is never edited or deleted, so a resolved
 * one stays as history.
 */
@Injectable()
export class HealthProblemsService {
  constructor(private readonly prisma: PrismaService) {}

  async add(
    patientId: string,
    input: { code?: string; text?: string; startedOn?: string },
    recordedById: string,
    now = new Date(),
  ) {
    const today = chileDay(now);
    const violations = addProblemViolations(input, today);
    if (violations.length) refuse(violations);

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        // First, so a passivation waits for this write or is seen by it. It
        // also answers 404 for a missing or real patient, and holds the
        // patient row, so the birth day read next cannot change under us.
        await lockActivePatient(tx, patientId);
        const patient = await tx.patient.findUnique({
          where: { id: patientId },
          select: { dateOfBirth: true },
        });
        const startedOn = input.startedOn ?? today;
        // Both are YYYY-MM-DD, so comparing the text compares the days.
        if (patient && startedOn < dayOf(patient.dateOfBirth))
          refuse([
            {
              field: 'startedOn',
              message: 'startedOn must not be before the patient was born',
            },
          ]);
        return tx.healthProblem.create({
          data: {
            patientId,
            ...storedDiagnosis(input),
            startedOn: dayDate(startedOn),
            recordedById,
          },
          select: ROW_SELECT,
        });
      });
      return healthProblemView(row);
    } catch (error) {
      // The only unique rule besides the generated id is one ACTIVE problem
      // per patient and diagnosis, so the database decides races between adds.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException(
          apiError(
            ApiErrorCode.PROBLEM_ALREADY_ACTIVE,
            'The patient already has this problem active',
          ),
        );
      throw error;
    }
  }

  async resolve(
    patientId: string,
    problemId: string,
    input: { resolvedOn?: string },
    resolvedById: string,
    now = new Date(),
  ) {
    const today = chileDay(now);
    const violations = resolveProblemViolations(input, today);
    if (violations.length) refuse(violations);

    const row = await this.prisma.$transaction(async (tx) => {
      await lockActivePatient(tx, patientId);
      // FOR UPDATE: two resolutions of one problem run one after the other, so
      // the second finds it resolved instead of overwriting the first.
      const [current] = await tx.$queryRaw<
        { status: string; startedOn: string }[]
      >`
        SELECT "status"::text AS "status",
               to_char("startedOn", 'YYYY-MM-DD') AS "startedOn"
        FROM "HealthProblem"
        WHERE "id" = ${problemId} AND "patientId" = ${patientId}
        FOR UPDATE`;
      if (!current)
        throw new NotFoundException(
          apiError(ApiErrorCode.PROBLEM_NOT_FOUND, 'Problem not found'),
        );
      if (current.status === 'RESOLVED')
        throw new ConflictException(
          apiError(
            ApiErrorCode.PROBLEM_ALREADY_RESOLVED,
            'The problem is already resolved',
          ),
        );
      const resolvedOn = input.resolvedOn ?? today;
      if (resolvedOn < current.startedOn)
        refuse([
          {
            field: 'resolvedOn',
            message: 'resolvedOn must not be before the problem started',
          },
        ]);
      return tx.healthProblem.update({
        where: { id: problemId },
        data: {
          status: 'RESOLVED',
          resolvedOn: dayDate(resolvedOn),
          resolvedById,
        },
        select: ROW_SELECT,
      });
    });
    return healthProblemView(row);
  }

  /** Active problems first, then the resolved ones, the latest first. */
  async listForPatient(patientId: string, page = 1) {
    await this.requireSimulatedPatient(patientId);
    const where = { patientId };
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.healthProblem.findMany({
          where,
          select: ROW_SELECT,
          // The status enum sorts ACTIVE before RESOLVED. An active problem
          // has no resolution day, so only the resolved ones order by it.
          orderBy: [
            { status: 'asc' },
            { resolvedOn: { sort: 'desc', nulls: 'last' } },
            { startedOn: 'desc' },
            { id: 'asc' },
          ],
          skip: (page - 1) * HEALTH_PROBLEMS_PAGE_SIZE,
          take: HEALTH_PROBLEMS_PAGE_SIZE,
        }),
        this.prisma.healthProblem.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return paginated(rows.map(healthProblemView), {
      total,
      page,
      pageSize: HEALTH_PROBLEMS_PAGE_SIZE,
    });
  }

  /**
   * The risk of a patient, computed now from its ACTIVE problems (nothing is
   * stored). A passive patient can be read, like its problem list.
   */
  async riskOf(patientId: string) {
    await this.requireSimulatedPatient(patientId);
    const active = await this.prisma.healthProblem.findMany({
      where: { patientId, status: 'ACTIVE' },
      select: { code: true },
    });
    return patientRisk(active);
  }

  /**
   * The GES guarantees of a patient, computed now from its ACTIVE problems and
   * its age today on a Chile clock (nothing is stored). A passive patient can
   * be read, like its problem list, and the read takes no lock.
   */
  async guaranteesOf(patientId: string, now = new Date()) {
    const patient = await this.prisma.patient.findUnique({
      where: { id: patientId, isSimulated: true },
      select: { dateOfBirth: true },
    });
    if (!patient) throw this.patientNotFound();
    const active = await this.prisma.healthProblem.findMany({
      where: { patientId, status: 'ACTIVE' },
      select: { code: true },
    });
    // The Chile day at UTC midnight, so the UTC-day age counts Chile's calendar.
    const today = new Date(`${chileDay(now)}T00:00:00.000Z`);
    return {
      guarantees: gesGuarantees(active, ageInYears(patient.dateOfBirth, today)),
    };
  }

  private patientNotFound() {
    return new NotFoundException(
      apiError(ApiErrorCode.PATIENT_NOT_FOUND, 'Patient not found'),
    );
  }

  private async requireSimulatedPatient(patientId: string) {
    const patient = await this.prisma.patient.findUnique({
      where: { id: patientId, isSimulated: true },
      select: { id: true },
    });
    if (!patient) throw this.patientNotFound();
  }
}
