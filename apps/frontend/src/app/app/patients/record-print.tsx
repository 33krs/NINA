'use client';

/* global HTMLDialogElement */

import { useMutation } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { getApiClient } from '@/lib/api';
import type { PatientDetail } from '@/lib/patient-record';
import type { PrintDocument } from '@/lib/printing';
import {
  RECORD_SECTIONS,
  readRecord,
  recordDocument,
  type RecordSection,
} from '@/lib/record-printing';
import { usePrintSheet } from '../print-button';

/** Prints the record of a patient: the sections are chosen first. */
export function RecordPrint({ patient }: Readonly<{ patient: PatientDetail }>) {
  const [choosing, setChoosing] = useState(false);
  const { print, sheet } = usePrintSheet();

  return (
    <>
      <button
        type="button"
        onClick={() => setChoosing(true)}
        className="btn-secondary"
      >
        Imprimir ficha
      </button>
      {choosing && (
        <SectionChooser
          patient={patient}
          onClose={() => setChoosing(false)}
          onRead={(document) => print([document])}
        />
      )}
      {sheet}
    </>
  );
}

const EVERY = RECORD_SECTIONS.map(([key]) => key);

function SectionChooser({
  patient,
  onClose,
  onRead,
}: Readonly<{
  patient: PatientDetail;
  onClose: () => void;
  onRead: (document: PrintDocument) => void;
}>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [chosen, setChosen] = useState<readonly RecordSection[]>(EVERY);
  // Read when asked, so that the paper says what is recorded now.
  const read = useMutation({
    mutationFn: (sections: ReadonlySet<RecordSection>) =>
      readRecord(getApiClient(), patient.id, sections),
  });

  const print = () => {
    const sections = new Set(chosen);
    // These callbacks do not run once the dialog is gone, so one closed while
    // reading prints nothing.
    read.mutate(sections, {
      onSuccess: (data) => {
        dialog.current?.close();
        onRead(recordDocument(patient, sections, data, new Date()));
      },
    });
  };

  return (
    <dialog
      ref={(node) => {
        dialog.current = node;
        if (node && !node.open) node.showModal();
      }}
      aria-labelledby={title}
      onClose={onClose}
      className="card m-auto w-[min(36rem,calc(100vw-2rem))] backdrop:bg-black/40"
    >
      <div className="flex flex-col gap-3">
        <h2 id={title} className="text-lg font-semibold">
          Imprimir ficha
        </h2>
        <fieldset className="flex flex-col items-start gap-1">
          <legend className="mb-1">
            Elige las secciones que quieres imprimir
          </legend>
          <button
            type="button"
            onClick={() => setChosen(chosen.length ? [] : EVERY)}
            className="btn-secondary px-3 py-1"
          >
            {chosen.length ? 'Desmarcar todo' : 'Marcar todo'}
          </button>
          <div className="grid w-full gap-x-4 gap-y-1 sm:grid-cols-2">
            {RECORD_SECTIONS.map(([key, label]) => (
              <label key={key} className="flex gap-2">
                <input
                  type="checkbox"
                  checked={chosen.includes(key)}
                  onChange={(event) =>
                    setChosen(
                      event.target.checked
                        ? [...chosen, key]
                        : chosen.filter((section) => section !== key),
                    )
                  }
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        {chosen.length === 0 && <p>Elige al menos una sección.</p>}
        {read.isError && (
          <p role="alert" className="text-red-700">
            No se pudo cargar la ficha completa. No se imprimió nada.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={chosen.length === 0 || read.isPending}
            onClick={print}
            className="btn-primary"
          >
            {read.isPending ? 'Preparando…' : 'Imprimir'}
          </button>
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            className="btn-secondary"
          >
            Cancelar
          </button>
        </div>
      </div>
    </dialog>
  );
}
