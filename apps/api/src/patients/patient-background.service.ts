import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ApiErrorCode, apiError } from '../common/api-error';
import { PrismaService } from '../prisma/prisma.service';
import {
  backgroundContent,
  familyHistoryRows,
  type BackgroundInput,
} from './patient-background';
import { lockActivePatient } from './patient-write-lock';

const VIEW = {
  surgeries: true,
  allergies: true,
  regularMedications: true,
  habits: true,
  other: true,
  version: true,
  updatedAt: true,
  updatedBy: { select: { id: true, username: true } },
  familyHistory: {
    select: { condition: true, relationship: true },
    orderBy: { position: 'asc' },
  },
} as const;

/** A patient with nothing recorded. */
const NOTHING = {
  ...backgroundContent({}),
  version: 0,
  updatedAt: null,
  updatedBy: null,
};

/** The one background each simulated patient has (docs/patient-background.md). */
@Injectable()
export class PatientBackgroundService {
  constructor(private readonly prisma: PrismaService) {}

  /** A passive patient can be read, like the rest of its record. */
  async of(patientId: string) {
    const patient = await this.prisma.patient.findUnique({
      where: { id: patientId, isSimulated: true },
      select: { background: { select: VIEW } },
    });
    if (!patient)
      throw new NotFoundException(
        apiError(ApiErrorCode.PATIENT_NOT_FOUND, 'Patient not found'),
      );
    return patient.background ?? NOTHING;
  }

  /**
   * Replaces the background read at `version`. If someone saved in between it
   * is refused, so nobody's changes are lost without a word.
   */
  save(
    patientId: string,
    { version, ...input }: BackgroundInput & { version: number },
    updatedById: string,
  ) {
    const { familyHistory, ...texts } = backgroundContent(input);
    return this.prisma.$transaction(async (tx) => {
      // FOR UPDATE: two saves of one patient run one after the other, the first
      // one included, when there is no background row to lock yet.
      await lockActivePatient(tx, patientId, { lock: 'UPDATE' });
      const current = await tx.patientBackground.findUnique({
        where: { patientId },
        select: { version: true },
      });
      if ((current?.version ?? 0) !== version)
        throw new ConflictException(
          apiError(
            ApiErrorCode.BACKGROUND_VERSION_CONFLICT,
            'The background changed since it was read',
          ),
        );
      const data = {
        ...texts,
        version: version + 1,
        updatedById,
        updatedAt: new Date(),
      };
      const create = { create: familyHistoryRows(familyHistory) };
      return current
        ? tx.patientBackground.update({
            where: { patientId },
            data: { ...data, familyHistory: { deleteMany: {}, ...create } },
            select: VIEW,
          })
        : tx.patientBackground.create({
            data: { patientId, ...data, familyHistory: create },
            select: VIEW,
          });
    });
  }
}
