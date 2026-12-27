import {
  BACKGROUND_FIELDS,
  BACKGROUND_TEXT_MAX_LENGTH,
  FAMILY_CONDITION_MAX_LENGTH,
  FAMILY_HISTORY_MAX_ENTRIES,
  FAMILY_RELATIONSHIP_OPTIONS,
  type BackgroundFormValues,
  type FamilyHistoryErrors,
  type FamilyHistoryRow,
  type FamilyRelationship,
} from '@/lib/patient-background';

/**
 * The background of a patient, every field optional: the personal one by theme,
 * and the family one as a condition and who has it.
 */
export function BackgroundFields({
  values,
  errors,
  disabled,
  onChange,
}: Readonly<{
  values: BackgroundFormValues;
  errors: FamilyHistoryErrors;
  disabled: boolean;
  onChange: (values: BackgroundFormValues) => void;
}>) {
  const rows = values.familyHistory;
  const setRows = (familyHistory: FamilyHistoryRow[]) =>
    onChange({ ...values, familyHistory });
  const setRow = (index: number, change: Partial<FamilyHistoryRow>) =>
    setRows(
      rows.map((row, at) => (at === index ? { ...row, ...change } : row)),
    );

  return (
    <>
      <fieldset className="flex min-w-0 flex-col gap-3 rounded border p-4">
        <legend className="px-1 font-medium">
          Antecedentes personales (opcional)
        </legend>
        {BACKGROUND_FIELDS.map(({ name, label }) => (
          <label key={name} className="flex flex-col gap-1">
            {label}
            <textarea
              name={name}
              rows={2}
              value={values[name]}
              maxLength={BACKGROUND_TEXT_MAX_LENGTH}
              disabled={disabled}
              onChange={(event) =>
                onChange({ ...values, [name]: event.target.value })
              }
              className="rounded border px-3 py-2"
            />
          </label>
        ))}
      </fieldset>
      <fieldset className="flex min-w-0 flex-col items-start gap-3 rounded border p-4">
        <legend className="px-1 font-medium">
          Antecedentes familiares (opcional)
        </legend>
        {rows.map((row, index) => (
          <div
            key={index}
            className="flex w-full flex-wrap items-end gap-3 border-b pb-3"
          >
            <label className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
              Patología
              <input
                name={`familyCondition-${index}`}
                value={row.condition}
                maxLength={FAMILY_CONDITION_MAX_LENGTH}
                disabled={disabled}
                aria-describedby={
                  errors[index] ? `family-${index}-error` : undefined
                }
                onChange={(event) =>
                  setRow(index, { condition: event.target.value })
                }
                className="w-full min-w-0 rounded border px-3 py-2"
              />
            </label>
            <label className="flex flex-col gap-1">
              Parentesco
              <select
                name={`familyRelationship-${index}`}
                value={row.relationship}
                disabled={disabled}
                onChange={(event) =>
                  setRow(index, {
                    relationship: event.target.value as FamilyRelationship | '',
                  })
                }
                className="rounded border px-3 py-2"
              >
                <option value="">Elige una opción</option>
                {FAMILY_RELATIONSHIP_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={disabled}
              aria-label={`Quitar el antecedente familiar ${index + 1}`}
              onClick={() => setRows(rows.filter((_, at) => at !== index))}
              className="btn-secondary"
            >
              Quitar
            </button>
            {errors[index] && (
              <span
                id={`family-${index}-error`}
                role="alert"
                className="w-full text-sm text-red-700"
              >
                {errors[index]}
              </span>
            )}
          </div>
        ))}
        <button
          type="button"
          disabled={disabled || rows.length >= FAMILY_HISTORY_MAX_ENTRIES}
          onClick={() =>
            setRows([...rows, { condition: '', relationship: '' }])
          }
          className="btn-secondary px-3 py-1"
        >
          Agregar antecedente familiar
        </button>
      </fieldset>
    </>
  );
}
