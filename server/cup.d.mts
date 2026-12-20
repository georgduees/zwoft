export const CUP: { points: number[]; lives: number; keep: number; resultS: number; standingsS: number };
export const CUPS: { name: string; tracks: number[] }[];
export interface CupScore { points: Map<number, number>; lifeLost: boolean; retry: boolean; over: boolean }
export class Cup {
  constructor(opts?: { tracks?: number[]; me?: number | null; lives?: number });
  tracks: number[];
  me: number | null;
  lives: number;
  round: number;
  points: Map<number, number>;
  last: number[];
  over: boolean;
  lost: boolean;
  readonly track: number;
  readonly races: number;
  score(order: number[]): CupScore;
  standings(): [number, number][];
  placeOf(id: number): number;
}
