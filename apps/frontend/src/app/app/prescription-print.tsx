'use client';

import { useState } from 'react';
import { labelDocuments, voucherDocument } from '@/lib/printing';
import type { Prescription } from '@/lib/prescriptions';
import { PrintButton } from './print-button';
import { articleLabel } from '@/lib/pharmacy';

type Patient = Parameters<typeof voucherDocument>[1];

/**
 * A prescription printed as a voucher, or as one label per article chosen.
 * `of` names the prescription in the buttons of a list.
 */
export function PrescriptionPrint({
  prescription,
  patient,
  of,
}: Readonly<{
  prescription: Prescription;
  patient: Patient;
  of: string;
}>) {
  const all = () => prescription.items.map((item) => item.id);
  // The articles to label; nothing while labels are not being chosen.
  const [chosen, setChosen] = useState<string[]>();

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <PrintButton
          label="Imprimir voucher"
          name={`Imprimir voucher de ${of}`}
          documents={() => [voucherDocument(prescription, patient)]}
        />
        {/* A label goes on what is handed over, and nothing is. */}
        {!chosen && !prescription.external && (
          <button
            type="button"
            aria-label={`Imprimir etiqueta de ${of}`}
            onClick={() => setChosen(all())}
            className="btn-secondary px-3 py-1"
          >
            Imprimir etiqueta
          </button>
        )}
      </div>
      {chosen && (
        <fieldset className="flex min-w-0 flex-col items-start gap-1 rounded border p-3">
          <legend className="font-medium">
            Selecciona las prescripciones que deseas imprimir
          </legend>
          <button
            type="button"
            onClick={() => setChosen(chosen.length ? [] : all())}
            className="btn-secondary px-3 py-1"
          >
            {chosen.length ? 'Desmarcar todo' : 'Marcar todo'}
          </button>
          {prescription.items.map((item) => (
            <label key={item.id} className="flex gap-2">
              <input
                type="checkbox"
                checked={chosen.includes(item.id)}
                onChange={(event) =>
                  setChosen(
                    event.target.checked
                      ? [...chosen, item.id]
                      : chosen.filter((id) => id !== item.id),
                  )
                }
              />
              {articleLabel(item.medication)}
            </label>
          ))}
          <div className="flex flex-wrap gap-2">
            {chosen.length > 0 ? (
              <PrintButton
                label="Imprimir etiquetas"
                documents={() => labelDocuments(prescription, patient, chosen)}
              />
            ) : (
              <p>Elige al menos un artículo.</p>
            )}
            <button
              type="button"
              onClick={() => setChosen(undefined)}
              className="btn-secondary px-3 py-1"
            >
              Cerrar etiquetas
            </button>
          </div>
        </fieldset>
      )}
    </div>
  );
}
