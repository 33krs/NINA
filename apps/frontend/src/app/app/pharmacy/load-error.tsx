/** A list that could not be read, with a way to ask again. */
export function LoadError({
  message,
  onRetry,
}: Readonly<{ message: string; onRetry: () => void }>) {
  return (
    <div role="alert" className="flex flex-col items-start gap-2">
      <p className="text-red-700">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="rounded border px-3 py-1"
      >
        Reintentar
      </button>
    </div>
  );
}
