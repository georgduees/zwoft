import type { FillRect } from './pixel-font.mjs';

/** A ride as a link carries it: key numbers and up to 48 points per curve. */
export interface RideCard {
  /** ms since 1970 (minute precision) */
  startedAt: number;
  title: string;
  durationS: number;
  distanceM: number;
  elevationM: number;
  avgW: number;
  maxW: number;
  npW: number;
  ftpW: number;
  kj: number;
  tss: number;
  avgHr: number;
  maxHr: number;
  wkg: number;
  /** watts, beats per minute (0: none), metres above the lowest point */
  power: number[];
  hr: number[];
  alt: number[];
}
export const CARD_W: number;
export const CARD_H: number;
export const CARD_GRID: { w: number; h: number; px: number };
export const CARD_POINTS: number;
export function cardTitle(text: string | undefined): string;
export function encodeRideCard(card: RideCard): string;
export function decodeRideCard(text: string): RideCard | null;
export function cardClock(s: number): string;
export function cardKm(m: number): string;
export function cardSummary(card: RideCard): string;
export function drawRideCard(fill: FillRect, card: RideCard): void;
