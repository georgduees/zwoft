declare module '*/scripts/cart-hash.mjs' { export function cartHash(dir: string): string }
declare module '*/scripts/tokens.mjs' { export const LIMIT: number; export function cartTokens(): Record<string, number>; export function count(lua: string): number }
