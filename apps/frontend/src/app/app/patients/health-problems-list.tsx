'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { chileDay } from '@/lib/agenda';
import { getApiClient } from '@/lib/api';
import {
  problemDates,
  problemLabel,
  resolutionError,
  resolveHealthProblemFailureMessage,
  resolveHealthProblemInput,
  resolveHealthProblemPath,
  showsNoActiveNotice,
  splitProblems,
  type HealthProblem,
} from '@/lib/health-problems';
import {
  gesFailureMessage,
  gesNote,
  gesProblemOf,
  patientGesPath,
  type GesAnswer,
} from '@/lib/ges';
import { queryKeys } from '@/lib/query-keys';

/**
 * The problems of one page: the active ones first, each with a button to
 * resolve it, then the resolved history. A passive patient's list is read-only.
 */
export function HealthProblemsList({
  patientId,
  items,
  page,
  passive,
}: Readonly<{
  patientId: string;
  items: HealthProblem[];
  /** The page shown: the active problems are all on the first one. */
  page: number;
  passive: boolean;
}>) {
  const { active, resolved } = splitProblems(items);
  // The guarantees of the active problems of the patient. Its key sits under
  // the problems, so adding or resolving one refreshes it.
  const ges = useQuery({
    queryKey: queryKeys.healthProblems.ges(patientId),
    queryFn: () => getApiClient().get<GesAnswer>(patientGesPath(patientId)),
  });
  return (
    <div className="flex flex-col gap-3">
      {ges.isError && <p className="text-red-700">{gesFailureMessage()}</p>}
      {active.length === 0 ? (
        showsNoActiveNotice(page, active.length) && (
          <p>Sin problemas activos.</p>
        )
      ) : (
        <ul
          aria-label="Problemas activos"
          className="flex flex-col divide-y rounded border"
        >
          {active.map((problem) => (
            <ActiveProblem
              key={problem.id}
              patientId={patientId}
              problem={problem}
              gesProblem={gesProblemOf(ges.data?.guarantees, problem.code)}
              passive={passive}
            />
          ))}
        </ul>
      )}
      {resolved.length > 0 && (
        <section className="flex flex-col gap-1">
          <h3 className="font-medium">Resueltos</h3>
          <ul
            aria-label="Problemas resueltos"
            className="flex flex-col divide-y rounded border"
          >
            {resolved.map((problem) => (
              <li key={problem.id} className="flex flex-col px-3 py-2">
                <span>{problemLabel(problem)}</span>
                <span className="text-gray-600">{problemDates(problem)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ActiveProblem({
  patientId,
  problem,
  gesProblem,
  passive,
}: Readonly<{
  patientId: string;
  problem: HealthProblem;
  /** The GES problem this one matches, or null when it has no guarantee. */
  gesProblem: string | null;
  passive: boolean;
}>) {
  const queryClient = useQueryClient();
  const [resolving, setResolving] = useState(false);
  const [day, setDay] = useState('');
  const [problemText, setProblemText] = useState<string | null>(null);
  const today = chileDay(new Date());
  const resolve = useMutation({
    mutationFn: (input: { resolvedOn?: string }) =>
      getApiClient().post<HealthProblem>(
        resolveHealthProblemPath(patientId, problem.id),
        input,
      ),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.healthProblems.all(patientId),
      }),
  });

  return (
    <li className="flex flex-col gap-2 px-3 py-2">
      <div className="flex flex-wrap items-center gap-3">
        <span>{problemLabel(problem)}</span>
        <span className="text-gray-600">{problemDates(problem)}</span>
        {gesProblem && (
          <span
            title={gesProblem}
            className="rounded bg-blue-100 px-2 text-sm font-medium text-blue-900"
          >
            GES
          </span>
        )}
        {!passive && !resolving && (
          <button
            type="button"
            aria-label={`Resolver ${problemLabel(problem)}`}
            onClick={() => setResolving(true)}
            className="rounded border px-3 py-1"
          >
            Resolver
          </button>
        )}
      </div>
      {gesProblem && <p className="text-sm">{gesNote(gesProblem)}</p>}
      {!passive && resolving && (
        <form
          noValidate
          aria-label={`Resolver ${problemLabel(problem)}`}
          onSubmit={(event) => {
            event.preventDefault();
            const found = resolutionError(day, problem.startedOn, today);
            setProblemText(found);
            if (found) return;
            resolve.mutate(resolveHealthProblemInput(day));
          }}
          className="flex flex-col gap-2 rounded border p-3"
        >
          <label className="flex flex-col gap-1">
            Fecha de resolución (opcional, por defecto hoy)
            <input
              type="date"
              name="resolvedOn"
              value={day}
              min={problem.startedOn}
              max={today}
              disabled={resolve.isPending}
              aria-invalid={problemText ? true : undefined}
              onChange={(event) => setDay(event.target.value)}
              className="rounded border px-3 py-2"
            />
            {problemText && (
              <span role="alert" className="text-sm text-red-700">
                {problemText}
              </span>
            )}
          </label>
          {resolve.isError && (
            <p role="alert" className="text-red-700">
              {resolveHealthProblemFailureMessage(resolve.error)}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={resolve.isPending}
              className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
            >
              {resolve.isPending ? 'Resolviendo…' : 'Confirmar resolución'}
            </button>
            <button
              type="button"
              disabled={resolve.isPending}
              onClick={() => {
                setResolving(false);
                setProblemText(null);
                resolve.reset();
              }}
              className="rounded border px-3 py-2 disabled:opacity-60"
            >
              Cancelar
            </button>
          </div>
        </form>
      )}
    </li>
  );
}
