import { PrescriptionStatus, type Prisma } from '@prisma/client';
import {
  isExpired,
  notExpired,
  storedDay,
} from '../pharmacy/prescription-validity';
import { chileDay } from '../../common/calendar-day';

/**
 * The states pharmacy works with, as RAYEN names them: "Por despachar",
 * "Pendiente", "Despachada", "Anulada", "Rechazada", "Cerrada" and "Caducada".
 * The first two and the last are all ISSUED: what was delivered and the validity
 * tell them apart, so neither is stored.
 */
export const PRESCRIPTION_STATES = [
  'TO_DISPATCH',
  'PARTIAL',
  'DISPENSED',
  'CANCELLED',
  'REJECTED',
  'CLOSED',
  'EXPIRED',
] as const;

export type PrescriptionState = (typeof PRESCRIPTION_STATES)[number];

export const prescriptionState = (
  status: PrescriptionStatus,
  hasDeliveries: boolean,
  validUntil: string | null,
  now: Date,
): PrescriptionState => {
  if (status !== PrescriptionStatus.ISSUED) return status;
  if (isExpired(validUntil, now)) return 'EXPIRED';
  return hasDeliveries ? 'PARTIAL' : 'TO_DISPATCH';
};

const DELIVERED = { some: { dispensingAllocations: { some: {} } } };

/** The prescriptions in a state. */
export function inState(
  state: PrescriptionState,
  now: Date,
): Prisma.PrescriptionWhereInput {
  const status = PrescriptionStatus.ISSUED;
  if (state === 'EXPIRED')
    return { status, validUntil: { lt: storedDay(chileDay(now)) } };
  if (state === 'TO_DISPATCH')
    return { status, NOT: { items: DELIVERED }, ...notExpired(now) };
  if (state === 'PARTIAL')
    return { status, items: DELIVERED, ...notExpired(now) };
  return { status: state };
}
