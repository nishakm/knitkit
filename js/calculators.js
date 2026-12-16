// Pure calculator functions. No DOM access, so they can be tested in isolation.

/** Stitches/rows needed for a target size, given a swatch count over `swatchSize` units. */
export function convertGauge(count, swatchSize, targetSize) {
  if (!(swatchSize > 0)) throw new Error("Swatch size must be greater than 0");
  return Math.round((count / swatchSize) * targetSize);
}

/** Yardage estimate scaled from a known project's area. */
export function estimateYardage(knownYards, knownArea, newArea) {
  if (!(knownArea > 0)) throw new Error("Known area must be greater than 0");
  return Math.ceil((knownYards / knownArea) * newArea);
}

/**
 * Spread `changes` increases/decreases evenly across `stitches`.
 * Returns the number of plain stitches between changes (changes + 1 gaps).
 */
export function spaceChanges(stitches, changes) {
  if (!Number.isInteger(stitches) || !Number.isInteger(changes) || changes <= 0 || changes > stitches) {
    throw new Error("Enter whole numbers, with changes between 1 and the stitch count");
  }
  const plain = stitches - changes;
  const gaps = changes + 1;
  const base = Math.floor(plain / gaps);
  const extra = plain % gaps;
  return Array.from({ length: gaps }, (_, i) => base + (i < extra ? 1 : 0));
}
