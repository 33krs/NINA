import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';

/** The namespace of every seed dataset (a fixed, random version-4 UUID). */
const SEED_NAMESPACE = '3f0e2a6c-8d1b-4c57-9a4e-6b2d8f1c0e93';

/** A name-based (version 5, SHA-1) UUID, as defined by RFC 4122. */
export function uuidV5(namespace: string, name: string): string {
  const bytes = createHash('sha1')
    .update(Buffer.from(namespace.replaceAll('-', ''), 'hex'))
    .update(name, 'utf8')
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Everything that shapes a dataset, and the version of how it is built. */
export interface SeedShape {
  readonly version: number;
  readonly professionals: readonly string[];
  readonly families: number;
  readonly patients: number;
  readonly seed: number;
  readonly anchor: string;
}

/**
 * Ids derived from everything that shapes the dataset: the same options always
 * give the same ids, so a second run finds its rows already written, and other
 * options never reuse an id of this dataset.
 */
export function seedIds(
  shape: SeedShape,
): (kind: string, key: string | number) => string {
  // The keys are written in a fixed order, whatever order the caller used.
  // Changing that order changes every id, and a database seeded before would
  // no longer recognize its own rows.
  const name = JSON.stringify({
    version: shape.version,
    professionals: shape.professionals,
    families: shape.families,
    patients: shape.patients,
    seed: shape.seed,
    anchor: shape.anchor,
  });
  const dataset = uuidV5(SEED_NAMESPACE, name);
  return (kind, key) => uuidV5(dataset, `${kind}:${key}`);
}
