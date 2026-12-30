/**
 * The record of a patient as one sheet to print (docs/patient-record.md): what
 * is read for it, and what each section says.
 */

import { chileDay } from './agenda.ts';
import type { ApiClient } from './api-client.ts';
import { allPages } from './csv.ts';
import { diagnosisSummary } from './diagnoses.ts';
import {
  gesNote,
  gesProblemOf,
  patientGesPath,
  type GesAnswer,
} from './ges.ts';
import {
  patientHealthControlsPath,
  recordRows,
  scoreText,
  type HealthControlRecord,
} from './health-controls.ts';
import {
  patientHealthProblemsPath,
  problemDates,
  problemLabel,
  type HealthProblem,
} from './health-problems.ts';
import { paperLines, prescriptionDate } from './paper-prescription.ts';
import { birthWeightLabel } from './patient-birth-weight.ts';
import {
  BACKGROUND_FIELDS,
  familyHistoryLabel,
  patientBackgroundPath,
  type PatientBackground,
} from './patient-background.ts';
import { correctedAgeLabel, gestationLabel } from './patient-gestation.ts';
import { insuranceLabel } from './patient-insurance.ts';
import {
  appointmentStatusLabel,
  encounterSections,
  encounterStatusLabel,
  formatDateTime,
  formatDay,
  patientAppointmentsPath,
  patientEncountersPath,
  patientImmunizationsPath,
  type Appointment,
  type Encounter,
  type Immunization,
  type PatientDetail,
} from './patient-record.ts';
import {
  patientRiskPath,
  riskSummary,
  type PatientRisk,
} from './patient-risk.ts';
import { canRecordFor, patientStatusLabel } from './patient-status.ts';
import {
  ageText,
  asksBirthData,
  patientIdentification,
  sexLabel,
  type Patient,
} from './patients.ts';
import {
  deliveryLine,
  nextDispatchLine,
  patientPrescriptionsPath,
  posologyLine,
  prescriptionItemLine,
  prescriptionStatusLabel,
  prescriptionTypeLine,
  renalWarning,
  type Prescription,
} from './prescriptions.ts';
import { forPatient, type PrintDocument, type PrintEntry } from './printing.ts';
import type { PageParams } from './query-keys.ts';
import {
  controlStatusLabel,
  supervisionCalendarPath,
  supervisionNote,
  supervisionSummary,
  type SupervisionCalendar,
} from './supervision-calendar.ts';
import {
  doseAgeLabel,
  doseStatusLabel,
  doseTitle,
  scheduleNote,
  scheduleSummary,
  vaccinationSchedulePath,
  type VaccinationSchedule,
} from './vaccination-schedule.ts';
import {
  plannedLabel,
  vaccineAssignmentsPath,
  type AssignedVaccine,
} from './vaccines.ts';
import {
  alertLabel,
  patientVitalSignsPath,
  readingSummary,
  type VitalSignsReading,
} from './vital-signs.ts';

/** The sections of the record, in the order the screen shows them. */
export const RECORD_SECTIONS = [
  ['personal', 'Datos personales'],
  ['background', 'Antecedentes'],
  ['problems', 'Patologías'],
  ['appointments', 'Citas'],
  ['encounters', 'Historial de encuentros'],
  ['vitalSigns', 'Signos vitales'],
  ['controls', 'Controles de salud'],
  ['prescriptions', 'Recetas'],
  ['immunizations', 'Inmunizaciones'],
  ['schedule', 'Calendario de vacunación'],
  ['supervision', 'Calendario de controles de salud'],
  ['family', 'Familia'],
] as const;

export type RecordSection = (typeof RECORD_SECTIONS)[number][0];

interface RecordProblems {
  items: HealthProblem[];
  risk: PatientRisk;
  ges: GesAnswer;
}

/** What was read for the sheet; a section that was not chosen is not there. */
export interface RecordData {
  background?: PatientBackground;
  problems?: RecordProblems;
  appointments?: Appointment[];
  encounters?: Encounter[];
  vitalSigns?: VitalSignsReading[];
  controls?: HealthControlRecord[];
  prescriptions?: Prescription[];
  immunizations?: Immunization[];
  assignedVaccines?: AssignedVaccine[];
  schedule?: VaccinationSchedule;
  supervision?: SupervisionCalendar;
}

/**
 * Reads every page of the sections chosen. It rejects if any of it cannot be
 * read: a record with a part missing would read as if nothing were recorded.
 */
export async function readRecord(
  client: Pick<ApiClient, 'get' | 'getPage'>,
  patientId: string,
  chosen: ReadonlySet<RecordSection>,
): Promise<RecordData> {
  const when = <T>(section: RecordSection, read: () => Promise<T>) =>
    chosen.has(section) ? read() : Promise.resolve(undefined);
  const all = <T extends { id: string }>(
    path: (id: string, params: PageParams) => string,
  ) => allPages<T>((page) => client.getPage<T>(path(patientId, { page })));
  const problems = async (): Promise<RecordProblems> => {
    const [items, risk, ges] = await Promise.all([
      all<HealthProblem>(patientHealthProblemsPath),
      client.get<PatientRisk>(patientRiskPath(patientId)),
      client.get<GesAnswer>(patientGesPath(patientId)),
    ]);
    return { items, risk, ges };
  };

  const [
    background,
    problemsRead,
    appointments,
    encounters,
    vitalSigns,
    controls,
    prescriptions,
    immunizations,
    assignedVaccines,
    schedule,
    supervision,
  ] = await Promise.all([
    when('background', () =>
      client.get<PatientBackground>(patientBackgroundPath(patientId)),
    ),
    when('problems', problems),
    when('appointments', () => all<Appointment>(patientAppointmentsPath)),
    when('encounters', () => all<Encounter>(patientEncountersPath)),
    when('vitalSigns', () => all<VitalSignsReading>(patientVitalSignsPath)),
    when('controls', () => all<HealthControlRecord>(patientHealthControlsPath)),
    when('prescriptions', () => all<Prescription>(patientPrescriptionsPath)),
    when('immunizations', () => all<Immunization>(patientImmunizationsPath)),
    when('immunizations', () =>
      client.get<AssignedVaccine[]>(vaccineAssignmentsPath(patientId)),
    ),
    when('schedule', () =>
      client.get<VaccinationSchedule>(vaccinationSchedulePath(patientId)),
    ),
    when('supervision', () =>
      client.get<SupervisionCalendar>(supervisionCalendarPath(patientId)),
    ),
  ]);
  return {
    background,
    problems: problemsRead,
    appointments,
    encounters,
    vitalSigns,
    controls,
    prescriptions,
    immunizations,
    assignedVaccines,
    schedule,
    supervision,
  };
}

/** The birth data: always for a small child, later only what was recorded. */
function birthRows(patient: Patient, now: Date): [string, string][] {
  const small = asksBirthData(patient.dateOfBirth.slice(0, 10), chileDay(now));
  const rows: [string, string][] = [];
  if (small || patient.gestationalWeeksAtBirth !== null)
    rows.push(['Edad gestacional', gestationLabel(patient)]);
  // Only while it applies: a premature patient until the corrected age reaches
  // 24, 12 or 6 months, by gestational age and birth weight.
  const corrected = correctedAgeLabel(patient.dateOfBirth, patient, now);
  if (corrected) rows.push(['Edad corregida', corrected]);
  if (small || patient.birthWeightGrams !== null)
    rows.push(['Peso al nacer', birthWeightLabel(patient)]);
  return rows;
}

/** The personal data, as the record shows them and as they are printed. */
export function personalRows(patient: Patient, now: Date): [string, string][] {
  const rows: [string, string][] = [
    ['Identificación', patientIdentification(patient)],
    ['Nombres', patient.firstName],
    ['Apellidos', patient.lastName],
    ['Fecha de nacimiento', formatDay(patient.dateOfBirth)],
    ['Sexo', sexLabel(patient.sex)],
    ['Previsión', insuranceLabel(patient)],
    ...birthRows(patient, now),
  ];
  if (patient.motherName)
    rows.push(['Madre', `${patient.motherName} · RUT ${patient.motherRut}`]);
  rows.push([
    'Estado',
    !canRecordFor(patient) && patient.statusChangedAt
      ? `${patientStatusLabel(patient.status)} desde ${formatDateTime(patient.statusChangedAt)}`
      : patientStatusLabel(patient.status),
  ]);
  return rows;
}

const NOT_BY_AGE = 'No corresponde por la edad del paciente.';

const lines = (
  ...found: (string | null | undefined | false)[]
): PrintEntry => ({
  lines: found.filter((line): line is string => Boolean(line)),
});

function backgroundEntries(background: PatientBackground): PrintEntry[] {
  return [
    {
      fields: [
        ...BACKGROUND_FIELDS.map(
          ({ name, label }) =>
            [label, background[name] ?? 'Sin registrar'] as const,
        ),
        [
          'Antecedentes familiares',
          background.familyHistory.map(familyHistoryLabel).join(' · ') ||
            'Sin registrar',
        ],
      ],
    },
  ];
}

function problemEntries({ items, risk, ges }: RecordProblems): PrintEntry[] {
  const found = items.map((problem): PrintEntry => {
    const active = problem.status === 'ACTIVE';
    const guaranteed = active
      ? gesProblemOf(ges.guarantees, problem.code)
      : null;
    return {
      heading: problemLabel(problem),
      ...lines(
        `${active ? 'Activa' : 'Resuelta'} · ${problemDates(problem)}`,
        guaranteed && gesNote(guaranteed),
      ),
    };
  });
  return [
    lines(riskSummary(risk)),
    ...(found.length ? found : [lines('Sin patologías registradas.')]),
  ];
}

function encounterEntry(encounter: Encounter): PrintEntry {
  const fields: [string, string][] = encounterSections(encounter).map(
    ({ label, text }) => [label, text],
  );
  if (encounter.diagnoses.length > 0)
    fields.push(['Diagnósticos', diagnosisSummary(encounter.diagnoses)]);
  return {
    heading: `${formatDateTime(encounter.date)} · ${encounterStatusLabel(encounter.status)}`,
    fields,
  };
}

function vitalSignsEntry(reading: VitalSignsReading): PrintEntry {
  return {
    heading: `${formatDateTime(reading.recordedAt)}${reading.encounterId ? ' · En encuentro' : ''}`,
    ...lines(
      readingSummary(reading).join(' · '),
      reading.alerts.length > 0 &&
        `Alertas: ${reading.alerts.map(alertLabel).join(', ')}`,
    ),
  };
}

function controlEntry(record: HealthControlRecord): PrintEntry {
  return {
    heading: [
      formatDateTime(record.recordedAt),
      record.title ?? record.definitionId,
      record.encounterId && 'En encuentro',
      scoreText(record.score),
    ]
      .filter(Boolean)
      .join(' · '),
    fields: recordRows(record),
  };
}

function prescriptionEntry(prescription: Prescription): PrintEntry {
  const warning =
    prescription.renalImpairment &&
    renalWarning(
      true,
      prescription.items.map((item) => item.medication),
    );
  return {
    heading: `${prescription.external ? 'Receta externa' : 'Receta'} N.º ${prescription.number} · ${prescriptionDate(prescription)} · ${prescriptionStatusLabel(prescription)}`,
    ...lines(
      prescriptionTypeLine(prescription),
      prescription.renalImpairment && 'Con problemas renales',
      warning,
      ...paperLines(prescription),
      nextDispatchLine(prescription),
      ...prescription.items.map((item) =>
        [
          prescriptionItemLine(item),
          posologyLine(item),
          deliveryLine(item.deliveryQuantity),
        ]
          .filter(Boolean)
          .join(' · '),
      ),
      prescription.closureReason && `Motivo: ${prescription.closureReason}`,
    ),
  };
}

function scheduleEntries(schedule: VaccinationSchedule): PrintEntry[] {
  if (!schedule.applies) return [];
  return [
    lines(scheduleSummary(schedule), scheduleNote(schedule)),
    ...schedule.doses.map((dose) =>
      lines(
        `${doseTitle(dose)} · ${doseAgeLabel(dose.ageMonths)} · ${doseStatusLabel(dose)}`,
      ),
    ),
  ];
}

function supervisionEntries(calendar: SupervisionCalendar): PrintEntry[] {
  if (!calendar.applies) return [];
  return [
    lines(supervisionSummary(calendar), supervisionNote()),
    // Every control, also the ones the screen folds away.
    ...calendar.controls.map((control) =>
      lines(`${control.name} · ${controlStatusLabel(control)}`),
    ),
  ];
}

interface SectionBody {
  entries: PrintEntry[];
  empty?: string;
}

/** What one section says, or nothing when its data were not read. */
function body(
  section: RecordSection,
  patient: PatientDetail,
  data: RecordData,
  now: Date,
): SectionBody | undefined {
  switch (section) {
    case 'personal':
      return { entries: [{ fields: personalRows(patient, now) }] };
    case 'background':
      return data.background && { entries: backgroundEntries(data.background) };
    case 'problems':
      return data.problems && { entries: problemEntries(data.problems) };
    case 'appointments':
      return (
        data.appointments && {
          entries: data.appointments.map((appointment) =>
            lines(
              `${formatDateTime(appointment.startTime)} · ${appointmentStatusLabel(appointment.status)}`,
            ),
          ),
          empty: 'Sin citas registradas.',
        }
      );
    case 'encounters':
      return (
        data.encounters && {
          entries: data.encounters.map(encounterEntry),
          empty: 'Sin encuentros registrados.',
        }
      );
    case 'vitalSigns':
      return (
        data.vitalSigns && {
          entries: data.vitalSigns.map(vitalSignsEntry),
          empty: 'Sin signos vitales registrados.',
        }
      );
    case 'controls':
      return (
        data.controls && {
          entries: data.controls.map(controlEntry),
          empty: 'Sin controles de salud registrados.',
        }
      );
    case 'prescriptions':
      return (
        data.prescriptions && {
          entries: data.prescriptions.map(prescriptionEntry),
          empty: 'Sin recetas registradas.',
        }
      );
    case 'immunizations':
      return (
        data.immunizations && {
          entries: [
            ...data.immunizations.map((record) =>
              lines(
                `${record.vaccineName} · ${formatDay(record.dateAdministered)}`,
              ),
            ),
            ...(data.assignedVaccines ?? []).map(({ vaccineName, plannedOn }) =>
              lines(`Pendiente: ${vaccineName} · ${plannedLabel(plannedOn)}`),
            ),
          ],
          empty: 'Sin inmunizaciones registradas.',
        }
      );
    case 'schedule':
      return (
        data.schedule && {
          entries: scheduleEntries(data.schedule),
          empty: NOT_BY_AGE,
        }
      );
    case 'supervision':
      return (
        data.supervision && {
          entries: supervisionEntries(data.supervision),
          empty: NOT_BY_AGE,
        }
      );
    case 'family': {
      const { family } = patient;
      return {
        entries: family
          ? [
              {
                fields: [
                  ['Código', family.code],
                  ['Dirección', family.address],
                  ['Riesgo social', String(family.socialRiskLevel)],
                ],
              },
            ]
          : [],
        empty: 'Sin familia asignada.',
      };
    }
  }
}

export function recordDocument(
  patient: PatientDetail,
  chosen: ReadonlySet<RecordSection>,
  data: RecordData,
  now: Date,
): PrintDocument {
  return {
    title: 'Ficha clínica',
    // A sheet of several pages says on each one whose it is.
    running: `${patient.lastName}, ${patient.firstName} · ${patientIdentification(patient)}`,
    fields: [
      ...forPatient(patient),
      ['Edad', ageText(patient.dateOfBirth.slice(0, 10), chileDay(now))],
    ],
    columns: [],
    rows: [],
    sections: RECORD_SECTIONS.flatMap(([key, title]) => {
      const found = chosen.has(key) && body(key, patient, data, now);
      return found ? [{ title, ...found }] : [];
    }),
  };
}
