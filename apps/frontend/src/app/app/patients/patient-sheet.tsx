'use client';

/* global document */

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import { Fragment, useState, type ReactNode } from 'react';
import { getApiClient } from '@/lib/api';
import { diagnosisSummary } from '@/lib/diagnoses';
import { canEditEncounter, encounterBlockReason } from '@/lib/encounter-form';
import {
  appointmentStatusLabel,
  encounterStatusLabel,
  formatDateTime,
  formatDay,
  isPatientNotFound,
  pageParams,
  patientAppointmentsPath,
  patientDetailPath,
  patientEncountersPath,
  patientImmunizationsPath,
  encounterSections,
  type Appointment,
  type Encounter,
  type Immunization,
  type PatientDetail,
  patientSheetHref,
} from '@/lib/patient-record';
import {
  patientPrescriptionsPath,
  type Prescription,
} from '@/lib/prescriptions';
import { birthWeightLabel } from '@/lib/patient-birth-weight';
import { correctedAgeLabel, gestationLabel } from '@/lib/patient-gestation';
import { insuranceLabel } from '@/lib/patient-insurance';
import { chileDay } from '@/lib/agenda';
import {
  asksBirthData,
  pageSummary,
  patientIdentification,
  sexLabel,
  type Patient,
} from '@/lib/patients';
import {
  PASSIVE_PATIENT_NOTICE,
  canRecordFor,
  changeStatusFailureMessage,
  patientStatusLabel,
  patientStatusPath,
  type PatientStatus,
} from '@/lib/patient-status';
import { queryKeys, type PageParams } from '@/lib/query-keys';
import {
  patientHealthControlsPath,
  type HealthControlRecord,
} from '@/lib/health-controls';
import {
  patientHealthProblemsPath,
  type HealthProblem,
} from '@/lib/health-problems';
import {
  alertLabel,
  patientVitalSignsPath,
  readingSummary,
  type VitalSignsReading,
} from '@/lib/vital-signs';
import { RecordIndex } from '../record-index';
import { BackgroundBlock } from './background-block';
import { EncounterForm } from './encounter-form';
import { PrescriptionForm } from './prescription-form';
import { PrescriptionsList } from './prescriptions-list';
import { HealthProblemForm } from './health-problem-form';
import { HealthProblemsList } from './health-problems-list';
import { HealthControlRecorder } from './health-control-form';
import { HealthControlRecords } from './health-control-records';
import { Pager } from './pager';
import { PatientHeader } from './patient-header';
import { PatientRiskLine } from './patient-risk-line';
import { useKeptPage } from './use-kept-page';
import { VitalSignsForm } from './vital-signs-form';
import { VaccinationScheduleBlock } from './vaccination-schedule-block';
import { SupervisionCalendarBlock } from './supervision-calendar-block';

/** The record of one patient: demographics, family, immunizations and the encounter timeline. */
export function PatientSheet({ id }: Readonly<{ id: string }>) {
  // The appointment an encounter is being registered from, and the encounter being edited.
  const [drafting, setDrafting] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  // A reading of vital signs taken outside any encounter.
  const [recordingVitals, setRecordingVitals] = useState(false);
  const [recordingControl, setRecordingControl] = useState(false);
  const [addingProblem, setAddingProblem] = useState(false);
  const patient = useQuery({
    queryKey: queryKeys.patients.detail(id),
    queryFn: () => getApiClient().get<PatientDetail>(patientDetailPath(id)),
  });

  if (patient.isPending) return <p>Cargando ficha…</p>;
  if (patient.isError)
    return (
      <section className="flex flex-col items-start gap-3">
        <h1 className="text-2xl font-semibold">Paciente</h1>
        <p role="alert" className="text-red-700">
          {isPatientNotFound(patient.error)
            ? 'No se encontró el paciente.'
            : 'No se pudo cargar la ficha del paciente.'}
        </p>
        {!isPatientNotFound(patient.error) && (
          <button
            type="button"
            onClick={() => void patient.refetch()}
            className="btn-secondary"
          >
            Reintentar
          </button>
        )}
        <BackLink />
      </section>
    );

  const { family } = patient.data;
  // A passive patient's record is read-only until it is reactivated.
  const passive = !canRecordFor(patient.data);
  return (
    <section className="flex flex-col gap-4">
      <RecordIndex />
      <PatientHeader patient={patient.data} back={<BackLink />}>
        {!passive && (
          <button
            type="button"
            onClick={() => {
              setRecordingVitals(true);
              document.getElementById('signos-vitales')?.scrollIntoView();
            }}
            className="btn-primary"
          >
            Registrar signos vitales
          </button>
        )}
      </PatientHeader>
      {passive && (
        <p
          role="note"
          className="rounded border border-amber-300 bg-amber-50 px-3 py-2"
        >
          {PASSIVE_PATIENT_NOTICE}
        </p>
      )}

      <Block id="datos-personales" title="Datos personales">
        <Fields
          columns
          rows={[
            ['Identificación', patientIdentification(patient.data)],
            ['Nombres', patient.data.firstName],
            ['Apellidos', patient.data.lastName],
            ['Fecha de nacimiento', formatDay(patient.data.dateOfBirth)],
            ['Sexo', sexLabel(patient.data.sex)],
            ['Previsión', insuranceLabel(patient.data)],
            ...birthRows(patient.data),
            ...(patient.data.motherName
              ? [
                  [
                    'Madre',
                    `${patient.data.motherName} · RUT ${patient.data.motherRut}`,
                  ] as const,
                ]
              : []),
            [
              'Estado',
              passive && patient.data.statusChangedAt
                ? `${patientStatusLabel(patient.data.status)} desde ${formatDateTime(patient.data.statusChangedAt)}`
                : patientStatusLabel(patient.data.status),
            ],
          ]}
        />
        <StatusControl id={id} status={patient.data.status} />
        {patient.data.motherId && (
          <a
            href={patientSheetHref(patient.data.motherId)}
            className="link self-start"
          >
            Ver ficha de la madre
          </a>
        )}
      </Block>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Block id="antecedentes" title="Antecedentes">
          <BackgroundBlock patientId={id} passive={passive} />
        </Block>

        <PagedBlock<HealthProblem>
          id="patologias"
          title="Patologías"
          empty="Sin patologías registradas."
          failure="No se pudieron cargar las patologías."
          queryKey={(params) => queryKeys.healthProblems.forPatient(id, params)}
          path={(params) => patientHealthProblemsPath(id, params)}
          action={
            !passive &&
            !addingProblem && (
              <button
                type="button"
                onClick={() => setAddingProblem(true)}
                className="btn-secondary px-3 py-1"
              >
                Agregar patología
              </button>
            )
          }
          actions={
            <>
              <PatientRiskLine patientId={id} />
              {!passive && addingProblem && (
                <HealthProblemForm
                  patientId={id}
                  born={patient.data.dateOfBirth.slice(0, 10)}
                  onDone={() => setAddingProblem(false)}
                />
              )}
            </>
          }
        >
          {(items, page) => (
            <HealthProblemsList
              patientId={id}
              items={items}
              page={page}
              passive={passive}
            />
          )}
        </PagedBlock>
      </div>

      <PagedBlock<Appointment>
        id="citas"
        title="Citas"
        empty="Sin citas registradas."
        failure="No se pudieron cargar las citas."
        queryKey={(params) => queryKeys.appointments.forPatient(id, params)}
        path={(params) => patientAppointmentsPath(id, params)}
      >
        {(items) => (
          <ul className="flex flex-col divide-y rounded border">
            {items.map((appointment) => {
              const blocked =
                encounterBlockReason(appointment) ||
                (passive ? 'Paciente pasivo' : null);
              return (
                <li key={appointment.id} className="flex flex-col px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span>
                      {formatDateTime(appointment.startTime)} ·{' '}
                      {appointmentStatusLabel(appointment.status)}
                    </span>
                    {blocked ? (
                      <span className="text-gray-600">{blocked}</span>
                    ) : (
                      <button
                        type="button"
                        aria-expanded={drafting === appointment.id}
                        onClick={() =>
                          setDrafting(
                            drafting === appointment.id ? null : appointment.id,
                          )
                        }
                        className="btn-secondary px-3 py-1"
                      >
                        Registrar encuentro
                      </button>
                    )}
                  </div>
                  {!blocked && drafting === appointment.id && (
                    <EncounterForm
                      patientId={id}
                      appointmentId={appointment.id}
                      onDone={() => setDrafting(null)}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </PagedBlock>

      <PagedBlock<Encounter>
        id="historial"
        title="Historial de encuentros"
        empty="Sin encuentros registrados."
        failure="No se pudo cargar el historial de encuentros."
        queryKey={(params) => queryKeys.encounters.forPatient(id, params)}
        path={(params) => patientEncountersPath(id, params)}
      >
        {(items) => (
          <ol className="flex flex-col gap-3 border-l-2 pl-4">
            {items.map((encounter) => (
              <li key={encounter.id} className="flex flex-col gap-1">
                <p className="flex flex-wrap items-center gap-3">
                  <strong>{formatDateTime(encounter.date)}</strong>
                  <span>{encounterStatusLabel(encounter.status)}</span>
                  {canEditEncounter(encounter) && !passive ? (
                    <button
                      type="button"
                      aria-expanded={editing === encounter.id}
                      onClick={() =>
                        setEditing(
                          editing === encounter.id ? null : encounter.id,
                        )
                      }
                      className="btn-secondary px-3 py-1"
                    >
                      Editar
                    </button>
                  ) : (
                    <span className="text-gray-600">Solo lectura</span>
                  )}
                </p>
                <Fields
                  rows={[
                    ...encounterSections(encounter).map(
                      ({ label, text }) => [label, text] as const,
                    ),
                    ...(encounter.diagnoses.length > 0
                      ? [
                          [
                            'Diagnósticos',
                            diagnosisSummary(encounter.diagnoses),
                          ] as const,
                        ]
                      : []),
                  ]}
                />
                {editing === encounter.id && !passive && (
                  <>
                    <EncounterForm
                      patientId={id}
                      encounter={encounter}
                      onDone={() => setEditing(null)}
                    />
                    <VitalSignsForm
                      key={encounter.id}
                      patientId={id}
                      dateOfBirth={patient.data.dateOfBirth.slice(0, 10)}
                      encounterId={encounter.id}
                    />
                    <HealthControlRecorder
                      key={`control-${encounter.id}`}
                      patientId={id}
                      encounterId={encounter.id}
                    />
                    {canEditEncounter(encounter) && (
                      <PrescriptionForm
                        key={`prescription-${encounter.id}`}
                        patientId={id}
                        encounterId={encounter.id}
                      />
                    )}
                  </>
                )}
              </li>
            ))}
          </ol>
        )}
      </PagedBlock>

      <PagedBlock<VitalSignsReading>
        id="signos-vitales"
        title="Signos vitales"
        empty="Sin signos vitales registrados."
        failure="No se pudieron cargar los signos vitales."
        queryKey={(params) => queryKeys.vitalSigns.forPatient(id, params)}
        path={(params) => patientVitalSignsPath(id, params)}
        action={
          !passive &&
          !recordingVitals && (
            <button
              type="button"
              onClick={() => setRecordingVitals(true)}
              className="btn-secondary px-3 py-1"
            >
              Registrar signos vitales
            </button>
          )
        }
        actions={
          !passive &&
          recordingVitals && (
            <VitalSignsForm
              patientId={id}
              dateOfBirth={patient.data.dateOfBirth.slice(0, 10)}
              onDone={() => setRecordingVitals(false)}
            />
          )
        }
      >
        {(items) => <VitalSignsList items={items} />}
      </PagedBlock>

      <PagedBlock<HealthControlRecord>
        id="controles"
        title="Controles de salud"
        empty="Sin controles de salud registrados."
        failure="No se pudieron cargar los controles de salud."
        queryKey={(params) => queryKeys.healthControls.forPatient(id, params)}
        path={(params) => patientHealthControlsPath(id, params)}
        action={
          !passive &&
          !recordingControl && (
            <button
              type="button"
              onClick={() => setRecordingControl(true)}
              className="btn-secondary px-3 py-1"
            >
              Registrar control de salud
            </button>
          )
        }
        actions={
          !passive &&
          recordingControl && (
            <HealthControlRecorder
              patientId={id}
              onDone={() => setRecordingControl(false)}
            />
          )
        }
      >
        {(items) => <HealthControlRecords items={items} />}
      </PagedBlock>

      <PagedBlock<Prescription>
        id="recetas"
        title="Recetas"
        empty="Sin recetas registradas."
        failure="No se pudieron cargar las recetas."
        queryKey={(params) => queryKeys.prescriptions.forPatient(id, params)}
        path={(params) => patientPrescriptionsPath(id, params)}
      >
        {(items) => (
          <PrescriptionsList
            patientId={id}
            patient={patient.data}
            items={items}
            passive={passive}
          />
        )}
      </PagedBlock>

      <PagedBlock<Immunization>
        id="inmunizaciones"
        title="Inmunizaciones"
        empty="Sin inmunizaciones registradas."
        failure="No se pudieron cargar las inmunizaciones."
        queryKey={(params) => queryKeys.immunizations.forPatient(id, params)}
        path={(params) => patientImmunizationsPath(id, params)}
      >
        {(items) => (
          <ul className="flex flex-col divide-y rounded border">
            {items.map((record) => (
              <li
                key={record.id}
                className="flex justify-between gap-3 px-3 py-2"
              >
                <span>{record.vaccineCode}</span>
                <span className="text-gray-600">
                  {formatDay(record.dateAdministered)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </PagedBlock>

      <VaccinationScheduleBlock patientId={id} />

      <SupervisionCalendarBlock patientId={id} passive={passive} />

      <Block id="familia" title="Familia">
        {family ? (
          <Fields
            columns
            rows={[
              ['Código', family.code],
              ['Dirección', family.address],
              ['Riesgo social', String(family.socialRiskLevel)],
            ]}
          />
        ) : (
          <p>Sin familia asignada.</p>
        )}
      </Block>
    </section>
  );
}

/** Readings newest first: when, what was measured, and the alerts it raised. */
function VitalSignsList({ items }: Readonly<{ items: VitalSignsReading[] }>) {
  return (
    <ul className="flex flex-col divide-y rounded border">
      {items.map((reading) => (
        <li key={reading.id} className="flex flex-col gap-1 px-3 py-2">
          <p className="flex flex-wrap items-center gap-3">
            <strong>{formatDateTime(reading.recordedAt)}</strong>
            {reading.encounterId && (
              <span className="text-gray-600">En encuentro</span>
            )}
            {reading.alerts.map((alert) => (
              <span
                key={alert}
                className="rounded bg-amber-100 px-2 text-sm text-amber-900"
              >
                {alertLabel(alert)}
              </span>
            ))}
          </p>
          <p>
            {readingSummary(reading).map((part, index) => (
              <Fragment key={part}>
                {index > 0 && ' · '}
                {part.startsWith('IMC ') ? <strong>{part}</strong> : part}
              </Fragment>
            ))}
          </p>
        </li>
      ))}
    </ul>
  );
}

/**
 * Passivates an active patient or reactivates a passive one. RAYEN does not
 * delete patients: a passive one is kept, hidden from the default search, and
 * takes no new records until it is reactivated.
 */
function StatusControl({
  id,
  status,
}: Readonly<{ id: string; status: PatientStatus }>) {
  const queryClient = useQueryClient();
  const target: PatientStatus = status === 'ACTIVE' ? 'PASSIVE' : 'ACTIVE';
  const change = useMutation({
    mutationFn: () =>
      getApiClient().post<PatientDetail>(patientStatusPath(id, target), {}),
    // The status shows in the record and in every list: all of them read again.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.patients.all }),
  });
  return (
    <div className="flex flex-col items-start gap-2">
      <button
        type="button"
        disabled={change.isPending}
        onClick={() => change.mutate()}
        className="btn-secondary px-3 py-1"
      >
        {change.isPending
          ? 'Guardando…'
          : target === 'PASSIVE'
            ? 'Pasivar paciente'
            : 'Reactivar paciente'}
      </button>
      {change.isError && (
        <p role="alert" className="text-red-700">
          {changeStatusFailureMessage(change.error)}
        </p>
      )}
    </div>
  );
}

function BackLink() {
  return (
    <a href="/app/patients" className="link">
      Volver a pacientes
    </a>
  );
}

/** One section of the record: a card that the index in the menu lists. */
function Block({
  id,
  title,
  count,
  action,
  children,
}: Readonly<{
  id: string;
  title: string;
  /** How many the list holds, shown in the index. */
  count?: number;
  /** The button that adds to the section, beside its title. */
  action?: ReactNode;
  children: ReactNode;
}>) {
  return (
    <section
      id={id}
      data-section={title}
      data-count={count}
      className="record-section"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The birth data: always for a small child, later only what was recorded. */
function birthRows(patient: Patient): ReadonlyArray<readonly [string, string]> {
  const small = asksBirthData(
    patient.dateOfBirth.slice(0, 10),
    chileDay(new Date()),
  );
  return [
    ...(small || patient.gestationalWeeksAtBirth !== null
      ? [['Edad gestacional', gestationLabel(patient)] as const]
      : []),
    ...correctedAgeRows(patient),
    ...(small || patient.birthWeightGrams !== null
      ? [['Peso al nacer', birthWeightLabel(patient)] as const]
      : []),
  ];
}

/**
 * The corrected age row, only while it applies: a premature patient until the
 * corrected age reaches 24, 12 or 6 months, by gestational age and birth weight.
 */
function correctedAgeRows(
  patient: Pick<
    Patient,
    | 'dateOfBirth'
    | 'gestationalWeeksAtBirth'
    | 'gestationalDaysAtBirth'
    | 'birthWeightGrams'
  >,
): ReadonlyArray<readonly [string, string]> {
  const label = correctedAgeLabel(patient.dateOfBirth, patient, new Date());
  return label ? [['Edad corregida', label] as const] : [];
}

function Fields({
  rows,
  columns = false,
}: Readonly<{
  rows: ReadonlyArray<readonly [string, string]>;
  /** Short values side by side, each under its label. */
  columns?: boolean;
}>) {
  if (columns)
    return (
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-sm text-gray-600">{label}</dt>
            <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    );
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-gray-600">{label}</dt>
          <dd className="whitespace-pre-wrap">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A titled list that reads one page of a patient's resource at a time. */
function PagedBlock<T>({
  id,
  title,
  empty,
  failure,
  queryKey,
  path,
  action,
  actions,
  children,
}: Readonly<{
  id: string;
  title: string;
  empty: string;
  failure: string;
  queryKey: (params: PageParams) => QueryKey;
  path: (params: PageParams) => string;
  action?: ReactNode;
  /** Shown above the list whatever its state, such as a form to add an item. */
  actions?: ReactNode;
  /** Receives the items of the page shown and its number (1 for the first). */
  children: (items: T[], page: number) => ReactNode;
}>) {
  const [page, setPage] = useState(1);
  const params = pageParams(page);
  const list = useQuery({
    queryKey: queryKey(params),
    queryFn: () => getApiClient().getPage<T>(path(params)),
    placeholderData: keepPreviousData,
  });
  // The scope is the first page of this resource of this patient.
  const shown = useKeptPage(
    list.data,
    list.isPlaceholderData,
    JSON.stringify(queryKey({})),
  );
  const failed = list.isError && !list.data;
  const retry = (
    <div role="alert" className="flex flex-col items-start gap-2">
      <p className="text-red-700">{failure}</p>
      <button
        type="button"
        onClick={() => void list.refetch()}
        className="btn-secondary"
      >
        Reintentar
      </button>
    </div>
  );
  return (
    <Block id={id} title={title} count={shown?.meta.total} action={action}>
      {actions}
      {list.isPending && !shown && <p>Cargando…</p>}
      {failed && retry}
      {shown && (
        <div
          className="flex flex-col gap-3"
          aria-busy={list.isPlaceholderData || list.isPending}
        >
          {shown.items.length === 0 ? (
            <p>{empty}</p>
          ) : (
            children(shown.items, shown.meta.page)
          )}
          <Pager
            summary={pageSummary(shown.meta, shown.items.length)}
            // The page asked for is the one that failed: ask for it again.
            onPage={(target) =>
              target === page ? void list.refetch() : setPage(target)
            }
          />
        </div>
      )}
    </Block>
  );
}
