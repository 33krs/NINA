'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import {
  createPatientFailureMessage,
  EMPTY_PATIENT_FORM,
  IDENTIFICATION_OPTIONS,
  patientLabel,
  validatePatientForm,
  type CreatePatientInput,
  type Patient,
  type PatientFormErrors,
  type PatientFormValues,
  SEX_OPTIONS,
} from '@/lib/patients';
import {
  FONASA_TIER_OPTIONS,
  HEALTH_INSURANCE_OPTIONS,
} from '@/lib/patient-insurance';
import { generatePracticeRut } from '@/lib/practice-rut';
import { queryKeys } from '@/lib/query-keys';
import { usePatientStore } from '@/stores/patient-store';
import { PatientCombobox } from '../patient-combobox';

const EMPTY = EMPTY_PATIENT_FORM;

/** The form fields chosen from a list rather than typed. */
type ChoiceName = 'sex' | 'healthInsurance' | 'fonasaTier';

/**
 * Finds the mother of a newborn without RUN among the simulated patients, active
 * or passive.
 */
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
    <fieldset
      className="flex flex-col items-start gap-2"
      aria-describedby={error ? 'motherId-error' : undefined}
    >
      <legend>Madre</legend>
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
        <span id="motherId-error" className="text-sm text-red-700">
          {error}
        </span>
      )}
    </fieldset>
  );
}

/** Registers a simulated patient. The form has no control for the simulated flag: the API forces it. */
export function PatientCreateForm() {
  const queryClient = useQueryClient();
  const selectPatient = usePatientStore((state) => state.selectPatient);
  const [values, setValues] = useState<PatientFormValues>(EMPTY);
  const [errors, setErrors] = useState<PatientFormErrors>({});
  const [created, setCreated] = useState<Patient | null>(null);

  const create = useMutation({
    mutationFn: (input: CreatePatientInput) =>
      getApiClient().post<Patient>('/patients', input),
    onSuccess: (patient) => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.patients.lists(),
      });
      selectPatient(patient.id);
      setValues(EMPTY);
      setCreated(patient);
    },
  });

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
          onChange={(event) => {
            setValues({ ...values, [name]: event.target.value });
            setErrors({ ...errors, [name]: undefined });
            setCreated(null);
          }}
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
    name: Exclude<keyof PatientFormValues, ChoiceName | 'identificationType'>,
    label: string,
    type = 'text',
  ) {
    const error = errors[name];
    return (
      <label className="flex flex-col gap-1">
        {label}
        <input
          name={name}
          type={type}
          value={values[name]}
          disabled={create.isPending}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${name}-error` : undefined}
          onChange={(event) => {
            setValues({ ...values, [name]: event.target.value });
            setErrors({ ...errors, [name]: undefined });
            setCreated(null);
          }}
          className="rounded border px-3 py-2"
        />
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
      className="mx-auto flex w-full max-w-md flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        const result = validatePatientForm(values);
        setErrors(result.ok ? {} : result.errors);
        if (result.ok) create.mutate(result.input);
      }}
    >
      <h2 className="text-lg font-medium">Nuevo paciente</h2>
      <p
        role="note"
        className="rounded border border-amber-600 bg-amber-50 p-3 text-amber-900"
      >
        <strong>Usa solo datos ficticios.</strong> No cargues datos de personas
        reales: esta aplicación es de práctica.
      </p>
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
            setCreated(null);
          }}
          className="rounded border px-3 py-2"
        >
          {IDENTIFICATION_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {values.identificationType === 'NEWBORN_NO_RUN' && (
        <MotherPicker
          value={values.motherId}
          error={errors.motherId}
          disabled={create.isPending}
          onChange={(motherId) => {
            setValues({ ...values, motherId });
            setErrors({ ...errors, motherId: undefined });
            setCreated(null);
          }}
        />
      )}
      {values.identificationType === 'FOREIGN_NO_RUN' && (
        <>
          {field('foreignDocumentNumber', 'Número de documento extranjero')}
          {field('foreignDocumentCountry', 'País del documento (dos letras)')}
        </>
      )}
      {values.identificationType === 'RUN' && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex-1">{field('rut', 'RUT')}</div>
          <button
            type="button"
            disabled={create.isPending}
            onClick={() => {
              setValues({ ...values, rut: generatePracticeRut() });
              setErrors({ ...errors, rut: undefined });
              setCreated(null);
            }}
            className="btn-secondary"
          >
            Generar RUT de práctica
          </button>
        </div>
      )}
      {field('firstName', 'Nombres')}
      {field('lastName', 'Apellidos')}
      {field('dateOfBirth', 'Fecha de nacimiento', 'date')}
      {choice('sex', 'Sexo', SEX_OPTIONS)}
      {choice('healthInsurance', 'Previsión', HEALTH_INSURANCE_OPTIONS)}
      {values.healthInsurance === 'FONASA' &&
        choice('fonasaTier', 'Tramo de FONASA', FONASA_TIER_OPTIONS)}
      <fieldset className="flex flex-col gap-3">
        <legend>Edad gestacional al nacer (opcional)</legend>
        {field('gestationalWeeksAtBirth', 'Semanas de gestación', 'number')}
        {field('gestationalDaysAtBirth', 'Días de gestación', 'number')}
      </fieldset>
      {field(
        'birthWeightGrams',
        'Peso al nacer en gramos (opcional)',
        'number',
      )}
      <button
        type="submit"
        disabled={create.isPending}
        className="btn-primary self-start"
      >
        {create.isPending ? 'Creando…' : 'Crear paciente'}
      </button>
      {create.isError && (
        <p role="alert" className="text-red-700">
          {createPatientFailureMessage(create.error)}
        </p>
      )}
      {created && (
        <p role="status" className="text-green-800">
          Paciente creado y seleccionado: {created.lastName},{' '}
          {created.firstName}.
        </p>
      )}
    </form>
  );
}
