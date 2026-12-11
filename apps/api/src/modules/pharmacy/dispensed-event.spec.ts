import { describe, expect, it } from '@jest/globals';
import { isValidDispensedEvent } from './dispensed-event';

const eventId = '11111111-1111-4111-8111-111111111111';

describe('isValidDispensedEvent', () => {
  it('accepts a UUID event ID with a nonblank prescription ID', () => {
    expect(isValidDispensedEvent(eventId, 'prescription')).toBe(true);
  });

  it('rejects every identity the consumer would reject', () => {
    expect(isValidDispensedEvent('event-id', 'prescription')).toBe(false);
    expect(isValidDispensedEvent(eventId, '   ')).toBe(false);
    expect(isValidDispensedEvent(eventId, 'pre\u0000scription')).toBe(false);
    expect(isValidDispensedEvent(1, 'prescription')).toBe(false);
    expect(isValidDispensedEvent(eventId, null)).toBe(false);
  });
});
