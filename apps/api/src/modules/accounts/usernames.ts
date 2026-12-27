const MIN_LENGTH = 3;
const MAX_LENGTH = 32;
/** A base this long still holds a number of three digits after it. */
export const PREFIX_LENGTH = MAX_LENGTH - 3;

/** A name written as a user name would be: "Ana Pérez" becomes "ana.perez". */
export function usernameBase(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’`´]/g, '')
    .split(/[^a-z0-9._-]+/)
    .filter(Boolean)
    .join('.')
    .replace(/\.{2,}/g, '.')
    .replace(/^[._-]+/, '')
    .slice(0, MAX_LENGTH)
    .replace(/[._-]+$/, '');
}

/**
 * A free user name for each name, numbered when taken in the database or
 * earlier in the list; empty when nothing of the name can be written.
 */
export function proposeUsernames(
  names: readonly string[],
  taken: ReadonlySet<string>,
): string[] {
  const used = new Set(taken);
  return names.map((name) => {
    const base = usernameBase(name);
    if (!base) return '';
    let username = base;
    for (
      let number = 2;
      username.length < MIN_LENGTH || used.has(username);
      number++
    ) {
      const suffix = String(number);
      username = `${base.slice(0, MAX_LENGTH - suffix.length)}${suffix}`;
    }
    used.add(username);
    return username;
  });
}
