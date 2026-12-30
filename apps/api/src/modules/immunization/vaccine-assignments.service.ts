import { Injectable, NotFoundException } from '@nestjs/common';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { lockActivePatient } from '../../patients/patient-write-lock';
import { PrismaService } from '../../prisma/prisma.service';
import type { AssignVaccineDto } from './assign-vaccine.dto';
import { findVaccine, vaccineName } from './vaccine-catalog';
import { assignmentNotFound, refuseBeforeBirth } from './vaccine-refusals';

const ROW_SELECT = {
  id: true,
  patientId: true,
  vaccineCode: true,
  plannedOn: true,
} as const;

interface AssignmentRow {
  id: string;
  patientId: string;
  vaccineCode: string;
  plannedOn: string | null;
}

const view = ({ id, patientId, vaccineCode, plannedOn }: AssignmentRow) => ({
  id,
  patientId,
  vaccineCode,
  vaccineName: vaccineName(vaccineCode),
  plannedOn,
});

/**
 * Vaccines assigned to a patient and still to be given. Registering the dose
 * (ImmunizationService) removes the assignment.
 */
@Injectable()
export class VaccineAssignmentsService {
  constructor(private readonly prisma: PrismaService) {}

  async listForPatient(patientId: string) {
    const patient = await this.prisma.patient.findUnique({
      where: { id: patientId, isSimulated: true },
      select: { id: true },
    });
    if (!patient)
      throw new NotFoundException(
        apiError(ApiErrorCode.PATIENT_NOT_FOUND, 'Patient not found'),
      );
    const rows = await this.prisma.vaccineAssignment.findMany({
      where: { patientId },
      select: ROW_SELECT,
      // YYYY-MM-DD text sorts chronologically; without a planned day, last.
      orderBy: [
        { plannedOn: { sort: 'asc', nulls: 'last' } },
        { createdAt: 'asc' },
        { id: 'asc' },
      ],
    });
    return rows.map(view);
  }

  async assign(patientId: string, dto: AssignVaccineDto, createdById: string) {
    const row = await this.prisma.$transaction(async (tx) => {
      // First: 404 for a missing or real patient, 409 for a passive one.
      await lockActivePatient(tx, patientId);
      const patient = await tx.patient.findUnique({
        where: { id: patientId },
        select: { dateOfBirth: true },
      });
      if (patient && dto.plannedOn !== undefined)
        refuseBeforeBirth('plannedOn', dto.plannedOn, patient.dateOfBirth);
      return tx.vaccineAssignment.create({
        data: {
          patientId,
          vaccineCode:
            findVaccine(dto.vaccineCode)?.code ?? dto.vaccineCode.trim(),
          plannedOn: dto.plannedOn ?? null,
          createdById,
        },
        select: ROW_SELECT,
      });
    });
    return view(row);
  }

  async remove(patientId: string, assignmentId: string) {
    await this.prisma.$transaction(async (tx) => {
      await lockActivePatient(tx, patientId);
      const { count } = await tx.vaccineAssignment.deleteMany({
        where: { id: assignmentId, patientId },
      });
      if (count === 0) throw assignmentNotFound();
    });
  }
}
