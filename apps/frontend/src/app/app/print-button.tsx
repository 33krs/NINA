'use client';

import { useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { formatDateTime } from '@/lib/patient-record';
import type { PrintDocument, PrintSection } from '@/lib/printing';
import { NinaMark, NinaWordmark } from './nina-mark';

// Only one sheet at a time, also where the browser never says it has printed.
let takeDown = () => {};

/**
 * The sheet to hang from the body, where the print styles leave nothing else,
 * and how to print documents on it, a page each; the browser makes the PDF.
 */
export function usePrintSheet() {
  const [printing, setPrinting] = useState<{
    documents: PrintDocument[];
    printedAt: string;
  }>();
  const print = (documents: PrintDocument[]) => {
    takeDown();
    const remove = () => setPrinting(undefined);
    globalThis.addEventListener('afterprint', remove, { once: true });
    takeDown = () => {
      globalThis.removeEventListener('afterprint', remove);
      remove();
    };
    // On the page before the browser reads it.
    flushSync(() =>
      setPrinting({ documents, printedAt: new Date().toISOString() }),
    );
    globalThis.print();
  };
  const sheet =
    printing &&
    createPortal(
      <div className="print-sheet">
        {printing.documents.map((document, index) => (
          <Page
            key={index}
            document={document}
            printedAt={printing.printedAt}
          />
        ))}
      </div>,
      globalThis.document.body,
    );
  return { print, sheet };
}

/** Prints what `documents` answers. */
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
  const { print, sheet } = usePrintSheet();

  return (
    <>
      <button
        type="button"
        aria-label={name}
        onClick={() => print(documents())}
        className="btn-secondary self-start px-3 py-1"
      >
        {label}
      </button>
      {sheet}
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
  const { running, sections, unbroken } = document;
  return (
    <article
      className={`px-[12mm] text-sm ${columns.length > PORTRAIT_COLUMNS ? 'wide' : ''}`}
    >
      {/*
        A table head and foot are printed again on every page the sheet runs
        onto: they carry the letterhead and the top and bottom margins.
      */}
      <table role="presentation" className="w-full table-fixed text-left">
        <thead>
          <tr>
            <td className="pt-[12mm]">
              <header className="flex flex-col gap-1">
                {/* The letterhead: who issues the sheet, apart from its text. */}
                <div className="flex items-center justify-between gap-4 border-b-2 border-blue-700 pb-2">
                  <div className="flex items-center gap-3">
                    <NinaMark className="h-14 w-14 shrink-0" />
                    <div className="flex flex-col items-start gap-1">
                      <NinaWordmark className="h-10" />
                      <p className="font-semibold leading-none">
                        Hospital Cristo Redentor
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="font-bold">
                      Simulación: no es un registro oficial
                    </p>
                    <p>Impreso el {formatDateTime(printedAt)}</p>
                  </div>
                </div>
                {running && <p className="font-medium">{running}</p>}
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
                              className={`pr-2 ${
                                LONG_WORD.test(String(cell))
                                  ? '[overflow-wrap:anywhere]'
                                  : unbroken?.includes(at)
                                    ? 'whitespace-nowrap'
                                    : ''
                              }`}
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
                {sections?.map((section) => (
                  <Section key={section.title} section={section} />
                ))}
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
        <tfoot>
          <tr>
            <td>
              <div className="h-[12mm]" />
            </td>
          </tr>
        </tfoot>
      </table>
    </article>
  );
}

function Section({ section }: Readonly<{ section: PrintSection }>) {
  const { title, entries, empty } = section;
  return (
    <section className="flex flex-col gap-1">
      <h2 className="break-after-avoid border-b border-black font-bold">
        {title}
      </h2>
      {entries.length === 0 && <p>{empty}</p>}
      {entries.map(({ heading, fields, lines }, index) => (
        <div key={index} className="break-inside-avoid">
          {heading && <p className="font-semibold">{heading}</p>}
          {fields && <Pairs pairs={fields} />}
          {lines?.map((line, at) => (
            <p key={at} className="[overflow-wrap:anywhere]">
              {line}
            </p>
          ))}
        </div>
      ))}
    </section>
  );
}

function Pairs({ pairs }: Readonly<{ pairs: PrintDocument['fields'] }>) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3">
      {pairs.map(([term, value], index) => (
        <div key={index} className="contents">
          <dt className="font-medium">{term}</dt>
          <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
