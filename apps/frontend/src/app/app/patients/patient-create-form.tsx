'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { chileDay } from '@/lib/agenda';
import { getApiClient } from '@/lib/api';
import { diagnosisKey, diagnosisLabel } from '@/lib/diagnoses';
import {
  asksBirthData,
  createPatientFailureMessage,
  EMPTY_PATIENT_FORM,
  IDENTIFICATION_OPTIONS,
  patientIdentification,
  patientLabel,
  validatePatientForm,
  withDateOfBirth,
  type CreatePatientInput,
  type Patient,
  type PatientFormErrors,
  type PatientFormValues,
  SEX_OPTIONS,
} from '@/lib/patients';
import {
  EMPTY_BACKGROUND_FORM,
  PROBLEMS_AT_CREATION_MAX,
  firstProblemErrors,
  primaryRecordInput,
  validateBackground,
  type FamilyHistoryErrors,
  type FirstProblem,
} from '@/lib/patient-background';
import {
  FONASA_TIER_OPTIONS,
  HEALTH_INSURANCE_OPTIONS,
} from '@/lib/patient-insurance';
import { patientSheetHref } from '@/lib/patient-record';
import { generatePracticeRut } from '@/lib/practice-rut';
import { queryKeys } from '@/lib/query-keys';
import { usePatientStore } from '@/stores/patient-store';
import { PatientCombobox } from '../patient-combobox';
import { BackgroundFields } from './background-fields';
import { DiagnosisSearch } from './diagnosis-search';
import { DateInput } from '../date-input';

/** The form fields chosen from a list rather than typed. */
type ChoiceName = 'sex' | 'healthInsurance' | 'fonasaTier';

const SECTION = 'flex min-w-0 flex-col gap-3 rounded border p-4';

/** Finds the mother of a newborn among the patients, active or passive. */
function MotherPicker({
  value,
  error,
  disabled,
  onChange,
}: Readonly<{
  value: string;
  error?: string;
  disabled: boolean;
  onChange: (motherId: string) => void;
}>) {
  const [mother, setMother] = useState<Patient | null>(null);
  return (
    <div className="flex flex-col items-start gap-2">
      {mother?.id === value ? (
        <p className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange('')}
            className="btn-secondary px-3 py-1"
          >
            Cambiar madre
          </button>
          <strong>{patientLabel(mother)}</strong>
        </p>
      ) : (
        <PatientCombobox
          label="Buscar a la madre por RUT o nombre"
          name="motherSearch"
          status="ALL"
          disabled={disabled}
          onChoose={(patient) => {
            setMother(patient);
            onChange(patient.id);
          }}
        />
      )}
      {error && (
        <span role="alert" className="text-sm text-red-700">
          {error}
        </span>
      )}
    </div>
  );
}

/** The pathologies the patient already has, each with an optional start day. */
function FirstProblems({
  value,
  errors,
  born,
  today,
  disabled,
  onChange,
}: Readonly<{
  value: readonly FirstProblem[];
  errors: Readonly<Record<string, string>>;
  born: string;
  today: string;
  disabled: boolean;
  onChange: (problems: FirstProblem[]) => void;
}>) {
  const full = value.length >= PROBLEMS_AT_CREATION_MAX;
  return (
    <fieldset className={SECTION}>
      <legend className="px-1 font-medium">Patologías (opcional)</legend>
      <DiagnosisSearch
        disabled={disabled}
        isChosen={(found) =>
          value.some(
            ({ diagnosis }) => diagnosisKey(diagnosis) === diagnosisKey(found),
          )
        }
        isBlocked={full}
        notice={
          full && (
            <p>Puedes agregar hasta {PROBLEMS_AT_CREATION_MAX} patologías.</p>
          )
        }
        onChoose={(diagnosis) =>
          onChange([...value, { diagnosis, startedOn: '' }])
        }
      />
      {value.length > 0 && (
        <ul className="flex flex-col divide-y rounded border">
          {value.map(({ diagnosis, startedOn }) => {
            const key = diagnosisKey(diagnosis);
            return (
              <li key={key} className="flex flex-col gap-2 px-3 py-2">
                <strong>{diagnosisLabel(diagnosis)}</strong>
                <div className="flex flex-wrap items-end gap-3">
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={`Quitar ${diagnosisLabel(diagnosis)}`}
                    onClick={() =>
                      onChange(
                        value.filter(
                          (other) => diagnosisKey(other.diagnosis) !== key,
                        ),
                      )
                    }
                    className="btn-secondary"
                  >
                    Quitar
                  </button>
                  <label className="flex flex-col gap-1">
                    Desde (opcional, por defecto hoy)
                    <DateInput
                      name={`problemStartedOn-${key}`}
                      value={startedOn}
                      min={born || undefined}
                      max={today}
                      disabled={disabled}
                      onChange={(date) =>
                        onChange(
                          value.map((other) =>
                            diagnosisKey(other.diagnosis) === key
                              ? { ...other, startedOn: date }
                              : other,
                          ),
                        )
                      }
                      className="rounded border px-3 py-2"
                    />
                  </label>
                </div>
                {errors[key] && (
                  <span role="alert" className="text-sm text-red-700">
                    {errors[key]}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </fieldset>
  );
}

/** Says the record was created, and offers what comes next. */
function CreatedPanel({
  patient,
  onAnother,
}: Readonly<{ patient: Patient; onAnother: () => void }>) {
  const panel = useRef<globalThis.HTMLElement>(null);
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: 'center' });
  }, []);
  return (
    <section
      ref={panel}
      tabIndex={-1}
      aria-label="Ficha creada"
      className="flex flex-col items-start gap-3 rounded border border-green-700 bg-green-50 p-4"
    >
      <h2 className="text-lg font-medium text-green-900">Ficha creada</h2>
      <p>
        <strong>
          {patient.lastName}, {patient.firstName}
        </strong>{' '}
        · {patientIdentification(patient)}. Quedó como paciente activo.
      </p>
      <div className="flex flex-wrap gap-2">
        <a href={patientSheetHref(patient.id)} className="btn-primary">
          Ir a la ficha
        </a>
        <button type="button" onClick={onAnother} className="btn-secondary">
          Agregar otro paciente
        </button>
      </div>
    </section>
  );
}

/**
 * Creates a simulated patient with its primary record: who the patient is, its
 * birth when it is a small child, its background and its pathologies. All of
 * it is stored in one request, so a record is never left half created.
 */
export function PatientCreateForm() {
  const queryClient = useQueryClient();
  const selectPatient = usePatientStore((state) => state.selectPatient);
  const [values, setValues] = useState<PatientFormValues>(EMPTY_PATIENT_FORM);
  const [errors, setErrors] = useState<PatientFormErrors>({});
  const [background, setBackground] = useState(EMPTY_BACKGROUND_FORM);
  const [familyErrors, setFamilyErrors] = useState<FamilyHistoryErrors>({});
  const [problems, setProblems] = useState<FirstProblem[]>([]);
  const [problemErrors, setProblemErrors] = useState<Record<string, string>>(
    {},
  );
  const [incomplete, setIncomplete] = useState(false);
  const [created, setCreated] = useState<Patient | null>(null);
  const today = chileDay(new Date());
  const birth = asksBirthData(values.dateOfBirth, today);

  const create = useMutation({
    mutationFn: ({
      person,
      record,
    }: {
      person: CreatePatientInput;
      record: ReturnType<typeof primaryRecordInput>;
    }) => getApiClient().post<Patient>('/patients', { ...person, ...record }),
    onSuccess: (patient) => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.patients.lists(),
      });
      selectPatient(patient.id);
      setValues(EMPTY_PATIENT_FORM);
      setBackground(EMPTY_BACKGROUND_FORM);
      setProblems([]);
      setCreated(patient);
    },
  });

  if (created)
    return (
      <CreatedPanel patient={created} onAnother={() => setCreated(null)} />
    );

  const set = (change: Partial<PatientFormValues>) => {
    setValues({ ...values, ...change });
    setErrors({
      ...errors,
      ...Object.fromEntries(
        Object.keys(change).map((name) => [name, undefined]),
      ),
    });
  };

  function choice(
    name: ChoiceName,
    label: string,
    options: ReadonlyArray<{ value: string; label: string }>,
  ) {
    const error = errors[name];
    return (
      <label className="flex flex-col gap-1">
        {label}
        <select
          name={name}
          value={values[name]}
          disabled={create.isPending}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${name}-error` : undefined}
          onChange={(event) => set({ [name]: event.target.value })}
          className="rounded border px-3 py-2"
        >
          <option value="">Elige una opción</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {error && (
          <span id={`${name}-error`} className="text-sm text-red-700">
            {error}
          </span>
        )}
      </label>
    );
  }

  function field(
    name: Exclude<
      keyof PatientFormValues,
      ChoiceName | 'identificationType' | 'motherByHand'
    >,
    label: string,
    type = 'text',
  ) {
    const error = errors[name];
    const shared = {
      name,
      disabled: create.isPending,
      'aria-invalid': error ? true : undefined,
      'aria-describedby': error ? `${name}-error` : undefined,
      className: 'w-full min-w-0 rounded border px-3 py-2',
    };
    return (
      <label className="flex flex-col gap-1">
        {label}
        {type === 'date' ? (
          <DateInput
            {...shared}
            value={values[name]}
            max={today}
            onChange={(date) => {
              setValues(withDateOfBirth(values, date, today));
              setErrors({});
              setProblemErrors({});
            }}
          />
        ) : (
          <input
            {...shared}
            type={type}
            value={values[name]}
            onChange={(event) => set({ [name]: event.target.value })}
          />
        )}
        {error && (
          <span id={`${name}-error`} className="text-sm text-red-700">
            {error}
          </span>
        )}
      </label>
    );
  }

  return (
    <form
      noValidate
      aria-label="Agregar paciente"
      className="flex w-full max-w-2xl flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const person = validatePatientForm(values);
        const record = validateBackground(background);
        const wrongProblems = firstProblemErrors(problems, {
          today,
          born: values.dateOfBirth,
        });
        setErrors(person.ok ? {} : person.errors);
        setFamilyErrors(record.ok ? {} : record.errors);
        setProblemErrors(wrongProblems);
        const ready =
          person.ok && record.ok && Object.keys(wrongProblems).length === 0;
        setIncomplete(!ready);
        if (ready)
          create.mutate({
            person: person.input,
            record: primaryRecordInput(record.input, problems),
          });
      }}
    >
      <p
        role="note"
        className="rounded border border-amber-600 bg-amber-50 p-3 text-amber-900"
      >
        <strong>Usa solo datos ficticios.</strong> No cargues datos de personas
        reales: esta aplicación es de práctica.
      </p>
      <fieldset className={SECTION}>
        <legend className="px-1 font-medium">Datos personales</legend>
        {field('dateOfBirth', 'Fecha de nacimiento', 'date')}
        <label className="flex flex-col gap-1">
          Identificación
          <select
            name="identificationType"
            value={values.identificationType}
            disabled={create.isPending}
            onChange={(event) => {
              setValues({
                ...values,
                identificationType: event.target
                  .value as PatientFormValues['identificationType'],
              });
              setErrors({});
            }}
            className="rounded border px-3 py-2"
          >
            {IDENTIFICATION_OPTIONS.filter(
              ({ value }) => birth || value !== 'NEWBORN_NO_RUN',
            ).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        {values.identificationType === 'FOREIGN_NO_RUN' && (
          <>
            {field('foreignDocumentNumber', 'Número de documento extranjero')}
            {field('foreignDocumentCountry', 'País del documento (dos letras)')}
          </>
        )}
        {values.identificationType === 'RUN' && (
          <div className="flex flex-wrap items-end gap-2">
            {/* Its width holds a whole RUT: the button goes below if not. */}
            <div className="min-w-44 flex-1">{field('rut', 'RUT')}</div>
            <button
              type="button"
              disabled={create.isPending}
              onClick={() => set({ rut: generatePracticeRut() })}
              className="btn-secondary"
            >
              Generar RUT de práctica
            </button>
          </div>
        )}
        {field('firstName', 'Nombres')}
        {field('lastName', 'Apellidos')}
        {choice('sex', 'Sexo', SEX_OPTIONS)}
        {choice('healthInsurance', 'Previsión', HEALTH_INSURANCE_OPTIONS)}
        {values.healthInsurance === 'FONASA' &&
          choice('fonasaTier', 'Tramo de FONASA', FONASA_TIER_OPTIONS)}
      </fieldset>

      {values.identificationType === 'NEWBORN_NO_RUN' && (
        <fieldset className={SECTION}>
          <legend className="px-1 font-medium">Madre</legend>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              name="motherByHand"
              checked={values.motherByHand}
              disabled={create.isPending}
              onChange={(event) => {
                setValues({ ...values, motherByHand: event.target.checked });
                setErrors({});
              }}
            />
            La madre no tiene ficha: escribir sus datos
          </label>
          {values.motherByHand ? (
            <>
              {field('motherName', 'Nombre completo de la madre')}
              {field('motherRut', 'RUT de la madre')}
            </>
          ) : (
            <MotherPicker
              value={values.motherId}
              error={errors.motherId}
              disabled={create.isPending}
              onChange={(motherId) => set({ motherId })}
            />
          )}
        </fieldset>
      )}

      {birth && (
        <fieldset className={SECTION}>
          <legend className="px-1 font-medium">Nacimiento (opcional)</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {field('gestationalWeeksAtBirth', 'Semanas de gestación', 'number')}
            {field('gestationalDaysAtBirth', 'Días de gestación', 'number')}
          </div>
          {field('birthWeightGrams', 'Peso al nacer en gramos', 'number')}
        </fieldset>
      )}

      <BackgroundFields
        values={background}
        errors={familyErrors}
        disabled={create.isPending}
        onChange={(next) => {
          setBackground(next);
          setFamilyErrors({});
        }}
      />
      <FirstProblems
        value={problems}
        errors={problemErrors}
        born={values.dateOfBirth}
        today={today}
        disabled={create.isPending}
        onChange={(next) => {
          setProblems(next);
          setProblemErrors({});
        }}
      />

      <button
        type="submit"
        disabled={create.isPending}
        className="btn-primary self-start"
      >
        {create.isPending ? 'Creando…' : 'Crear ficha'}
      </button>
      {incomplete && (
        <p role="alert" className="text-red-700">
          Revisa los campos marcados en rojo.
        </p>
      )}
      {create.isError && (
        <p role="alert" className="text-red-700">
          {createPatientFailureMessage(create.error)}
        </p>
      )}
    </form>
  );
}
