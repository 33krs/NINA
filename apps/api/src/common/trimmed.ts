/** `Transform` for a text field: the spaces around it are not part of it. */
export const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
