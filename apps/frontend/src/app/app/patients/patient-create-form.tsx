'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import {
  createPatientFailureMessage,
  validatePatientForm,
  type CreatePatientInput,
  type Patient,
  type PatientFormErrors,
  type PatientFormValues,
  SEX_OPTIONS,
} from '@/lib/patients';
import { generatePracticeRut } from '@/lib/practice-rut';
import { queryKeys } from '@/lib/query-keys';
import { usePatientStore } from '@/stores/patient-store';

const EMPTY: PatientFormValues = {
  rut: '',
  firstName: '',
  lastName: '',
  dateOfBirth: '',
  sex: '',
};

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

  function field(
    name: Exclude<keyof PatientFormValues, 'sex'>,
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
      className="flex max-w-md flex-col gap-3"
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
          className="rounded border px-3 py-2"
        >
          Generar RUT de práctica
        </button>
      </div>
      {field('firstName', 'Nombres')}
      {field('lastName', 'Apellidos')}
      {field('dateOfBirth', 'Fecha de nacimiento', 'date')}
      <label className="flex flex-col gap-1">
        Sexo
        <select
          name="sex"
          value={values.sex}
          disabled={create.isPending}
          aria-invalid={errors.sex ? true : undefined}
          aria-describedby={errors.sex ? 'sex-error' : undefined}
          onChange={(event) => {
            setValues({
              ...values,
              sex: event.target.value as PatientFormValues['sex'],
            });
            setErrors({ ...errors, sex: undefined });
            setCreated(null);
          }}
          className="rounded border px-3 py-2"
        >
          <option value="">Elige una opción</option>
          {SEX_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {errors.sex && (
          <span id="sex-error" className="text-sm text-red-700">
            {errors.sex}
          </span>
        )}
      </label>
      <button
        type="submit"
        disabled={create.isPending}
        className="self-start rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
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
