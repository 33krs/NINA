'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { addDays, chileDay } from '@/lib/agenda';
import { getApiClient } from '@/lib/api';
import { ApiError } from '@/lib/api-client';
import {
  DEPLETED_MEDICATIONS_PATH,
  MAX_PRESCRIPTION_ITEMS,
  MAX_VALIDITY_DAYS,
  MEDICATIONS_PATH,
  PRESCRIPTION_TYPE_GROUPS,
  emptyPrescriptionLine,
  newPrescriptionValidity,
  prescriptionInput,
  savePrescriptionFailureMessage,
  type Medication,
  type Prescription,
  type PrescriptionInput,
  type PrescriptionLine,
  type PrescriptionType,
  type PrescriptionValidity,
} from '@/lib/prescriptions';
import { queryKeys } from '@/lib/query-keys';

/**
 * Prescribes medications from an open encounter: the type and validity, and a
 * line per medication with its quantity. Saving empties the form and refreshes the prescriptions.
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
                changeLine(index, { medicationId: event.target.value })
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
          <label className="flex flex-col gap-1">
            Cantidad
            <input
              name={`quantity-${index}`}
              inputMode="numeric"
              value={line.quantity}
              disabled={save.isPending}
              onChange={(event) =>
                changeLine(index, { quantity: event.target.value })
              }
              className="w-24 rounded border px-2 py-1"
            />
          </label>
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
