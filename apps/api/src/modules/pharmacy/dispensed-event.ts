const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/** The publisher and the consumer share this identity contract. */
export function isValidDispensedEvent(
  eventId: unknown,
  prescriptionId: unknown,
): boolean {
  return (
    typeof eventId === 'string' &&
    UUID.test(eventId) &&
    typeof prescriptionId === 'string' &&
    !prescriptionId.includes('\u0000') &&
    prescriptionId.trim() !== ''
  );
}
