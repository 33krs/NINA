'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { addDays, chileDay } from '@/lib/agenda';
import { getApiClient } from '@/lib/api';
import { ApiError } from '@/lib/api-client';
import {
  DEPLETED_MEDICATIONS_PATH,
  DURATION_UNITS,
  EVERY_UNITS,
  MAX_INSTRUCTIONS,
  MAX_PRESCRIPTION_ITEMS,
  MAX_VALIDITY_DAYS,
  MEDICATIONS_PATH,
  PRESCRIPTION_TYPE_GROUPS,
  deliveryLine,
  emptyPrescriptionLine,
  isSplitType,
  lineDelivery,
  lineTotal,
  newPrescriptionValidity,
  prescriptionInput,
  savePrescriptionFailureMessage,
  type DurationUnit,
  type Medication,
  type PosologyUnit,
  type Prescription,
  type PrescriptionInput,
  type PrescriptionLine,
  type PrescriptionType,
  type PrescriptionValidity,
} from '@/lib/prescriptions';
import { queryKeys } from '@/lib/query-keys';

/**
 * Prescribes medications from an open encounter: the type and validity, and a
 * line per medication with its posology and the total it adds up to. Saving
 * empties the form and refreshes the prescriptions.
 */
export function PrescriptionForm({
  patientId,
  encounterId,
}: Readonly<{ patientId: string; encounterId: string }>) {
  const queryClient = useQueryClient();
  const [lines, setLines] = useState<PrescriptionLine[]>(() => [
    emptyPrescriptionLine(),
  ]);
  const [validity, setValidity] = useState(() =>
    newPrescriptionValidity(chileDay(new Date())),
  );
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const medications = useQuery({
    queryKey: queryKeys.medications.catalog(),
    queryFn: () => getApiClient().get<Medication[]>(MEDICATIONS_PATH),
  });
  const save = useMutation({
    mutationFn: (input: PrescriptionInput) =>
      getApiClient().post<Prescription>(
        `/patients/${encodeURIComponent(patientId)}/prescriptions`,
        input,
      ),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.prescriptions.all(patientId),
      }),
    onSuccess: () => {
      setLines([emptyPrescriptionLine()]);
      setValidity(newPrescriptionValidity(chileDay(new Date())));
      setSaved(true);
    },
  });

  // The refusal does not say which one, so the list is asked for it.
  const depleted = useQuery({
    queryKey: queryKeys.medications.depleted(),
    queryFn: () => getApiClient().get<Medication[]>(DEPLETED_MEDICATIONS_PATH),
    enabled:
      save.error instanceof ApiError &&
      save.error.code === 'MEDICATION_DEPLETED',
    staleTime: 0,
  });

  if (medications.isError && !medications.data)
    return (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p className="text-red-700">No se pudieron cargar los medicamentos.</p>
        <button
          type="button"
          onClick={() => void medications.refetch()}
          className="rounded border px-3 py-1"
        >
          Reintentar
        </button>
      </div>
    );
  if (!medications.data) return <p>Cargando medicamentos…</p>;
  if (medications.data.length === 0)
    return <p>No hay medicamentos en el catálogo para recetar.</p>;

  const edited = () => {
    setSaved(false);
    setError(null);
    // The refusal was of what the form no longer says.
    if (save.isError) save.reset();
  };
  const change = (next: PrescriptionLine[]) => {
    edited();
    setLines(next);
  };
  const changeValidity = (next: PrescriptionValidity) => {
    edited();
    setValidity(next);
  };
  const today = chileDay(new Date());
  const changeLine = (index: number, part: Partial<PrescriptionLine>) =>
    change(
      lines.map((line, at) => (at === index ? { ...line, ...part } : line)),
    );

  return (
    <form
      noValidate
      aria-label="Receta"
      className="flex flex-col gap-3 rounded border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        setSaved(false);
        save.reset();
        const result = prescriptionInput(encounterId, lines, validity);
        setError(result.ok ? null : result.error);
        if (result.ok) save.mutate(result.input);
      }}
    >
      <h3 className="font-medium">Receta</h3>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1">
          Tipo de receta
          <select
            name="prescription-type"
            value={validity.type}
            disabled={save.isPending}
            onChange={(event) =>
              // Another type, another validity.
              changeValidity(
                newPrescriptionValidity(
                  today,
                  event.target.value as PrescriptionType,
                ),
              )
            }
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
            min={today}
            max={addDays(today, MAX_VALIDITY_DAYS)}
            value={validity.validUntil}
            disabled={save.isPending}
            onChange={(event) =>
              changeValidity({ ...validity, validUntil: event.target.value })
            }
            className="rounded border px-2 py-1"
          />
        </label>
      </div>
      {lines.map((line, index) => (
        <div key={index} className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">
            Medicamento {index + 1}
            <select
              name={`medication-${index}`}
              value={line.medicationId}
              disabled={save.isPending}
              onChange={(event) =>
                // Another article, other units.
                changeLine(index, {
                  medicationId: event.target.value,
                  units: null,
                })
              }
              className="rounded border px-2 py-1"
            >
              <option value="">Elige un medicamento</option>
              {medications.data.map((medication) => (
                <option key={medication.id} value={medication.id}>
                  {medication.name}
                </option>
              ))}
            </select>
          </label>
          <PosologyFields
            line={line}
            index={index}
            split={isSplitType(validity.type)}
            disabled={save.isPending}
            onChange={(part) => changeLine(index, part)}
          />
          {lines.length > 1 && (
            <button
              type="button"
              disabled={save.isPending}
              aria-label={`Quitar el medicamento ${index + 1}`}
              onClick={() => change(lines.filter((_, at) => at !== index))}
              className="rounded border px-3 py-1 disabled:opacity-60"
            >
              Quitar
            </button>
          )}
        </div>
      ))}
      {saved && <p role="status">Receta guardada.</p>}
      {(error || save.isError) && (
        <p role="alert" className="text-red-700">
          {error ??
            savePrescriptionFailureMessage(
              save.error,
              (depleted.data ?? [])
                .filter(({ id }) =>
                  lines.some((line) => line.medicationId === id),
                )
                .map(({ name }) => name),
            )}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={save.isPending || lines.length >= MAX_PRESCRIPTION_ITEMS}
          onClick={() => change([...lines, emptyPrescriptionLine()])}
          className="rounded border px-3 py-2 disabled:opacity-60"
        >
          Agregar medicamento
        </button>
        <button
          type="submit"
          disabled={save.isPending}
          className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
        >
          {save.isPending ? 'Guardando…' : 'Guardar receta'}
        </button>
      </div>
    </form>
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
  /** Delivered by periods, by its type. */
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
