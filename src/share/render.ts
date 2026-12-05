// Browser side of sharing: turns rides and game pictures into files (PNG
// dashboard, square card, GIF time-lapse) and hands them to the share sheet
// or downloads them. Shared by the game page and the ride page.

import { fitFileName, toFit } from '../record/fit';
import type { Ride } from '../record/ride';
import type { Shot } from '../record/store';
import { tcxFileName, toTcx } from '../record/tcx';
import { DASHBOARD_H, DASHBOARD_W, drawDashboard, type Frame } from './dashboard';
import { encodeGif } from './gif';
import { SHARE_SIZE, drawShareImage } from './share-image';

/** The game draws 128x128 pixels. */
export const GAME_PX = 128;

export function download(name: string, type: string, data: BlobPart): void {
  const link = document.createElement('a');
  link.download = name;
  link.href = URL.createObjectURL(new Blob([data], { type }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** format 0 = TCX, 1 = FIT */
export function exportRide(ride: Ride, format: number): void {
  if (format === 1) download(fitFileName(ride), 'application/vnd.ant.fit', toFit(ride) as Uint8Array<ArrayBuffer>);
  else download(tcxFileName(ride), 'application/vnd.garmin.tcx+xml', toTcx(ride));
}

/** File name stem for a ride: zwoft-2026-12-05-18-30 */
export const rideStem = (ride: Ride) => fitFileName(ride).replace(/\.fit$/, '');

/** Phones: the share sheet (Instagram, Strava, messengers…); else a download. */
export async function shareFile(blob: Blob, name: string, title = 'Zwoft ride'): Promise<void> {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return;
    } catch (error) {
      if ((error as Error).name === 'AbortError') return;
    }
  }
  download(name, blob.type, blob);
}

function canvasBlob(canvas: HTMLCanvasElement, type = 'image/png'): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), type));
}

function painter(w: number, h: number) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d canvas');
  const fill = (x: number, y: number, rw: number, rh: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, rw, rh);
  };
  return { canvas, fill };
}

/** 1080x1350 dashboard PNG, with a game picture as hero when given. */
export function dashboardBlob(ride: Ride, frame?: Frame): Promise<Blob> {
  const { canvas, fill } = painter(DASHBOARD_W, DASHBOARD_H);
  drawDashboard(fill, ride, { ftpW: ride.profile.ftpW, frame });
  return canvasBlob(canvas);
}

/** 1080x1080 square card PNG. */
export function cardBlob(ride: Ride): Promise<Blob> {
  const { canvas, fill } = painter(SHARE_SIZE, SHARE_SIZE);
  drawShareImage(fill, ride, { ftpW: ride.profile.ftpW ?? 250, title: ride.title || undefined });
  return canvasBlob(canvas);
}

/** The current game picture as PNG, `size` px square without smoothing (null before the game runs). */
export async function grabGame(size = GAME_PX, source = document.querySelector<HTMLCanvasElement>('#canvas')): Promise<Blob | null> {
  if (!source || !source.width) return null;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = false;
  // the player canvas is a multiple of 128; sample its pixel grid first
  if (size !== GAME_PX) {
    const native = await grabGame(GAME_PX, source);
    if (!native) return null;
    ctx.drawImage(await createImageBitmap(native), 0, 0, size, size);
  } else {
    ctx.drawImage(source, 0, 0, size, size);
  }
  return canvasBlob(c);
}

/** RGBA pixels of a stored picture. */
export async function frameOf(blob: Blob): Promise<Frame> {
  const bitmap = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = bitmap.width;
  c.height = bitmap.height;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('no 2d canvas');
  ctx.drawImage(bitmap, 0, 0);
  const { width, height, data } = ctx.getImageData(0, 0, c.width, c.height);
  return { width, height, data };
}

/** Animated GIF of the ride's pictures, 3x scaled (384 px), ~5 frames per second. */
export async function timelapseBlob(shots: Shot[]): Promise<Blob> {
  const frames = await Promise.all(shots.map((s) => frameOf(s.blob)));
  return new Blob([encodeGif(frames, 200, 3) as Uint8Array<ArrayBuffer>], { type: 'image/gif' });
}
