import { PrescriptionStatus, type Prisma } from '@prisma/client';

/**
 * The states pharmacy works with, as RAYEN names them: "Por despachar",
 * "Pendiente", "Despachada", "Anulada", "Rechazada" and "Cerrada". The first two
 * are both ISSUED: what was delivered tells them apart, so it is never stored.
 */
export const PRESCRIPTION_STATES = [
  'TO_DISPATCH',
  'PARTIAL',
  'DISPENSED',
  'CANCELLED',
  'REJECTED',
  'CLOSED',
] as const;

export type PrescriptionState = (typeof PRESCRIPTION_STATES)[number];

export const prescriptionState = (
  status: PrescriptionStatus,
  hasDeliveries: boolean,
): PrescriptionState => {
  if (status !== PrescriptionStatus.ISSUED) return status;
  return hasDeliveries ? 'PARTIAL' : 'TO_DISPATCH';
};

const DELIVERED = { some: { dispensingAllocations: { some: {} } } };

/** The prescriptions in a state. */
export function inState(
  state: PrescriptionState,
): Prisma.PrescriptionWhereInput {
  const status = PrescriptionStatus.ISSUED;
  if (state === 'TO_DISPATCH') return { status, NOT: { items: DELIVERED } };
  if (state === 'PARTIAL') return { status, items: DELIVERED };
  return { status: state };
}
