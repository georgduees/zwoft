export type FillRect = (x: number, y: number, w: number, h: number, color: string) => void;
export const GLYPH_W: number;
export const GLYPH_H: number;
export const ADVANCE: number;
export function hasGlyph(ch: string): boolean;
export function textWidth(text: string, scale: number): number;
export function drawText(fill: FillRect, text: string, x: number, y: number, scale: number, color: string): void;
