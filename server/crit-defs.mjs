// CRIT enums, shared by the referee (crit.mjs) and its rule modules (rules/).

export const Phase = { OFF: 0, WARMUP: 1, COUNTDOWN: 2, RACE: 3, RESULT: 4 };
export const Item = { NONE: 0, TURBO: 1, TACKS: 2, SHIELD: 3, DRAFT: 4, WIND: 5 };
export const Fx = { TURBO: 1, FLAT: 2, SHIELD: 4, DRAFT: 8, WIND: 16, BOOST: 32, PUSHING: 64, PUSHED: 128 };
