'use client';

import { useState } from 'react';
import {
  answerText,
  controlHistory,
  scoreText,
  type HealthControlDefinition,
  type HealthControlRecord,
} from '@/lib/health-controls';
import { formatDateTime } from '@/lib/patient-record';
import { useAvailableHealthControls } from './health-control-form';

/**
 * The records of one page, newest first, or, with "Ver historia" on, one table
 * per control with each field in columns by date. Answers are shown with the
 * labels of the control's definition; a record of a control this patient is no
 * longer offered (or of an older version) shows its answers by key.
 */
export function HealthControlRecords({
  patientId,
  items,
}: Readonly<{ patientId: string; items: HealthControlRecord[] }>) {
  const available = useAvailableHealthControls(patientId);
  const [history, setHistory] = useState(false);
  const definitions = available.data ?? [];
  const definitionOf = (record: HealthControlRecord) =>
    definitions.find(
      (definition) =>
        definition.id === record.definitionId &&
        definition.version === record.definitionVersion,
    );
  const withHistory = definitions.filter((definition) =>
    items.some((record) => definitionOf(record) === definition),
  );

  return (
    <div className="flex flex-col gap-2">
      {withHistory.length > 0 && (
        <button
          type="button"
          aria-pressed={history}
          onClick={() => setHistory(!history)}
          className="self-start rounded border px-3 py-1"
        >
          {history ? 'Ver registros' : 'Ver historia'}
        </button>
      )}
      {history ? (
        withHistory.map((definition) => (
          <HistoryTable
            key={definition.id}
            definition={definition}
            records={items.filter(
              (record) => definitionOf(record) === definition,
            )}
          />
        ))
      ) : (
        <ul className="flex flex-col divide-y rounded border">
          {items.map((record) => (
            <RecordItem
              key={record.id}
              record={record}
              definition={definitionOf(record)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function RecordItem({
  record,
  definition,
}: Readonly<{
  record: HealthControlRecord;
  definition: HealthControlDefinition | undefined;
}>) {
  const score = scoreText(record.score);
  const rows = definition
    ? definition.fields
        .filter((field) => record.answers[field.key] !== undefined)
        .map(
          (field) =>
            [
              field.label,
              answerText(field, record.answers[field.key]),
            ] as const,
        )
    : Object.entries(record.answers).map(
        ([key, value]) =>
          [
            key,
            Array.isArray(value) ? value.join(', ') : String(value),
          ] as const,
      );
  return (
    <li className="flex flex-col gap-1 px-3 py-2">
      <p className="flex flex-wrap items-center gap-3">
        <strong>{formatDateTime(record.recordedAt)}</strong>
        <span>{record.title ?? record.definitionId}</span>
        {record.encounterId && (
          <span className="text-gray-600">En encuentro</span>
        )}
        {score && (
          <span className="rounded bg-amber-100 px-2 text-sm text-amber-900">
            {score}
          </span>
        )}
      </p>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-gray-600">{label}</dt>
            <dd className="whitespace-pre-wrap">{value}</dd>
          </div>
        ))}
      </dl>
    </li>
  );
}

function HistoryTable({
  definition,
  records,
}: Readonly<{
  definition: HealthControlDefinition;
  records: HealthControlRecord[];
}>) {
  const { columns, rows } = controlHistory(definition, records);
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full border text-sm">
        <caption className="text-left font-medium">
          Historia: {definition.title}
        </caption>
        <thead>
          <tr>
            <th scope="col" className="border px-2 py-1 text-left">
              Campo
            </th>
            {columns.map((record) => (
              <th
                key={record.id}
                scope="col"
                className="border px-2 py-1 text-left"
              >
                {formatDateTime(record.recordedAt)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row" className="border px-2 py-1 text-left">
                {row.label}
              </th>
              {row.cells.map((cell, index) => (
                <td key={columns[index].id} className="border px-2 py-1">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
