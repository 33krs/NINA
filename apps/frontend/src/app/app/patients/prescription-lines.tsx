'use client';

import { useQuery } from '@tanstack/react-query';
import { getApiClient } from '@/lib/api';
import { ApiError } from '@/lib/api-client';
import {
  DEPLETED_MEDICATIONS_PATH,
  DURATION_UNITS,
  EVERY_UNITS,
  MAX_INSTRUCTIONS,
  MAX_PRESCRIPTION_ITEMS,
  PRESCRIPTION_TYPE_GROUPS,
  deliveryLine,
  emptyPrescriptionLine,
  lineDelivery,
  lineTotal,
  renalWarning,
  savePrescriptionFailureMessage,
  type DurationUnit,
  type Medication,
  type PosologyUnit,
  type PrescriptionLine,
  type PrescriptionType,
  type PrescriptionValidity,
} from '@/lib/prescriptions';
import { queryKeys } from '@/lib/query-keys';

/** What to tell the user when saving fails; null when it did not. */
export function useSaveFailure(
  error: unknown,
  lines: readonly PrescriptionLine[],
): string | null {
  // The refusal does not say which one, so the list is asked for it.
  const depleted = useQuery({
    queryKey: queryKeys.medications.depleted(),
    queryFn: () => getApiClient().get<Medication[]>(DEPLETED_MEDICATIONS_PATH),
    enabled: error instanceof ApiError && error.code === 'MEDICATION_DEPLETED',
    staleTime: 0,
  });
  if (!error) return null;
  return savePrescriptionFailureMessage(
    error,
    (depleted.data ?? [])
      .filter(({ id }) => lines.some((line) => line.medicationId === id))
      .map(({ name }) => name),
  );
}

/** The type of a prescription and the last day it can be dispensed. */
export function ValidityFields({
  validity,
  min,
  max,
  disabled,
  onType,
  onValidUntil,
}: Readonly<{
  validity: PrescriptionValidity;
  min: string;
  max: string;
  disabled: boolean;
  onType: (type: PrescriptionType) => void;
  onValidUntil: (day: string) => void;
}>) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1">
        Tipo de receta
        <select
          name="prescription-type"
          value={validity.type}
          disabled={disabled}
          onChange={(event) => onType(event.target.value as PrescriptionType)}
          className="rounded border px-2 py-1"
        >
          {PRESCRIPTION_TYPE_GROUPS.map(({ group, types }) => (
            <optgroup key={group} label={group}>
              {types.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        Vigente hasta
        <input
          type="date"
          name="valid-until"
          min={min}
          max={max}
          value={validity.validUntil}
          disabled={disabled}
          onChange={(event) => onValidUntil(event.target.value)}
          className="rounded border px-2 py-1"
        />
      </label>
    </div>
  );
}

/** "Con problemas renales", and what it warns of among the chosen ones. */
export function RenalCheck({
  checked,
  medications,
  lines,
  disabled,
  onChange,
}: Readonly<{
  checked: boolean;
  medications: readonly Medication[];
  lines: readonly PrescriptionLine[];
  disabled: boolean;
  onChange: (checked: boolean) => void;
}>) {
  const warning = renalWarning(
    checked,
    medications.filter(({ id }) =>
      lines.some((line) => line.medicationId === id),
    ),
  );
  return (
    <div className="flex flex-col gap-1">
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          name="renal-impairment"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        Con problemas renales
      </label>
      {warning && (
        <p role="status" className="font-medium text-amber-800">
          {warning}
        </p>
      )}
    </div>
  );
}

/** A line per medication with its posology and what it adds up to. */
export function PrescriptionLines({
  medications,
  lines,
  split,
  disabled,
  onChange,
}: Readonly<{
  medications: readonly Medication[];
  lines: PrescriptionLine[];
  /** Delivered by periods, by its type. */
  split: boolean;
  disabled: boolean;
  onChange: (lines: PrescriptionLine[]) => void;
}>) {
  const changeLine = (index: number, part: Partial<PrescriptionLine>) =>
    onChange(
      lines.map((line, at) => (at === index ? { ...line, ...part } : line)),
    );
  return lines.map((line, index) => (
    <div key={index} className="flex flex-wrap items-end gap-2">
      <label className="flex max-w-full min-w-0 flex-col gap-1">
        Medicamento {index + 1}
        <select
          name={`medication-${index}`}
          value={line.medicationId}
          disabled={disabled}
          onChange={(event) =>
            // Another article, other units.
            changeLine(index, {
              medicationId: event.target.value,
              units: null,
            })
          }
          className="max-w-full rounded border px-2 py-1"
        >
          <option value="">Elige un medicamento</option>
          {medications.map((medication) => (
            <option key={medication.id} value={medication.id}>
              {medication.name}
            </option>
          ))}
        </select>
      </label>
      <PosologyFields
        line={line}
        index={index}
        split={split}
        disabled={disabled}
        onChange={(part) => changeLine(index, part)}
      />
      {lines.length > 1 && (
        <button
          type="button"
          disabled={disabled}
          aria-label={`Quitar el medicamento ${index + 1}`}
          onClick={() => onChange(lines.filter((_, at) => at !== index))}
          className="rounded border px-3 py-1 disabled:opacity-60"
        >
          Quitar
        </button>
      )}
    </div>
  ));
}

export function AddLineButton({
  lines,
  disabled,
  onChange,
}: Readonly<{
  lines: PrescriptionLine[];
  disabled: boolean;
  onChange: (lines: PrescriptionLine[]) => void;
}>) {
  return (
    <button
      type="button"
      disabled={disabled || lines.length >= MAX_PRESCRIPTION_ITEMS}
      onClick={() => onChange([...lines, emptyPrescriptionLine()])}
      className="rounded border px-3 py-2 disabled:opacity-60"
    >
      Agregar medicamento
    </button>
  );
}

/** The dose, "cada", "por" and use instructions of a line, and its units. */
function PosologyFields({
  line,
  index,
  split,
  disabled,
  onChange,
}: Readonly<{
  line: PrescriptionLine;
  index: number;
  split: boolean;
  disabled: boolean;
  onChange: (part: Partial<PrescriptionLine>) => void;
}>) {
  // "Vez" counts applications, so there is nothing to repeat.
  const times = line.durationUnit === 'TIMES';
  const total = lineTotal(line);
  const delivery = split ? deliveryLine(lineDelivery(line)) : null;
  return (
    <>
      <label className="flex flex-col gap-1">
        Dosis
        <input
          name={`dose-${index}`}
          inputMode="decimal"
          value={line.dose}
          disabled={disabled}
          onChange={(event) => onChange({ dose: event.target.value })}
          className="w-20 rounded border px-2 py-1"
        />
      </label>
      {/* Wraps as one, so a unit stays beside its number. */}
      <div className="flex items-end gap-1">
        <label className="flex flex-col gap-1">
          Cada
          <input
            name={`every-${index}`}
            inputMode="numeric"
            value={times ? '' : line.every}
            disabled={disabled || times}
            onChange={(event) => onChange({ every: event.target.value })}
            className="w-20 rounded border px-2 py-1 disabled:opacity-60"
          />
        </label>
        <select
          name={`everyUnit-${index}`}
          aria-label={`Unidad de «cada» del medicamento ${index + 1}`}
          value={line.everyUnit}
          disabled={disabled || times}
          onChange={(event) =>
            onChange({ everyUnit: event.target.value as PosologyUnit })
          }
          className="rounded border px-2 py-1 disabled:opacity-60"
        >
          {EVERY_UNITS.map(([unit, label]) => (
            <option key={unit} value={unit}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className="flex items-end gap-1">
        <label className="flex flex-col gap-1">
          Por
          <input
            name={`duration-${index}`}
            inputMode="numeric"
            value={line.duration}
            disabled={disabled}
            onChange={(event) => onChange({ duration: event.target.value })}
            className="w-20 rounded border px-2 py-1"
          />
        </label>
        <select
          name={`durationUnit-${index}`}
          aria-label={`Unidad de «por» del medicamento ${index + 1}`}
          value={line.durationUnit}
          disabled={disabled}
          onChange={(event) =>
            onChange({
              durationUnit: event.target.value as DurationUnit,
              units: null,
            })
          }
          className="rounded border px-2 py-1"
        >
          {DURATION_UNITS.map(([unit, label]) => (
            <option key={unit} value={unit}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <label className="flex flex-col gap-1">
        Indicaciones de uso
        <input
          name={`instructions-${index}`}
          maxLength={MAX_INSTRUCTIONS}
          value={line.instructions}
          disabled={disabled}
          onChange={(event) => onChange({ instructions: event.target.value })}
          className="rounded border px-2 py-1"
        />
      </label>
      {times ? (
        // A cream used 20 times is one tube, so the units can be corrected.
        <label className="flex flex-col gap-1">
          Unidades a entregar
          <input
            name={`units-${index}`}
            inputMode="numeric"
            value={line.units ?? String(total ?? '')}
            disabled={disabled}
            onChange={(event) => onChange({ units: event.target.value })}
            className="w-24 rounded border px-2 py-1"
          />
        </label>
      ) : (
        <p>Total recetado: {total ?? '—'}</p>
      )}
      {delivery && <p>{delivery}</p>}
    </>
  );
}
