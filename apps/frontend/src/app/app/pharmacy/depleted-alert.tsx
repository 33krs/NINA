'use client';

import { useQuery } from '@tanstack/react-query';
import { getApiClient } from '@/lib/api';
import {
  DEPLETED_MEDICATIONS_PATH,
  type Medication,
} from '@/lib/prescriptions';
import { queryKeys } from '@/lib/query-keys';
import { LoadError } from './load-error';
import { articleLabel } from '@/lib/pharmacy';

/** The logistic alert: the medications that take no new prescriptions. */
export function DepletedAlert() {
  const depleted = useQuery({
    queryKey: queryKeys.medications.depleted(),
    queryFn: () => getApiClient().get<Medication[]>(DEPLETED_MEDICATIONS_PATH),
  });

  return (
    <section className="card flex flex-col gap-2">
      <h2 className="text-lg font-semibold">Medicamentos agotados</h2>
      {depleted.isError && (
        <LoadError
          message="No se pudieron cargar los medicamentos agotados."
          onRetry={() => void depleted.refetch()}
        />
      )}
      {depleted.isPending && <p>Cargando…</p>}
      {depleted.data?.length === 0 && <p>No hay medicamentos agotados.</p>}
      {!!depleted.data?.length && (
        <>
          <p>No admiten nuevas recetas hasta que haya stock vigente.</p>
          <ul className="list-disc pl-5">
            {depleted.data.map((medication) => (
              <li key={medication.id}>{articleLabel(medication)}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
