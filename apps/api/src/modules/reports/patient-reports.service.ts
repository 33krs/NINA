import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { chileDay } from '../../common/calendar-day';
import {
  ARTICLE_NAME,
  articleLabel,
  compareArticles,
} from '../../common/article-name';
import { LIVE_DISPENSING } from '../pharmacy/dispensing-history';
import { PrismaService } from '../../prisma/prisma.service';
import {
  diagnosisKey,
  namedDiagnosis,
  type DiagnosisRef,
  categoryOf,
} from '../encounters/diagnosis-catalog';
import { ageInYears } from '../health-controls/health-control-definitions';
import { CHRONIC_GES_CATEGORIES, gesProblemFor } from '../health-problems/ges';
import type { ReportPeriodDto } from './report-query.dto';
import { PATIENT, period } from './report-scope';

/** The full years on the Chile day of an instant. */
const ageAt = (dateOfBirth: Date, instant: Date) =>
  ageInYears(dateOfBirth, new Date(`${chileDay(instant)}T00:00:00.000Z`));

/** What says what a prescription was for. */
const PURPOSE = {
  diagnosisCode: true,
  diagnosisText: true,
  encounter: {
    select: {
      diagnoses: {
        where: { isPrincipal: true },
        select: { code: true, text: true },
      },
    },
  },
} satisfies Prisma.PrescriptionSelect;

/** Typed from paper it says its own; else it is that of its encounter. */
const purposeOf = ({
  diagnosisCode,
  diagnosisText,
  encounter,
}: Prisma.PrescriptionGetPayload<{
  select: typeof PURPOSE;
}>): DiagnosisRef | null =>
  diagnosisCode || diagnosisText
    ? { code: diagnosisCode, text: diagnosisText }
    : (encounter?.diagnoses[0] ?? null);

const AGE_GROUPS: readonly { fromAge: number; toAge: number | null }[] = [
  { fromAge: 0, toAge: 9 },
  { fromAge: 10, toAge: 19 },
  { fromAge: 20, toAge: 64 },
  { fromAge: 65, toAge: null },
];

const text = (a: string, b: string) => a.localeCompare(b, 'es');

type Named = { lastName: string; firstName: string };

const byName = (a: Named, b: Named) =>
  text(a.lastName, b.lastName) || text(a.firstName, b.firstName);

/**
 * The pharmacy reports about patients (docs/pharmacy-inventory.md); all of them
 * only read. A medication is sentinel or controlled as it is marked now.
 */
@Injectable()
export class PatientReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Each chronic GES guarantee of the patients attended, with the last time
   * each took something from pharmacy.
   */
  async ges(now = new Date()) {
    const chronic = {
      status: 'ACTIVE',
      OR: CHRONIC_GES_CATEGORIES.map((category) => ({
        code: { startsWith: category },
      })),
    } satisfies Prisma.HealthProblemWhereInput;
    const patients = await this.prisma.patient.findMany({
      where: { status: 'ACTIVE', healthProblems: { some: chronic } },
      orderBy: { id: 'asc' },
      select: {
        ...PATIENT.select,
        dateOfBirth: true,
        healthProblems: {
          where: chronic,
          select: { code: true, startedOn: true },
          orderBy: { startedOn: 'asc' },
        },
        prescriptions: {
          select: {
            dispensings: {
              where: LIVE_DISPENSING,
              select: { dispensedAt: true },
              orderBy: { dispensedAt: 'desc' },
              take: 1,
            },
          },
        },
      },
    });
    // Sorted before their rows are made, so two of the same name, which stay as
    // read, do not mix theirs.
    return patients
      .sort(byName)
      .flatMap(({ dateOfBirth, healthProblems, prescriptions, ...patient }) => {
        const age = ageAt(dateOfBirth, now);
        const lastDispensedAt = prescriptions
          .flatMap(({ dispensings }) => dispensings)
          .reduce<Date | null>(
            (last, { dispensedAt }) =>
              last && last > dispensedAt ? last : dispensedAt,
            null,
          );
        // A condition counts once, from the earliest of its problems.
        const since = new Map<string, { code: string; startedOn: Date }>();
        for (const { code, startedOn } of healthProblems)
          if (code && !since.has(categoryOf(code)))
            since.set(categoryOf(code), { code, startedOn });
        return [...since.values()]
          .sort((a, b) => text(a.code, b.code))
          .flatMap(({ code, startedOn }) => {
            const gesProblem = gesProblemFor(code, age);
            return gesProblem
              ? [
                  {
                    patient,
                    age,
                    code,
                    gesProblem,
                    startedOn: startedOn.toISOString().slice(0, 10),
                    lastDispensedAt,
                  },
                ]
              : [];
          });
      });
  }

  /** Each delivery of a sentinel medication, oldest first. */
  async sentinel(query: ReportPeriodDto) {
    const watched = {
      batch: { medication: { sentinel: true } },
    } satisfies Prisma.PrescriptionDispensingAllocationWhereInput;
    const dispensings = await this.prisma.prescriptionDispensing.findMany({
      where: {
        dispensedAt: period(query),
        allocations: { some: watched },
        ...LIVE_DISPENSING,
      },
      orderBy: [{ dispensedAt: 'asc' }, { id: 'asc' }],
      select: {
        dispensedAt: true,
        prescription: {
          select: {
            ...PURPOSE,
            number: true,
            patient: { select: { ...PATIENT.select, dateOfBirth: true } },
          },
        },
        allocations: {
          where: watched,
          select: {
            quantity: true,
            batch: {
              select: { medication: { select: { id: true, ...ARTICLE_NAME } } },
            },
          },
        },
      },
    });
    return dispensings.flatMap(({ dispensedAt, prescription, allocations }) => {
      const { dateOfBirth, ...patient } = prescription.patient;
      // One line for each medication, whatever lots it came from.
      const taken = new Map<string, { medication: string; units: number }>();
      for (const { quantity, batch } of allocations) {
        const { id } = batch.medication;
        const line = taken.get(id) ?? {
          medication: articleLabel(batch.medication),
          units: 0,
        };
        line.units += quantity;
        taken.set(id, line);
      }
      return [...taken.values()]
        .sort((a, b) => text(a.medication, b.medication))
        .map(({ medication, units }) => ({
          dispensedAt,
          patient,
          age: ageAt(dateOfBirth, dispensedAt),
          medication,
          units,
          prescriptionNumber: prescription.number,
          diagnosis: namedDiagnosis(purposeOf(prescription)),
        }));
    });
  }

  /** What each patient took of each sentinel or controlled medication. */
  async monitoredPatients(query: ReportPeriodDto) {
    const allocations =
      await this.prisma.prescriptionDispensingAllocation.findMany({
        where: {
          dispensing: { dispensedAt: period(query), ...LIVE_DISPENSING },
          batch: {
            medication: { OR: [{ sentinel: true }, { controlled: true }] },
          },
        },
        select: {
          quantity: true,
          dispensingId: true,
          dispensing: {
            select: {
              dispensedAt: true,
              prescription: { select: { patientId: true, patient: PATIENT } },
            },
          },
          batch: {
            select: {
              medication: {
                select: {
                  id: true,
                  code: true,
                  ...ARTICLE_NAME,
                  sentinel: true,
                  controlled: true,
                },
              },
            },
          },
        },
      });
    const rows = new Map<
      string,
      {
        patientId: string;
        patient: Prisma.PatientGetPayload<typeof PATIENT>;
        medication: (typeof allocations)[number]['batch']['medication'];
        dispensings: Set<string>;
        units: number;
        lastDispensedAt: Date;
      }
    >();
    for (const allocation of allocations) {
      const { dispensing, batch, quantity, dispensingId } = allocation;
      const { patientId, patient } = dispensing.prescription;
      const key = `${patientId} ${batch.medication.id}`;
      const row = rows.get(key) ?? {
        patientId,
        patient,
        medication: batch.medication,
        dispensings: new Set<string>(),
        units: 0,
        lastDispensedAt: dispensing.dispensedAt,
      };
      row.dispensings.add(dispensingId);
      row.units += quantity;
      if (dispensing.dispensedAt > row.lastDispensedAt)
        row.lastDispensedAt = dispensing.dispensedAt;
      rows.set(key, row);
    }
    return [...rows.values()]
      .sort(
        (a, b) =>
          byName(a.patient, b.patient) ||
          text(a.patientId, b.patientId) ||
          compareArticles(a.medication, b.medication),
      )
      .map(({ patient, medication, dispensings, units, lastDispensedAt }) => ({
        patient,
        medication,
        retrievals: dispensings.size,
        units,
        lastDispensedAt,
      }));
  }

  /**
   * The prescriptions of those days, annulled and rejected ones left out, by
   * the age of the patient at their date and what they were for.
   */
  async ageDiagnosis(query: ReportPeriodDto) {
    const prescriptions = await this.prisma.prescription.findMany({
      where: {
        date: period(query),
        status: { notIn: ['CANCELLED', 'REJECTED'] },
      },
      select: {
        ...PURPOSE,
        date: true,
        patientId: true,
        patient: { select: { dateOfBirth: true } },
      },
    });
    const rows = new Map<
      string,
      {
        fromAge: number;
        toAge: number | null;
        purpose: DiagnosisRef | null;
        prescriptions: number;
        patients: Set<string>;
      }
    >();
    for (const prescription of prescriptions) {
      const { date, patientId, patient } = prescription;
      const age = ageAt(patient.dateOfBirth, date);
      // The first group also takes one dated before the birth.
      const group = [...AGE_GROUPS].reverse().find((g) => age >= g.fromAge);
      const { fromAge, toAge } = group ?? AGE_GROUPS[0];
      const purpose = purposeOf(prescription);
      const key = `${fromAge} ${purpose ? diagnosisKey(purpose) : ''}`;
      const row = rows.get(key) ?? {
        fromAge,
        toAge,
        purpose,
        prescriptions: 0,
        patients: new Set<string>(),
      };
      row.prescriptions += 1;
      row.patients.add(patientId);
      rows.set(key, row);
    }
    // By code, then the written ones; those that say nothing of what they were
    // for are last of their group.
    const rank = ({ purpose }: { purpose: DiagnosisRef | null }) =>
      purpose ? Number(!purpose.code) : 2;
    const label = ({ purpose }: { purpose: DiagnosisRef | null }) =>
      purpose?.code ?? purpose?.text ?? '';
    return [...rows.values()]
      .sort(
        (a, b) =>
          a.fromAge - b.fromAge ||
          rank(a) - rank(b) ||
          text(label(a), label(b)),
      )
      .map(({ purpose, patients, prescriptions, ...group }) => ({
        ...group,
        diagnosis: namedDiagnosis(purpose),
        prescriptions,
        patients: patients.size,
      }));
  }
}
