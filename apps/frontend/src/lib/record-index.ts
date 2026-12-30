/** Where a section of the record starts, measured from the top of the window. */
export interface SectionTop {
  id: string;
  top: number;
}

/**
 * The section being read: the last one that reached the line under the pinned
 * header, or the last one of all at the end of the page. `chosen` is the one
 * the address points at, which wins when the position cannot tell: beside
 * another section, or too near the end to reach the line.
 */
export function currentSection(
  sections: readonly SectionTop[],
  line: number,
  atBottom: boolean,
  chosen?: string,
): string | null {
  const reached = sections.filter(({ top }) => top <= line);
  const last = atBottom ? sections.at(-1) : (reached.at(-1) ?? sections[0]);
  if (!last) return null;
  const jumped = sections.find(({ id }) => id === chosen);
  if (jumped && jumped.top >= 0 && (atBottom || jumped.top === last.top))
    return jumped.id;
  return atBottom
    ? last.id
    : (sections.find(({ top }) => top === last.top)?.id ?? last.id);
}
