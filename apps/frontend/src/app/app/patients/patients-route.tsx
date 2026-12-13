'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { patientIdFromSearch } from '@/lib/patient-record';
import { PatientSheet } from './patient-sheet';
import { PatientsScreen } from './patients-screen';

/**
 * /app/patients is the search; /app/patients?id= is the sheet of one patient.
 * The export is static, so the patient travels in the query and not in a path.
 */
export function PatientsRoute() {
  return (
    <Suspense fallback={<p>Cargando…</p>}>
      <Route />
    </Suspense>
  );
}

function Route() {
  const raw = useSearchParams().get('id');
  if (raw === null) return <PatientsScreen />;
  const id = patientIdFromSearch(raw);
  if (id !== null) return <PatientSheet id={id} />;
  return (
    <section className="flex flex-col gap-3">
      <h1 className="text-2xl font-semibold">Paciente</h1>
      <p role="alert" className="text-red-700">
        El enlace del paciente no es válido.
      </p>
      <a href="/app/patients" className="underline">
        Volver a pacientes
      </a>
    </section>
  );
}
