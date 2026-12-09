// What an assistant puts first. A person who drags gets every sibling renumbered (src/lib/order, placeNear); here only the named ones get a
// rank, below every rank the others have, so one call does not rewrite a whole folder and the same call again changes nothing.
import { STEP } from "../src/lib/order";

/**
 * The ranks that put `ids` first, in that order. `others` are the ranks of the siblings that are not named (undefined: none yet). A sibling
 * without a rank already comes after every ranked one, so the named ones only need ranks below the lowest of the others.
 */
export function rankFirst(
  ids: string[],
  others: (number | undefined)[],
): Record<string, number> {
  const known = others.filter((r): r is number => r !== undefined);
  const top = known.length ? Math.min(...known) : STEP * (ids.length + 1);
  return Object.fromEntries(
    ids.map((id, i) => [id, top - STEP * (ids.length - i)]),
  );
}

/** Throws unless every id is named once and is one of `siblings`; `where` says what the siblings are, for the message. */
export function checkIds(
  ids: string[],
  siblings: string[],
  where: string,
): void {
  const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (twice.length)
    throw new Error(
      `Name each one once: ${[...new Set(twice)].join(", ")} came twice.`,
    );
  const known = new Set(siblings);
  const stray = ids.filter((id) => !known.has(id));
  if (stray.length) throw new Error(`Not among ${where}: ${stray.join(", ")}.`);
}
