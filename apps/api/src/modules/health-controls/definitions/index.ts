import type { HealthControlDefinition } from '../health-control-definitions';
import { GENERAL_CONTROL, GENERAL_CONTROL_V1 } from './general-control';
import { PRACTICE_ADULT_CONTROL } from './practice-adult';
import {
  SUPERVISION_CONTROL,
  SUPERVISION_CONTROL_V1,
} from './supervision-control';

/**
 * Every version of every control, old versions included: a stored record is
 * read with the version it was answered with. Adding a control, or a version
 * of one, means adding it here with its tests; it needs no migration.
 */
export const HEALTH_CONTROL_DEFINITIONS: readonly HealthControlDefinition[] = [
  GENERAL_CONTROL_V1,
  GENERAL_CONTROL,
  PRACTICE_ADULT_CONTROL,
  SUPERVISION_CONTROL_V1,
  SUPERVISION_CONTROL,
];

export function findDefinition(
  id: string,
  version: number,
): HealthControlDefinition | undefined {
  return HEALTH_CONTROL_DEFINITIONS.find(
    (definition) => definition.id === id && definition.version === version,
  );
}

/**
 * The newest version of each control, the only one offered for new records. A
 * control whose newest version is retired is not offered at all.
 */
export function latestDefinitions(): HealthControlDefinition[] {
  const latest = new Map<string, HealthControlDefinition>();
  for (const definition of HEALTH_CONTROL_DEFINITIONS) {
    const current = latest.get(definition.id);
    if (!current || definition.version > current.version)
      latest.set(definition.id, definition);
  }
  return [...latest.values()].filter((definition) => !definition.retired);
}
