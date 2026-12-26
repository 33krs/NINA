'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { addDays, chileDay } from '@/lib/agenda';
import { getApiClient } from '@/lib/api';
import {
  MAX_VALIDITY_DAYS,
  MEDICATIONS_PATH,
  emptyPrescriptionLine,
  isSplitType,
  newPrescriptionValidity,
  prescriptionInput,
  type Medication,
  type Prescription,
  type PrescriptionInput,
  type PrescriptionLine,
  type PrescriptionValidity,
} from '@/lib/prescriptions';
import { queryKeys } from '@/lib/query-keys';
import {
  AddLineButton,
  PrescriptionLines,
  RenalCheck,
  ValidityFields,
  useSaveFailure,
} from './prescription-lines';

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
  // Off for each new prescription: an external one is the exception.
  const [external, setExternal] = useState(false);
  const [renalImpairment, setRenalImpairment] = useState(false);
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
      setExternal(false);
      setRenalImpairment(false);
      setSaved(true);
    },
  });

  const failure = useSaveFailure(save.error, lines);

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
        if (result.ok)
          save.mutate({
            ...result.input,
            ...(external ? { external } : {}),
            ...(renalImpairment ? { renalImpairment } : {}),
          });
      }}
    >
      <h3 className="font-medium">Receta</h3>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          name="external"
          checked={external}
          disabled={save.isPending}
          onChange={(event) => {
            edited();
            setExternal(event.target.checked);
          }}
        />
        Receta externa
      </label>
      {external && (
        <p>
          El paciente la compra fuera: no reserva stock ni se despacha en
          farmacia.
        </p>
      )}
      <ValidityFields
        validity={validity}
        min={today}
        max={addDays(today, MAX_VALIDITY_DAYS)}
        disabled={save.isPending}
        // Another type, another validity.
        onType={(type) => changeValidity(newPrescriptionValidity(today, type))}
        onValidUntil={(validUntil) =>
          changeValidity({ ...validity, validUntil })
        }
      />
      <PrescriptionLines
        medications={medications.data}
        lines={lines}
        // Bought outside, it has no periodic deliveries.
        split={!external && isSplitType(validity.type)}
        disabled={save.isPending}
        onChange={change}
      />
      <RenalCheck
        checked={renalImpairment}
        medications={medications.data}
        lines={lines}
        disabled={save.isPending}
        onChange={(checked) => {
          edited();
          setRenalImpairment(checked);
        }}
      />
      {saved && <p role="status">Receta guardada.</p>}
      {(error || failure) && (
        <p role="alert" className="text-red-700">
          {error ?? failure}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <AddLineButton
          lines={lines}
          disabled={save.isPending}
          onChange={change}
        />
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
