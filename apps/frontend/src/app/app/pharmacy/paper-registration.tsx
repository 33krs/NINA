'use client';

import { useIsMutating, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import type { PrescriptionDetail } from '@/lib/dispatch';
import {
  MEDICATIONS_PATH,
  type Medication,
  type Prescription,
} from '@/lib/prescriptions';
import { queryKeys } from '@/lib/query-keys';
import { LoadError } from './load-error';
import { PaperPrescriptionForm } from './paper-prescription-form';
import { PatientCombobox } from '../patient-combobox';

/** While a registration is sent, leaving it would lose what became of it. */
export function useRegistrationInFlight(): boolean {
  return (
    useIsMutating({ mutationKey: queryKeys.pharmacy.dispatch.register() }) > 0
  );
}

/**
 * Registers a prescription written on paper: of a patient searched here, or
 * copying another prescription.
 */
export function PaperRegistration({
  source,
  onClose,
  onRegistered,
}: Readonly<{
  source?: PrescriptionDetail;
  onClose: () => void;
  onRegistered: (prescription: Prescription) => void;
}>) {
  const [patient, setPatient] = useState(
    source && {
      id: source.patient.id,
      name: `${source.patient.lastName}, ${source.patient.firstName}`,
    },
  );
  // A copy says which medications can no longer be prescribed, so a list read
  // before will not do: none is kept from one registration to the next.
  const medications = useQuery({
    queryKey: queryKeys.medications.registration(),
    queryFn: () => getApiClient().get<Medication[]>(MEDICATIONS_PATH),
    gcTime: 0,
  });
  const saving = useRegistrationInFlight();

  return (
    <section className="flex flex-col gap-3">
      <button
        type="button"
        disabled={saving}
        onClick={onClose}
        className="btn-secondary self-start px-3 py-1"
      >
        {source ? 'Volver a la receta' : 'Volver a la cola'}
      </button>
      <h3 className="font-semibold">
        {source ? `Copia de la receta N.º ${source.number}` : 'Receta en papel'}
      </h3>
      {!patient ? (
        // A passive patient's record is frozen, so only active ones are offered.
        <PatientCombobox
          label="Paciente (nombre o RUT)"
          name="filterPatient"
          status="ACTIVE"
          onChoose={({ id, firstName, lastName }) =>
            setPatient({ id, name: `${lastName}, ${firstName}` })
          }
        />
      ) : (
        <>
          <p className="flex flex-wrap items-center gap-2">
            Paciente: {patient.name}
            {!source && (
              <button
                type="button"
                disabled={saving}
                onClick={() => setPatient(undefined)}
                className="btn-secondary px-3 py-1"
              >
                Cambiar paciente
              </button>
            )}
          </p>
          {medications.isError && !medications.data && (
            <LoadError
              message="No se pudieron cargar los medicamentos."
              onRetry={() => void medications.refetch()}
            />
          )}
          {medications.isPending && <p>Cargando medicamentos…</p>}
          {medications.data && (
            <PaperPrescriptionForm
              key={patient.id}
              patientId={patient.id}
              medications={medications.data}
              source={source}
              onRegistered={onRegistered}
            />
          )}
        </>
      )}
    </section>
  );
}
