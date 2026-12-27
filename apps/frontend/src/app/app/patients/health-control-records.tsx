'use client';

import { useState } from 'react';
import {
  answerText,
  controlGroups,
  controlHistory,
  scoreText,
  type HealthControlField,
  type HealthControlRecord,
} from '@/lib/health-controls';
import { formatDateTime } from '@/lib/patient-record';

/**
 * The records of one page, newest first, or, with "Ver historia" on, one table
 * per control with each field in columns by date. Each record brings the fields
 * of the version it was answered with, so a control that is no longer offered
 * is read with its own labels.
 */
export function HealthControlRecords({
  items,
}: Readonly<{ items: HealthControlRecord[] }>) {
  const [history, setHistory] = useState(false);
  const groups = controlGroups(items);

  return (
    <div className="flex flex-col gap-2">
      {groups.length > 0 && (
        <button
          type="button"
          aria-pressed={history}
          onClick={() => setHistory(!history)}
          className="btn-secondary self-start px-3 py-1"
        >
          {history ? 'Ver registros' : 'Ver historia'}
        </button>
      )}
      {history ? (
        groups.map((group) => <HistoryTable {...group} key={group.key} />)
      ) : (
        <ul className="flex flex-col divide-y rounded border">
          {items.map((record) => (
            <RecordItem key={record.id} record={record} />
          ))}
        </ul>
      )}
    </div>
  );
}

function RecordItem({ record }: Readonly<{ record: HealthControlRecord }>) {
  const score = scoreText(record.score);
  const rows = record.fields
    ? record.fields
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
  title,
  fields,
  records,
}: Readonly<{
  title: string;
  fields: HealthControlField[];
  records: HealthControlRecord[];
}>) {
  const { columns, rows } = controlHistory(fields, records);
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full border text-sm">
        <caption className="text-left font-medium">Historia: {title}</caption>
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
