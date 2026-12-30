/** A labelled list of a search filter; the first option filters nothing. */
export function FilterSelect({
  label,
  name,
  value,
  all,
  options,
  onChange,
}: Readonly<{
  label: string;
  name: string;
  value: string;
  all: string;
  options: readonly (readonly [string, string])[];
  onChange: (value: string) => void;
}>) {
  return (
    <label className="flex max-w-full min-w-0 flex-col gap-1">
      {label}
      <select
        name={name}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="max-w-full rounded border px-3 py-2"
      >
        <option value="">{all}</option>
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}
