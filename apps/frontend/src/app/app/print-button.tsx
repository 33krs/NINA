'use client';

import { useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { formatDateTime } from '@/lib/patient-record';
import type { PrintDocument } from '@/lib/printing';

// Only one sheet at a time, also where the browser never says it has printed.
let takeDown = () => {};

/**
 * Prints what `documents` answers, a page each. The sheet hangs from the body,
 * where the print styles leave nothing else; the browser makes the PDF.
 */
export function PrintButton({
  label,
  name,
  documents,
}: Readonly<{
  label: string;
  /** Told apart from others with the same label, for who cannot see where. */
  name?: string;
  documents: () => PrintDocument[];
}>) {
  const [sheet, setSheet] = useState<{
    documents: PrintDocument[];
    printedAt: string;
  }>();
  const print = () => {
    takeDown();
    const remove = () => setSheet(undefined);
    globalThis.addEventListener('afterprint', remove, { once: true });
    takeDown = () => {
      globalThis.removeEventListener('afterprint', remove);
      remove();
    };
    // On the page before the browser reads it.
    flushSync(() =>
      setSheet({
        documents: documents(),
        printedAt: new Date().toISOString(),
      }),
    );
    globalThis.print();
  };

  return (
    <>
      <button
        type="button"
        aria-label={name}
        onClick={print}
        className="btn-secondary self-start px-3 py-1"
      >
        {label}
      </button>
      {sheet &&
        createPortal(
          <div className="print-sheet">
            {sheet.documents.map((document, index) => (
              <Page
                key={index}
                document={document}
                printedAt={sheet.printedAt}
              />
            ))}
          </div>,
          globalThis.document.body,
        )}
    </>
  );
}

const LONG_WORD = /\S{30}/;

/** More than this many columns print across the page. */
const PORTRAIT_COLUMNS = 8;

function Page({
  document,
  printedAt,
}: Readonly<{ document: PrintDocument; printedAt: string }>) {
  const { title, mark, fields, columns, rows, totals, signatures } = document;
  return (
    <article
      className={`text-sm ${columns.length > PORTRAIT_COLUMNS ? 'wide' : ''}`}
    >
      {/* A table header is printed again on every page the sheet runs onto. */}
      <table role="presentation" className="w-full table-fixed text-left">
        <thead>
          <tr>
            <td>
              <header className="border-b pb-1">
                <p>NINA · Establecimiento de práctica</p>
                <p className="font-bold">
                  Simulación: no es un registro oficial
                </p>
                <p>Impreso el {formatDateTime(printedAt)}</p>
              </header>
            </td>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <div className="flex flex-col gap-3 pt-3">
                <h1 className="text-lg font-semibold">{title}</h1>
                {mark && <p className="text-2xl font-bold">{mark}</p>}
                <Pairs pairs={fields} />
                {columns.length > 0 && (
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b">
                        {columns.map((column) => (
                          <th key={column} scope="col" className="pr-2">
                            {column}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row, index) => (
                        <tr key={index} className="border-b align-top">
                          {row.map((cell, at) => (
                            <td
                              key={columns[at]}
                              // Words stay whole unless one cannot fit anyway.
                              className={`pr-2 ${LONG_WORD.test(String(cell)) ? '[overflow-wrap:anywhere]' : ''}`}
                            >
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {totals && <Pairs pairs={totals} />}
                {signatures && (
                  <div className="flex break-inside-avoid gap-12 pt-16">
                    {signatures.map((who) => (
                      <p
                        key={who}
                        className="flex-1 border-t border-black pt-1 text-center"
                      >
                        {who}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </article>
  );
}

function Pairs({ pairs }: Readonly<{ pairs: PrintDocument['fields'] }>) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3">
      {pairs.map(([term, value], index) => (
        <div key={index} className="contents">
          <dt className="font-medium">{term}</dt>
          <dd className="[overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
