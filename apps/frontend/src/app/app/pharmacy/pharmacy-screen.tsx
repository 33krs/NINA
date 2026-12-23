'use client';

import { useQuery } from '@tanstack/react-query';
import { getApiClient } from '@/lib/api';
import {
  DEPLETED_MEDICATIONS_PATH,
  type Medication,
} from '@/lib/prescriptions';
import { queryKeys } from '@/lib/query-keys';

/** The logistic alert: the medications that take no new prescriptions. */
export function PharmacyScreen() {
  const depleted = useQuery({
    queryKey: queryKeys.medications.depleted(),
    queryFn: () => getApiClient().get<Medication[]>(DEPLETED_MEDICATIONS_PATH),
  });

  return (
    <section className="flex max-w-2xl flex-col gap-4">
      <h1 className="text-xl font-semibold">Farmacia</h1>
      <h2 className="font-semibold">Medicamentos agotados</h2>
      {depleted.isError && (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-red-700">
            No se pudieron cargar los medicamentos agotados.
          </p>
          <button
            type="button"
            onClick={() => void depleted.refetch()}
            className="rounded border px-3 py-1"
          >
            Reintentar
          </button>
        </div>
      )}
      {depleted.isPending && <p>Cargando…</p>}
      {depleted.data?.length === 0 && <p>No hay medicamentos agotados.</p>}
      {!!depleted.data?.length && (
        <>
          <p>No admiten nuevas recetas hasta que haya stock vigente.</p>
          <ul className="list-disc pl-5">
            {depleted.data.map((medication) => (
              <li key={medication.id}>{medication.name}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
