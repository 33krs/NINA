'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { addDays, chileDay } from '@/lib/agenda';
import { getApiClient } from '@/lib/api';
import { SubmissionUnconfirmedError } from '@/lib/api-client';
import { diagnosisLabel } from '@/lib/diagnoses';
import type { PrescriptionDetail } from '@/lib/dispatch';
import {
  MAX_ORIGIN,
  MAX_PAPER_AGE_DAYS,
  copiedLines,
  emptyPaperFields,
  paperFieldsFrom,
  paperPrescriptionInput,
  paperPrescriptionPath,
  type PaperFields,
  type PaperPrescriptionInput,
} from '@/lib/paper-prescription';
import {
  MAX_VALIDITY_DAYS,
  emptyPrescriptionLine,
  isSplitType,
  newPrescriptionValidity,
  savePrescriptionFailureMessage,
  type Medication,
  type Prescription,
  type PrescriptionLine,
  type PrescriptionValidity,
} from '@/lib/prescriptions';
import { queryKeys } from '@/lib/query-keys';
import { DiagnosisSearch } from '../patients/diagnosis-search';
import {
  AddLineButton,
  PrescriptionLines,
  RenalCheck,
  ValidityFields,
  useSaveFailure,
} from '../patients/prescription-lines';
import {
  EncounterPicker,
  encounterOption,
  type EncounterOption,
} from './paper-encounter-picker';
import { refreshDispatched } from './refresh-dispatched';
import { SameDayPrescriptions } from './same-day-prescriptions';

/** What the form starts with: nothing, or what it copies. */
function startOf(
  source: PrescriptionDetail | undefined,
  medications: readonly Medication[],
  today: string,
) {
  if (!source)
    return {
      fields: emptyPaperFields(today),
      validity: newPrescriptionValidity(today),
      lines: [emptyPrescriptionLine()],
      notes: [] as string[],
      encounter: null,
    };
  const { encounter } = source;
  return {
    fields: paperFieldsFrom(source, today),
    validity: newPrescriptionValidity(today, source.type ?? undefined),
    ...copiedLines(source.items, medications),
    encounter:
      encounter &&
      encounterOption(encounter.id, encounter.date, encounter.diagnosis),
  };
}

/** The date, diagnosis, origin and medications of a paper prescription. */
export function PaperPrescriptionForm({
  patientId,
  medications,
  source,
  onRegistered,
}: Readonly<{
  patientId: string;
  medications: readonly Medication[];
  /** The prescription being copied. */
  source?: PrescriptionDetail;
  onRegistered: (prescription: Prescription) => void;
}>) {
  const queryClient = useQueryClient();
  const today = chileDay(new Date());
  const [start] = useState(() => startOf(source, medications, today));
  const [fields, setFields] = useState<PaperFields>(start.fields);
  const [validity, setValidity] = useState<PrescriptionValidity>(
    start.validity,
  );
  const [lines, setLines] = useState<PrescriptionLine[]>(start.lines);
  const [encounter, setEncounter] = useState<EncounterOption | null>(
    start.encounter,
  );
  const [error, setError] = useState<string | null>(null);
  // A registration whose answer was lost may be saved, whatever is typed or
  // refused afterwards, so it is kept apart from the send in progress.
  const [lost, setLost] = useState<{ date: string; message: string }>();
  const save = useMutation({
    mutationKey: queryKeys.pharmacy.dispatch.register(),
    mutationFn: (input: PaperPrescriptionInput) =>
      getApiClient().post<Prescription>(
        paperPrescriptionPath(patientId),
        input,
      ),
    onSettled: () => refreshDispatched(queryClient, patientId),
    onSuccess: onRegistered,
    onError: (failed, { date }) => {
      if (failed instanceof SubmissionUnconfirmedError)
        setLost({ date, message: savePrescriptionFailureMessage(failed) });
    },
  });
  const failure = useSaveFailure(save.error, lines);
  // The lost answer is told by itself, below.
  const refusal =
    save.error instanceof SubmissionUnconfirmedError ? null : failure;
  const disabled = save.isPending;

  const edited = () => {
    setError(null);
    // The refusal was of what the form no longer says.
    if (save.isError) save.reset();
  };
  const set = (part: Partial<PaperFields>) => {
    edited();
    setFields((current) => ({ ...current, ...part }));
  };
  const changeValidity = (next: PrescriptionValidity) => {
    edited();
    setValidity(next);
  };
  const changeLines = (next: PrescriptionLine[]) => {
    edited();
    setLines(next);
  };

  return (
    <form
      noValidate
      aria-label="Receta en papel"
      className="flex flex-col gap-3 rounded border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        save.reset();
        const result = paperPrescriptionInput(fields, lines, validity);
        setError(result.ok ? null : result.error);
        if (result.ok) save.mutate(result.input);
      }}
    >
      {start.notes.length > 0 && (
        <ul aria-label="Por revisar en la copia" className="flex flex-col">
          {start.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
      <label className="flex flex-col gap-1 self-start">
        Fecha de la receta
        <input
          type="date"
          name="paper-date"
          min={addDays(today, -MAX_PAPER_AGE_DAYS)}
          max={today}
          value={fields.date}
          disabled={disabled}
          onChange={(event) => {
            const date = event.target.value;
            set({ date });
            // The validity counts from the date; half typed, there is none.
            if (date) setValidity(newPrescriptionValidity(date, validity.type));
          }}
          className="rounded border px-2 py-1"
        />
      </label>
      <ValidityFields
        validity={validity}
        min={today}
        max={addDays(fields.date || today, MAX_VALIDITY_DAYS)}
        disabled={disabled}
        onType={(type) =>
          changeValidity(newPrescriptionValidity(fields.date || today, type))
        }
        onValidUntil={(validUntil) =>
          changeValidity({ ...validity, validUntil })
        }
      />
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="font-medium">Diagnóstico</legend>
        <p>
          {fields.diagnosis
            ? `Elegido: ${diagnosisLabel(fields.diagnosis)}`
            : 'Sin elegir.'}
        </p>
        <DiagnosisSearch
          disabled={disabled}
          isChosen={({ code }) => code === fields.diagnosis?.code}
          chooseLabel="Elegir"
          chosenLabel="Elegido"
          onChoose={(diagnosis) => set({ diagnosis })}
        />
      </fieldset>
      <fieldset className="flex min-w-0 flex-col items-start gap-2">
        <legend className="font-medium">Origen</legend>
        {(
          [
            [true, 'Con atención en el sistema'],
            [false, 'Sin atención'],
          ] as const
        ).map(([hasEncounter, label]) => (
          <label key={label} className="flex items-center gap-2">
            <input
              type="radio"
              name="has-encounter"
              checked={fields.hasEncounter === hasEncounter}
              disabled={disabled}
              onChange={() => set({ hasEncounter })}
            />
            {label}
          </label>
        ))}
        {fields.hasEncounter ? (
          <EncounterPicker
            patientId={patientId}
            chosen={encounter}
            disabled={disabled}
            onChoose={(next) => {
              setEncounter(next);
              set({ encounterId: next?.id ?? '' });
            }}
          />
        ) : (
          <label className="flex w-full flex-col gap-1">
            Origen de la receta
            <input
              name="origin"
              maxLength={MAX_ORIGIN}
              value={fields.origin}
              disabled={disabled}
              onChange={(event) => set({ origin: event.target.value })}
              className="rounded border px-2 py-1"
            />
          </label>
        )}
      </fieldset>
      <PrescriptionLines
        medications={medications}
        lines={lines}
        split={isSplitType(validity.type)}
        disabled={disabled}
        onChange={changeLines}
      />
      <RenalCheck
        checked={fields.renalImpairment}
        medications={medications}
        lines={lines}
        disabled={disabled}
        onChange={(renalImpairment) => set({ renalImpairment })}
      />
      {(error || refusal) && (
        <p role="alert" className="text-red-700">
          {error ?? refusal}
        </p>
      )}
      {lost && (
        <>
          <p role="alert" className="text-red-700">
            {lost.message}
          </p>
          <SameDayPrescriptions patientId={patientId} date={lost.date} />
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <AddLineButton
          lines={lines}
          disabled={disabled}
          onChange={changeLines}
        />
        <button
          type="submit"
          disabled={disabled}
          className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
        >
          {disabled ? 'Registrando…' : 'Registrar receta'}
        </button>
      </div>
    </form>
  );
}
