/** Koi stop levelling at this level and unlock a bonus effect. */
export const MAX_LEVEL = 10;

/** EXP needed to go from `level` to `level + 1` (unchanged difficulty curve). */
export const expToNext = (level: number) => Math.round(40 + 30 * Math.pow(level, 1.55));

const lv = (level: number) => Math.min(Math.max(level, 1), MAX_LEVEL) - 1;

/** Body length: grows to 2.5x at level 10 (the width grows to 1.4x, see widthFactor). */
export const sizeFactor = (level: number) => 1 + (1.5 / 9) * lv(level);

/**
 * Width multiplier for a koi of the given length factor: bodies widen a little (x1.4 at level 10)
 * while they lengthen a lot (x2.5), giving long, full, dragon-like koi rather than thin eels.
 */
export const widthFactor = (lengthFactor: number) => 1 + (lengthFactor - 1) * (0.4 / 1.5);

/** Body aspect (width relative to the genome's proportions) for a given length factor. */
export const aspectFor = (lengthFactor: number) => widthFactor(lengthFactor) / lengthFactor;

/** Extra swimming speed on top of the size scaling: +5 % per level (×1.45 at level 10). */
export const speedFactor = (level: number) => 1 + 0.05 * lv(level);

/** Wild koi are sized between a level-1 and a level-6 koi, so a level-10 koi towers over them. */
export const WILD_SIZE: [number, number] = [sizeFactor(1), sizeFactor(6)];

export const BASE_LEN = 36;
