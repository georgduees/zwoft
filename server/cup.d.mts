export const CUP: { points: number[]; help: { throw: number; push: number; towS: number; max: number }; effort: [number, number][]; resultS: number; standingsS: number };
export const CUPS: { name: string; tracks: number[] }[];
export interface Bonus { help: number; effort: number; share?: number }
export function effortPoints(share: number): number;
export function effortBand(points: number): string;
export interface CupScore { points: Map<number, number>; bonus: Map<number, Bonus>; retry: boolean; over: boolean }
export class Cup {
  constructor(opts?: { tracks?: number[]; me?: number | null });
  tracks: number[];
  me: number | null;
  round: number;
  points: Map<number, number>;
  last: number[];
  over: boolean;
  wins: Map<number, number>;
  shares: Map<number, [number, number]>;
  white(): [number, number] | null;
  readonly track: number;
  readonly races: number;
  score(order: number[], bonus?: Map<number, Bonus>): CupScore;
  standings(): [number, number][];
  placeOf(id: number): number;
}
