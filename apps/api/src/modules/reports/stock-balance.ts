/**
 * The units held at both ends of a period and what entered and left in between,
 * worked out back from the units held today, as the Bincard is.
 */
export function stockBalance(
  held: number,
  changes: readonly { at: Date; quantity: number }[],
  since: Date,
  before: Date,
) {
  let entries = 0;
  let exits = 0;
  let after = 0;
  for (const { at, quantity } of changes) {
    if (at >= before) after += quantity;
    else if (at < since) continue;
    else if (quantity > 0) entries += quantity;
    else exits -= quantity;
  }
  const closing = held - after;
  return { opening: closing - entries + exits, entries, exits, closing };
}
