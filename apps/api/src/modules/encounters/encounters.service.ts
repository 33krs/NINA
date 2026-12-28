import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AppointmentStatus, EncounterStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { lockActivePatient } from '../../patients/patient-write-lock';
import { paginated } from '../../common/paginated';
import { lockAppointment } from '../appointments/appointment-row-lock';
import { lockActiveProfessional } from '../appointments/professional-lock';
import type { ValidationDetail } from '../../common/validation-exception';
import { CreateEncounterDto } from './create-encounter.dto';
import { UpdateEncounterDto } from './update-encounter.dto';
import {
  completionViolations,
  diagnosesView,
  diagnosisViolations,
  type DiagnosisInput,
} from './encounter-diagnoses';
import { storedDiagnosis, writtenText } from './diagnosis-catalog';

export const ENCOUNTERS_PAGE_SIZE = 20;

/**
 * What the completion check of an edit relies on: the diagnoses read after the
 * row lock are the committed ones, so a clear of the list in flight is waited
 * for. PostgreSQL does that by default; the level is set so a database whose
 * default is stricter (REPEATABLE READ keeps the snapshot of the first read)
 * cannot let a completion count a list that was cleared meanwhile.
 */
const READ_COMMITTED = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
};

/**
 * The partial unique index on Encounter.appointmentId rejected the write: the
 * appointment already has an encounter. Any other unique violation is not that.
 */
function isRecordedAppointment(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2002'
  )
    return false;
  const { modelName, target } = error.meta ?? {};
  return (
    (modelName === undefined || modelName === 'Encounter') &&
    Array.isArray(target) &&
    target.length === 1 &&
    target[0] === 'appointmentId'
  );
}

/** Answers 400 with the validation shape of the API when there is anything wrong. */
function refuse(violations: readonly ValidationDetail[]) {
  if (violations.length)
    throw new BadRequestException({
      message: violations.map((violation) => violation.message),
      details: violations,
    });
}

/** Refuses a list of diagnoses that breaks the rules, before anything is read or written. */
function checkDiagnoses(diagnoses: readonly DiagnosisInput[] | undefined) {
  refuse(diagnosisViolations(diagnoses));
}

/** An encounter as the API answers it: its diagnoses, named and ordered. */
function withDiagnoses<T extends { diagnoses: readonly DiagnosisInput[] }>(
  encounter: T,
) {
  return { ...encounter, diagnoses: diagnosesView(encounter.diagnoses) };
}

function appointmentCancelled() {
  return new ConflictException(
    apiError(
      ApiErrorCode.APPOINTMENT_CANCELLED,
      'A cancelled appointment cannot have an encounter',
    ),
  );
}

function appointmentAlreadyRecorded() {
  return new ConflictException(
    apiError(
      ApiErrorCode.ENCOUNTER_ALREADY_RECORDED,
      'That appointment already has an encounter',
    ),
  );
}

@Injectable()
export class EncountersService {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateEncounterDto, recordedById: string) {
    checkDiagnoses(input.diagnoses);
    // A completed encounter is frozen: it is born with its diagnosis or not at all.
    refuse(completionViolations(input.status, input.diagnoses));
    const appointment = await this.prisma.appointment.findUnique({
      where: { id: input.appointmentId },
      select: {
        id: true,
        patientId: true,
        professionalId: true,
        startTime: true,
        status: true,
      },
    });
    if (!appointment)
      throw new NotFoundException(
        apiError(ApiErrorCode.APPOINTMENT_NOT_FOUND, 'Appointment not found'),
      );
    // Appointment.patientId has no relation, so the simulated-only rule needs its own lookup.
    const patient = await this.prisma.patient.findUnique({
      where: { id: appointment.patientId, isSimulated: true },
      select: { id: true },
    });
    if (!patient)
      throw new NotFoundException(
        apiError(ApiErrorCode.APPOINTMENT_NOT_FOUND, 'Appointment not found'),
      );

    // One appointment, one encounter, and none on a cancelled one. This is read
    // after the patient lookup so a real patient's appointment stays not found.
    // The check gives the clear answer. It is not atomic with the write, so two
    // simultaneous requests can both pass it: the partial unique index on
    // Encounter.appointmentId lets only one write, and the other gets the same 409.
    if (appointment.status === AppointmentStatus.CANCELLED)
      throw appointmentCancelled();
    const recorded = await this.prisma.encounter.findFirst({
      where: { appointmentId: appointment.id },
      select: { id: true },
    });
    if (recorded) throw appointmentAlreadyRecorded();

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Share-locks the patient: a passivation waits for this encounter, and
        // a passive patient gets none.
        await lockActivePatient(tx, appointment.patientId, {
          notFound: () =>
            new NotFoundException(
              apiError(
                ApiErrorCode.APPOINTMENT_NOT_FOUND,
                'Appointment not found',
              ),
            ),
        });
        await lockActiveProfessional(tx, appointment.professionalId);
        // Read again under a lock: it may have been cancelled meanwhile.
        if (
          (await lockAppointment(tx, appointment.id, 'SHARE')) ===
          AppointmentStatus.CANCELLED
        )
          throw appointmentCancelled();
        const created = await tx.encounter.create({
          data: {
            appointmentId: appointment.id,
            patientId: appointment.patientId,
            professionalId: appointment.professionalId,
            recordedById,
            date: appointment.startTime,
            status: input.status,
            symptoms: input.symptoms,
            soapSubjective: input.soapSubjective,
            soapObjective: input.soapObjective,
            soapAssessment: input.soapAssessment,
            soapPlan: input.soapPlan,
            ...(input.diagnoses?.length
              ? {
                  diagnoses: {
                    create: input.diagnoses.map((diagnosis) => ({
                      ...storedDiagnosis(diagnosis),
                      isPrincipal: diagnosis.isPrincipal,
                    })),
                  },
                }
              : {}),
          },
          include: { diagnoses: true },
        });
        return withDiagnoses(created);
      });
    } catch (error) {
      if (isRecordedAppointment(error)) throw appointmentAlreadyRecorded();
      throw error;
    }
  }

  // A real patient behaves as absent. The patient lookup needs no transaction:
  // no code path turns a simulated patient back into a real one. The page and
  // its total do share one, so a concurrent write cannot make them disagree.
  async listForPatient(patientId: string, page = 1) {
    const patient = await this.prisma.patient.findUnique({
      where: { id: patientId, isSimulated: true },
      select: { id: true },
    });
    if (!patient)
      throw new NotFoundException(
        apiError(ApiErrorCode.PATIENT_NOT_FOUND, 'Patient not found'),
      );
    const where = { patientId };
    const [items, total] = await this.prisma.$transaction(
      [
        this.prisma.encounter.findMany({
          where,
          orderBy: [{ date: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * ENCOUNTERS_PAGE_SIZE,
          take: ENCOUNTERS_PAGE_SIZE,
          include: { diagnoses: true },
        }),
        this.prisma.encounter.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return paginated(items.map(withDiagnoses), {
      total,
      page,
      pageSize: ENCOUNTERS_PAGE_SIZE,
    });
  }

  /** The diagnoses written by hand that an encounter has. */
  private async writtenTexts(encounterId: string): Promise<string[]> {
    const rows = await this.prisma.encounterDiagnosis.findMany({
      where: { encounterId, text: { not: null } },
      select: { text: true },
    });
    return rows.flatMap(({ text }) => text ?? []);
  }

  // One guarded write in a transaction that share-locks the patient first: a
  // passivation waits for it, and a passive patient's encounter is frozen. The
  // filter admits only a non-completed encounter, so a concurrent completion
  // cannot slip an edit in between a check and the write. Only when no row
  // matches does the encounter's status tell a completed one (409) from a
  // missing one (404).
  async update(id: string, input: UpdateEncounterDto) {
    const { diagnoses, ...fields } = input;
    // What is wrong whatever is stored is refused before anything is read. What
    // is left is a text that is now the name of a code: it stays valid if the
    // encounter already has it.
    const sent = diagnoses?.flatMap(({ text }) =>
      text == null ? [] : writtenText(text),
    );
    if (diagnosisViolations(diagnoses, sent).length) checkDiagnoses(diagnoses);
    else if (diagnosisViolations(diagnoses).length)
      refuse(diagnosisViolations(diagnoses, await this.writtenTexts(id)));
    // A list sent is known now; one not sent is read below, from the write.
    if (diagnoses !== undefined)
      refuse(completionViolations(fields.status, diagnoses));
    const notFound = () =>
      new NotFoundException(
        apiError(ApiErrorCode.ENCOUNTER_NOT_FOUND, 'Encounter not found'),
      );
    return this.prisma.$transaction(async (tx) => {
      // A real patient's encounter behaves as absent.
      const encounter = await tx.encounter.findUnique({
        where: { id, patient: { isSimulated: true } },
        select: { patientId: true },
      });
      if (!encounter) throw notFound();
      await lockActivePatient(tx, encounter.patientId, { notFound });
      // Replacing the list is a delete and an insert, so two replacements of
      // the same encounter must not interleave: the encounter row is locked
      // (the lock an UPDATE takes), and the second one waits for the first.
      if (diagnoses !== undefined)
        await tx.$queryRaw`SELECT "id" FROM "Encounter" WHERE "id" = ${id} FOR NO KEY UPDATE`;
      try {
        const updated = await tx.encounter.update({
          where: {
            id,
            patient: { isSimulated: true },
            status: { not: EncounterStatus.COMPLETED },
          },
          data: fields,
          include: { diagnoses: true },
        });
        if (diagnoses === undefined) {
          // Completing with no list sent: the diagnoses the encounter already
          // has. They come with the write, read after it took the row lock, so
          // a replacement of the list that is in flight is waited for, and the
          // error rolls the transaction back: the status stays as it was.
          refuse(completionViolations(fields.status, updated.diagnoses));
          return withDiagnoses(updated);
        }
        await tx.encounterDiagnosis.deleteMany({ where: { encounterId: id } });
        if (diagnoses.length)
          await tx.encounterDiagnosis.createMany({
            data: diagnoses.map((diagnosis) => ({
              encounterId: id,
              ...storedDiagnosis(diagnosis),
              isPrincipal: diagnosis.isPrincipal,
            })),
          });
        return withDiagnoses({
          ...updated,
          diagnoses: await tx.encounterDiagnosis.findMany({
            where: { encounterId: id },
          }),
        });
      } catch (error) {
        if (
          !(error instanceof Prisma.PrismaClientKnownRequestError) ||
          error.code !== 'P2025'
        )
          throw error;
      }
      // No row matched. The patient row is locked and active, so only the
      // encounter's own status tells a completed encounter from an absent one.
      const found = await tx.encounter.findUnique({
        where: { id, patient: { isSimulated: true } },
        select: { status: true },
      });
      if (found?.status === EncounterStatus.COMPLETED)
        throw new ConflictException(
          apiError(
            ApiErrorCode.ENCOUNTER_COMPLETED,
            'A completed encounter cannot be edited',
          ),
        );
      throw notFound();
    }, READ_COMMITTED);
  }
}
