'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { getApiClient } from '@/lib/api';
import {
  answersInput,
  availableHealthControlsPath,
  emptyAnswersForm,
  freeControls,
  healthControlInput,
  saveHealthControlFailureMessage,
  type AnswersForm,
  type AnswersFormErrors,
  type HealthControlDefinition,
  type HealthControlField,
  type HealthControlInput,
  type HealthControlRecord,
} from '@/lib/health-controls';
import { queryKeys } from '@/lib/query-keys';
import { GeneralRecord } from './general-record';
import { DateInput } from '../date-input';

/** The controls this patient is offered, shared by the recorder and the list. */
export function useAvailableHealthControls(patientId: string) {
  return useQuery({
    queryKey: queryKeys.healthControls.available(patientId),
    queryFn: () =>
      getApiClient().get<HealthControlDefinition[]>(
        availableHealthControlsPath(patientId),
      ),
  });
}

/**
 * Chooses one of the controls the patient is offered and records it. Like the
 * vital signs form: with `onDone` it closes after a save; without it (inside an
 * encounter being edited) it empties itself and says the control was saved.
 * With `definitionId` the control is fixed and not chosen, and
 * `initialAnswers` start the form (the supervision calendar records one of its
 * controls this way).
 */
export function HealthControlRecorder({
  patientId,
  encounterId,
  onDone,
  definitionId,
  initialAnswers,
}: Readonly<{
  patientId: string;
  encounterId?: string;
  onDone?: () => void;
  definitionId?: string;
  initialAnswers?: AnswersForm;
}>) {
  const available = useAvailableHealthControls(patientId);
  const [chosen, setChosen] = useState<string | null>(null);

  if (available.isPending) return <p>Cargando controles…</p>;
  if (available.isError)
    return (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p className="text-red-700">No se pudieron cargar los controles.</p>
        <button
          type="button"
          onClick={() => void available.refetch()}
          className="btn-secondary"
        >
          Reintentar
        </button>
      </div>
    );
  const definitions = definitionId
    ? available.data
    : freeControls(available.data);
  if (definitions.length === 0)
    return (
      <div className="flex flex-col items-start gap-2">
        <p>No hay controles disponibles para la edad de este paciente.</p>
        {onDone && (
          <button type="button" onClick={onDone} className="btn-secondary">
            Cancelar
          </button>
        )}
      </div>
    );
  const fixed = definitionId
    ? definitions.find((candidate) => candidate.id === definitionId)
    : undefined;
  if (definitionId && !fixed)
    return (
      <div className="flex flex-col items-start gap-2">
        <p>Este control no está disponible para este paciente.</p>
        {onDone && (
          <button type="button" onClick={onDone} className="btn-secondary">
            Cancelar
          </button>
        )}
      </div>
    );
  const definition =
    fixed ??
    definitions.find((candidate) => candidate.id === chosen) ??
    definitions[0];
  return (
    <div className="mt-2 flex flex-col gap-2">
      <GeneralRecord patientId={patientId} />
      {definitions.length > 1 && !fixed && (
        <label className="flex flex-col gap-1">
          Control
          <select
            name="definitionId"
            value={definition.id}
            onChange={(event) => setChosen(event.target.value)}
            className="rounded border px-3 py-2"
          >
            {definitions.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.title}
              </option>
            ))}
          </select>
        </label>
      )}
      <HealthControlForm
        key={`${definition.id}@${definition.version}`}
        patientId={patientId}
        definition={definition}
        encounterId={encounterId}
        onDone={onDone}
        initialAnswers={initialAnswers}
      />
    </div>
  );
}

/** The form of one control, rendered field by field from its definition. */
function HealthControlForm({
  patientId,
  definition,
  encounterId,
  onDone,
  initialAnswers,
}: Readonly<{
  patientId: string;
  definition: HealthControlDefinition;
  encounterId?: string;
  onDone?: () => void;
  initialAnswers?: AnswersForm;
}>) {
  const queryClient = useQueryClient();
  const [values, setValues] = useState<AnswersForm>(() => ({
    ...emptyAnswersForm(definition),
    ...initialAnswers,
  }));
  const [errors, setErrors] = useState<AnswersFormErrors>({});
  const [saved, setSaved] = useState(false);
  // A save can finish after this form is gone: only a form still on screen
  // may close or empty itself.
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  const save = useMutation({
    mutationFn: (input: HealthControlInput) =>
      getApiClient().post<HealthControlRecord>(
        `/patients/${encodeURIComponent(patientId)}/health-controls`,
        input,
      ),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.healthControls.all(patientId),
      }),
    onSuccess: () => {
      if (!onScreen.current) return;
      if (onDone) onDone();
      else {
        setValues(emptyAnswersForm(definition));
        setSaved(true);
      }
    },
  });

  const change = (key: string, value: string | string[]) => {
    setSaved(false);
    setValues((current) => ({ ...current, [key]: value }));
  };

  return (
    <form
      noValidate
      aria-label={definition.title}
      className="flex flex-col gap-3 rounded border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        const result = answersInput(definition, values);
        setErrors(result.ok ? {} : result.errors);
        if (result.ok)
          save.mutate(
            healthControlInput(definition, result.answers, encounterId),
          );
      }}
    >
      <h3 className="font-medium">{definition.title}</h3>
      <p className="text-sm text-gray-600">{definition.description}</p>
      {definition.fields.map((field) => (
        <FieldInput
          key={field.key}
          field={field}
          value={values[field.key]}
          error={errors[field.key]}
          disabled={save.isPending}
          onChange={(value) => change(field.key, value)}
        />
      ))}
      {saved && <p role="status">Control guardado.</p>}
      {save.isError && (
        <p role="alert" className="text-red-700">
          {saveHealthControlFailureMessage(save.error)}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={save.isPending} className="btn-primary">
          {save.isPending ? 'Guardando…' : 'Guardar control'}
        </button>
        {onDone && (
          <button
            type="button"
            disabled={save.isPending}
            onClick={onDone}
            className="btn-secondary"
          >
            Cancelar
          </button>
        )}
      </div>
    </form>
  );
}

/** One field, by its type. Each input is named by the answer key. */
function FieldInput({
  field,
  value,
  error,
  disabled,
  onChange,
}: Readonly<{
  field: HealthControlField;
  value: string | string[] | undefined;
  error?: string;
  disabled: boolean;
  onChange: (value: string | string[]) => void;
}>) {
  const label = `${field.label}${field.required ? ' *' : ''}`;
  const text = typeof value === 'string' ? value : '';
  const invalid = error ? true : undefined;
  const message = error && (
    <span className="text-sm text-red-700">{error}</span>
  );

  if (field.type === 'boolean' || field.type === 'multiselect') {
    const options =
      field.type === 'boolean'
        ? [
            { value: 'yes', label: 'Sí' },
            { value: 'no', label: 'No' },
          ]
        : field.options;
    const chosen = Array.isArray(value) ? value : [];
    return (
      <fieldset className="flex flex-col gap-1" aria-invalid={invalid}>
        <legend>{label}</legend>
        <div className="flex flex-wrap gap-3">
          {options.map((option) => (
            <label key={option.value} className="flex items-center gap-1">
              <input
                type={field.type === 'boolean' ? 'radio' : 'checkbox'}
                name={field.key}
                value={option.value}
                disabled={disabled}
                checked={
                  field.type === 'boolean'
                    ? text === option.value
                    : chosen.includes(option.value)
                }
                onChange={(event) =>
                  onChange(
                    field.type === 'boolean'
                      ? option.value
                      : event.target.checked
                        ? [...chosen, option.value]
                        : chosen.filter((item) => item !== option.value),
                  )
                }
              />
              {option.label}
            </label>
          ))}
        </div>
        {message}
      </fieldset>
    );
  }

  return (
    <label className="flex flex-col gap-1">
      {field.type === 'number' && field.unit
        ? `${label} (${field.unit})`
        : label}
      {field.type === 'select' ? (
        <select
          name={field.key}
          value={text}
          disabled={disabled}
          aria-invalid={invalid}
          onChange={(event) => onChange(event.target.value)}
          className="rounded border px-3 py-2"
        >
          <option value="">Sin respuesta</option>
          {field.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ) : field.type === 'text' ? (
        <textarea
          name={field.key}
          rows={8}
          value={text}
          disabled={disabled}
          aria-invalid={invalid}
          maxLength={field.maxLength}
          onChange={(event) => onChange(event.target.value)}
          className="rounded border px-3 py-2"
        />
      ) : field.type === 'date' ? (
        <DateInput
          name={field.key}
          value={text}
          disabled={disabled}
          aria-invalid={invalid}
          onChange={onChange}
        />
      ) : (
        <input
          name={field.key}
          type="text"
          inputMode={
            field.type === 'number'
              ? field.decimals === 0
                ? 'numeric'
                : 'decimal'
              : undefined
          }
          value={text}
          disabled={disabled}
          aria-invalid={invalid}
          onChange={(event) => onChange(event.target.value)}
          className="rounded border px-3 py-2"
        />
      )}
      {message}
    </label>
  );
}
