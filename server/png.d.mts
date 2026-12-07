import type { FillRect } from './pixel-font.mjs';
export function encodePng(width: number, height: number, rgb: Uint8Array): Buffer;
export function paintPng(gw: number, gh: number, px: number, draw: (fill: FillRect) => void): Buffer;
