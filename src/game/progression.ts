/** EXP needed to go from `level` to `level + 1`. Always grows, never walls the player. */
export const expToNext = (level: number) => Math.round(40 + 30 * Math.pow(level, 1.55));

/** Body scale from level: slight growth every level, no cap, slowing logarithmically. */
export const sizeFactor = (level: number) => 1 + 0.65 * Math.log(1 + (level - 1) / 18);

export const BASE_LEN = 36;
