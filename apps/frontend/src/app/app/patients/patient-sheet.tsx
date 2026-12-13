'use client';

import {
  keepPreviousData,
  useQuery,
  type QueryKey,
} from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { getApiClient } from '@/lib/api';
import type { Page } from '@/lib/api-client';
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
  soapSections,
  type Appointment,
  type Encounter,
  type Immunization,
  type PatientDetail,
} from '@/lib/patient-record';
import { pageShown, pageSummary } from '@/lib/patients';
import { queryKeys, type PageParams } from '@/lib/query-keys';
import { EncounterForm } from './encounter-form';
import { Pager } from './pager';

/** The record of one patient: demographics, family, immunizations and the encounter timeline. */
export function PatientSheet({ id }: Readonly<{ id: string }>) {
  // The appointment an encounter is being registered from, and the encounter being edited.
  const [drafting, setDrafting] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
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
            className="rounded border px-3 py-2"
          >
            Reintentar
          </button>
        )}
        <BackLink />
      </section>
    );

  const { family } = patient.data;
  return (
    <section className="flex flex-col gap-6">
      <BackLink />
      <h1 className="text-2xl font-semibold">
        {patient.data.lastName}, {patient.data.firstName}
      </h1>

      <Block title="Datos personales">
        <Fields
          rows={[
            ['RUT', patient.data.rut],
            ['Nombres', patient.data.firstName],
            ['Apellidos', patient.data.lastName],
            ['Fecha de nacimiento', formatDay(patient.data.dateOfBirth)],
          ]}
        />
      </Block>

      <Block title="Familia">
        {family ? (
          <Fields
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

      <PagedBlock<Immunization>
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

      <PagedBlock<Appointment>
        title="Citas"
        empty="Sin citas registradas."
        failure="No se pudieron cargar las citas."
        queryKey={(params) => queryKeys.appointments.forPatient(id, params)}
        path={(params) => patientAppointmentsPath(id, params)}
      >
        {(items) => (
          <ul className="flex flex-col divide-y rounded border">
            {items.map((appointment) => {
              const blocked = encounterBlockReason(appointment);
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
                        className="rounded border px-3 py-1"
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
                  {canEditEncounter(encounter) ? (
                    <button
                      type="button"
                      aria-expanded={editing === encounter.id}
                      onClick={() =>
                        setEditing(
                          editing === encounter.id ? null : encounter.id,
                        )
                      }
                      className="rounded border px-3 py-1"
                    >
                      Editar
                    </button>
                  ) : (
                    <span className="text-gray-600">Solo lectura</span>
                  )}
                </p>
                <Fields
                  rows={soapSections(encounter).map(
                    ({ label, text }) => [label, text] as const,
                  )}
                />
                {editing === encounter.id && (
                  <EncounterForm
                    patientId={id}
                    encounter={encounter}
                    onDone={() => setEditing(null)}
                  />
                )}
              </li>
            ))}
          </ol>
        )}
      </PagedBlock>
    </section>
  );
}

function BackLink() {
  return (
    <a href="/app/patients" className="underline">
      Volver a pacientes
    </a>
  );
}

function Block({
  title,
  children,
}: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-medium">{title}</h2>
      {children}
    </section>
  );
}

function Fields({
  rows,
}: Readonly<{ rows: ReadonlyArray<readonly [string, string]> }>) {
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
  title,
  empty,
  failure,
  queryKey,
  path,
  children,
}: Readonly<{
  title: string;
  empty: string;
  failure: string;
  queryKey: (params: PageParams) => QueryKey;
  path: (params: PageParams) => string;
  children: (items: T[]) => ReactNode;
}>) {
  const [page, setPage] = useState(1);
  const params = pageParams(page);
  const list = useQuery({
    queryKey: queryKey(params),
    queryFn: () => getApiClient().getPage<T>(path(params)),
    placeholderData: keepPreviousData,
  });
  // A page that cannot be read must not take the page already read off the
  // screen, pager included: the query only keeps the previous page while the new
  // one loads, not once it fails. So the last page read is kept here, tied to the
  // patient and resource it came from, and shown until the requested page arrives.
  const scope = JSON.stringify(queryKey({}));
  const [lastRead, setLastRead] = useState<{
    scope: string;
    page: Page<T>;
  } | null>(null);
  if (list.data && !list.isPlaceholderData && list.data !== lastRead?.page)
    setLastRead({ scope, page: list.data });
  const shown = pageShown(list.data, lastRead, scope);
  const failed = list.isError && !list.data;
  const retry = (
    <div role="alert" className="flex flex-col items-start gap-2">
      <p className="text-red-700">{failure}</p>
      <button
        type="button"
        onClick={() => void list.refetch()}
        className="rounded border px-3 py-2"
      >
        Reintentar
      </button>
    </div>
  );
  return (
    <Block title={title}>
      {list.isPending && !shown && <p>Cargando…</p>}
      {failed && retry}
      {shown && (
        <div
          className="flex flex-col gap-3"
          aria-busy={list.isPlaceholderData || list.isPending}
        >
          {shown.items.length === 0 ? <p>{empty}</p> : children(shown.items)}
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
